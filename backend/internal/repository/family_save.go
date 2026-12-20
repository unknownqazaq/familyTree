package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// ErrFamilyChanged means the family is no longer the one the caller edited.
var ErrFamilyChanged = errors.New("family changed")

// FamilySave is a set of changes of one family. Ops are only read for whom
// they are about: what to do is in the plan.
type FamilySave struct {
	ID     int
	Base   string  // the Version of the family that was edited
	Source *string // nil: as it was
	Ops    []models.FamilyChange
	By     Editor
}

type SaveResult struct {
	// RequestID is the open request the changes wait in, nil when nothing waits.
	RequestID *int           `json:"request_id"`
	Created   map[string]int `json:"created"` // new people by the key of their 'add'
}

// StepError is a step that the database refused: the plan knows only what the
// caller sees. Ref is the person it was about.
type StepError struct {
	Ref models.Ref
	Err error
}

func (e *StepError) Error() string { return e.Err.Error() }
func (e *StepError) Unwrap() error { return e.Err }

// SaveFamily carries out all the changes or none. plan gets the family as the
// caller sees it now and the people around it that the changes concern.
func (r *PersonRepository) SaveFamily(save FamilySave, plan func(*models.Family, map[int]models.FamilyMember) (models.FamilyPlan, error)) (SaveResult, error) {
	s := &familySaver{
		by:      save.By,
		viewer:  Viewer{UserID: save.By.UserID, All: save.By.Staff},
		source:  save.Source,
		created: map[string]int{},
		touched: map[int]bool{},
	}
	// Whoever is late or not allowed to look is refused before anyone is locked.
	// The answer that counts is the one after the locks.
	seen, err := r.GetFamily(save.ID, s.viewer)
	if err != nil {
		return SaveResult{}, err
	}
	if seen.Version != save.Base {
		return SaveResult{}, ErrFamilyChanged
	}
	var requestID *int
	err = r.inTx(func(tx *sqlx.Tx) error {
		s.tx = tx
		refs := refIDs(save.Ops)
		head, err := lockFamily(tx, save.ID, refs, s.viewer)
		if err != nil {
			return err
		}
		// Read after the locks, each statement sees what was committed before it.
		if s.family, err = loadFamily(tx, save.ID, s.viewer); err != nil {
			return err
		}
		if s.family.Head.ID != head || s.family.Version != save.Base {
			return ErrFamilyChanged
		}
		around, err := peopleAround(tx, append(refs, head), s.viewer)
		if err != nil {
			return err
		}
		p, err := plan(s.family, around)
		if err != nil {
			return err
		}
		if err := s.loadStored(p.Steps); err != nil {
			return err
		}
		if err := lockChildren(tx, p.Steps); err != nil {
			return err
		}
		for _, step := range p.Steps {
			if err := s.run(step); err != nil {
				return &StepError{Ref: stepRef(step.Change), Err: err}
			}
		}
		requestID, err = s.settle()
		return err
	})
	if err != nil {
		return SaveResult{}, asFamilyChanged(err)
	}
	return SaveResult{RequestID: requestID, Created: s.created}, nil
}

// asFamilyChanged: whoever lost a race reads the family again.
func asFamilyChanged(err error) error {
	var e *pq.Error
	if errors.As(err, &e) {
		switch {
		case e.Code == "40P01", e.Code == "40001", // deadlock, serialization failure
			e.Code == "23505" && e.Constraint == "change_requests_one_open":
			return ErrFamilyChanged
		}
	}
	return err
}

func stepRef(c models.FamilyChange) models.Ref {
	switch c.Op {
	case "add":
		return models.Ref{Key: c.Key}
	case "order":
		return *c.Parent
	}
	return models.Ref{ID: c.ID}
}

// refIDs returns the ids that the changes name, each once.
func refIDs(ops []models.FamilyChange) []int {
	ids := []int{}
	seen := map[int]bool{}
	add := func(id int) {
		if id > 0 && id <= math.MaxInt32 && !seen[id] { // ids are 32-bit: there is nobody else
			seen[id] = true
			ids = append(ids, id)
		}
	}
	for _, op := range ops {
		add(op.ID)
		if op.Parent != nil {
			add(op.Parent.ID)
		}
		for _, c := range op.Children {
			add(c.ID)
		}
	}
	return ids
}

// lockFamily locks the family and the named people with their parents, as far
// as v sees them: the head, then the rest by id. An id that v does not see is
// left alone like one that does not exist. It returns the head.
func lockFamily(tx *sqlx.Tx, id int, refs []int, v Viewer) (int, error) {
	if _, err := tx.Exec("SELECT pg_advisory_xact_lock($1)", moveLock); err != nil {
		return 0, err
	}
	head, err := familyHead(tx, id, v)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec("SELECT 1 FROM persons WHERE id = $1 FOR UPDATE", head); err != nil {
		return 0, err
	}
	p, uses := v.VisibleCond("p", 3)
	n, _ := v.VisibleCond("n", 3)
	w, _ := v.VisibleCond("w", 3)
	args := []any{pq.Array(append(refs, head)), head}
	if uses {
		args = append(args, v.UserID)
	}
	query := fmt.Sprintf(`WITH named AS (SELECT n.id, n.parent_id FROM persons n WHERE n.id = ANY($1) AND %s)
		SELECT p.id FROM persons p
		WHERE %s AND (p.id IN (SELECT id FROM named) OR p.id IN (SELECT parent_id FROM named) OR p.parent_id = $2
			OR p.parent_id IN (SELECT w.id FROM persons w WHERE w.parent_id = $2 AND w.kind = 'wife' AND %s))`, n, p, w)
	locked := map[int]bool{head: true}
	// Again until nobody is new: a child may appear while the locks are awaited.
	for {
		var ids, missing []int
		if err := tx.Select(&ids, query, args...); err != nil {
			return 0, err
		}
		for _, id := range ids {
			if !locked[id] {
				locked[id] = true
				missing = append(missing, id)
			}
		}
		if len(missing) == 0 {
			return head, nil
		}
		if _, err := tx.Exec("SELECT 1 FROM persons WHERE id = ANY($1) ORDER BY id FOR UPDATE", pq.Array(missing)); err != nil {
			return 0, err
		}
	}
}

// lockChildren locks all the children, hidden ones too, of those who are
// deleted or whose children are put in order at once: these steps change them.
func lockChildren(tx *sqlx.Tx, steps []models.PlanStep) error {
	parents := []int{}
	for _, step := range steps {
		ref := stepRef(step.Change)
		if step.Mode == models.ModeDirect && ref.ID != 0 && (step.Change.Op == "delete" || step.Change.Op == "order") {
			parents = append(parents, ref.ID)
		}
	}
	_, err := tx.Exec("SELECT 1 FROM persons WHERE parent_id = ANY($1) ORDER BY id FOR UPDATE", pq.Array(parents))
	return err
}

// peopleAround returns the named people with everyone above them and their
// children, as far as v sees them. The whole line up lets the plan find a cycle.
func peopleAround(q sqlx.Queryer, named []int, v Viewer) (map[int]models.FamilyMember, error) {
	members, err := membersWhere(q, v, `p.parent_id = ANY($1) OR p.id IN (
		WITH RECURSIVE up AS (
			SELECT id, parent_id FROM persons WHERE id = ANY($1)
			UNION
			SELECT a.id, a.parent_id FROM persons a JOIN up ON a.id = up.parent_id
		) SELECT id FROM up)`, pq.Array(named))
	if err != nil {
		return nil, err
	}
	out := make(map[int]models.FamilyMember, len(members))
	for _, m := range members {
		out[m.ID] = m
	}
	return out, nil
}

// familySaver carries out the steps of one save.
type familySaver struct {
	tx      *sqlx.Tx
	by      Editor
	viewer  Viewer
	source  *string
	family  *models.Family
	stored  []*storedItem
	created map[string]int
	request int          // made by this save for the family
	joined  int          // another request of the author that a change went into
	touched map[int]bool // requests whose items changed
}

// storedItem is a 'change', 'delete' or 'order' of the author that waits already.
type storedItem struct {
	ID        int    `db:"id"`
	RequestID int    `db:"request_id"`
	Action    string `db:"action"`
	PersonID  *int   `db:"person_id"`
	Before    []byte `db:"before"`
	After     []byte `db:"after"`
	// Shown with this family. Those the save must repeat, or they are dropped.
	Shown bool `db:"shown"`
	drop  bool
}

// loadStored reads the items shown in this family (as openChanges, but also
// those about people who are gone or hidden by now) and those about the people
// of the steps in any other request of the author: one person, one change.
func (s *familySaver) loadStored(steps []models.PlanStep) error {
	if s.by.Staff {
		return nil
	}
	named := []int{}
	for _, step := range steps {
		if id := stepRef(step.Change).ID; id != 0 {
			named = append(named, id)
		}
	}
	if err := s.tx.Select(&s.stored, `SELECT i.id, i.request_id, i.action, i.person_id, i.before, i.after,
			`+ofFamilySQL+` IS TRUE AS shown
		FROM change_items i JOIN change_requests q ON q.id = i.request_id
		WHERE `+ofFamilySQL+` OR q.author_id = $2 AND q.status = 'open'
			AND i.action IN ('change','delete','order') AND i.person_id = ANY($5)
		ORDER BY i.id`, append(familyItemArgs(s.family, s.by.UserID), pq.Array(named))...); err != nil {
		return err
	}
	for _, item := range s.stored {
		item.drop = item.Shown
	}
	return nil
}

// take returns the stored change of the person, or of the order of their
// children. It is dropped unless putItem writes it again.
func (s *familySaver) take(person int, order bool) *storedItem {
	var first *storedItem
	for _, item := range s.stored {
		if item.PersonID == nil || *item.PersonID != person || (item.Action == "order") != order {
			continue
		}
		item.drop = true
		if first == nil {
			first = item
		}
	}
	return first
}

func (s *familySaver) run(step models.PlanStep) error {
	switch step.Change.Op {
	case "add":
		return s.add(step)
	case "order":
		return s.order(step)
	}
	person, err := s.person(step.Change.ID)
	if err != nil {
		return err
	}
	switch {
	case step.Change.Op == "delete":
		return s.remove(person, step.Mode)
	case step.Mode == models.ModeRequest:
		return s.askChange(person, step.Change)
	}
	return s.change(person, step)
}

func (s *familySaver) id(ref models.Ref) int {
	if ref.Key != "" {
		return s.created[ref.Key]
	}
	return ref.ID
}

func (s *familySaver) person(id int) (*models.Person, error) {
	var p models.Person
	err := s.tx.Get(&p, "SELECT * FROM persons WHERE id = $1", id)
	return &p, err
}

func (s *familySaver) add(step models.PlanStep) error {
	c, parent := step.Change, s.id(*step.Change.Parent)
	p := &models.Person{
		Name: *c.Name, Gender: *c.Gender, Kind: c.Kind, ParentID: &parent,
		Access: step.Access, Status: step.Status, CreatedBy: &s.by.UserID,
	}
	var err error
	if p.SortOrder, err = s.lastPlace(parent, p.Kind); err != nil {
		return err
	}
	if err := insertPerson(s.tx, p); err != nil {
		return err
	}
	s.created[c.Key] = p.ID
	if step.Mode != models.ModeRequest {
		return nil
	}
	after, err := s.state(p)
	if err != nil {
		return err
	}
	return s.insertItem("add", p.ID, nil, after)
}

// lastPlace is the place after all the children if those of this kind have an
// order, nil if they go by the alphabet. Only an order that the caller sees
// counts: with a place nobody has the newcomer would tell of a hidden one.
func (s *familySaver) lastPlace(parent int, kind string) (*int, error) {
	cond, uses := s.viewer.VisibleCond("p", 3)
	args := []any{parent, kind}
	if uses {
		args = append(args, s.viewer.UserID)
	}
	var place *int
	err := s.tx.Get(&place, fmt.Sprintf(`SELECT CASE WHEN bool_or(p.sort_order IS NOT NULL AND p.kind = $2 AND %s)
		THEN MAX(p.sort_order) + 1 END FROM persons p WHERE p.parent_id = $1`, cond), args...)
	return place, err
}

// apply puts the change into p.
func (s *familySaver) apply(p *models.Person, c models.FamilyChange) {
	if c.Name != nil {
		p.Name = *c.Name
	}
	if c.Gender != nil {
		p.Gender = *c.Gender
	}
	if c.Parent != nil {
		parent := s.id(*c.Parent)
		p.ParentID, p.SortOrder = &parent, nil
	}
}

// change applies the change now; in mode readd it also puts the record before
// the moderators, with a way back to what it was.
func (s *familySaver) change(old *models.Person, step models.PlanStep) error {
	readd := step.Mode == models.ModeReadd
	if step.Change.Parent != nil || readd {
		if err := s.notForeign(old.ID); err != nil {
			return err
		}
	}
	s.take(old.ID, false) // done now, nothing to wait for
	var before *models.ItemState
	if readd {
		var err error
		if before, err = s.state(old); err != nil {
			return err
		}
		before.Status = old.Status
		err = s.tx.Get(&before.Note, "SELECT note FROM person_moderation_notes WHERE person_id = $1 AND action = 'rejected'", old.ID)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}

	p := *old
	s.apply(&p, step.Change)
	if step.Change.Parent != nil {
		var err error
		if p.SortOrder, err = s.lastPlace(*p.ParentID, p.Kind); err != nil {
			return err
		}
	}
	// As on the edit page: a private record has nothing to review, a rejected
	// one goes back to the queue.
	switch {
	case p.Access != "public":
		p.Status = "published"
	case p.Status == "rejected":
		p.Status = "pending"
	}
	if err := updateTx(s.tx, old, &p, s.by); err != nil {
		return err
	}
	if s.by.Staff {
		return nil
	}
	after, err := s.state(&p)
	if err != nil {
		return err
	}
	if known, err := s.updateAdded(old, after); known || err != nil || !readd {
		return err
	}
	return s.insertItem("readd", p.ID, before, after)
}

// updateAdded keeps the author's open 'add' or 'readd' of the person in step
// with the record. What it was before the first of them stays, but for a name or
// a gender that was corrected outside the request: a withdrawal must not undo
// that. A father who is gone is still the one asked for until the author names
// another, or the person could be accepted without any. known: there is one.
func (s *familySaver) updateAdded(old *models.Person, after *models.ItemState) (known bool, err error) {
	var item struct {
		ID        int    `db:"id"`
		RequestID int    `db:"request_id"`
		Before    []byte `db:"before"`
		After     []byte `db:"after"`
	}
	err = s.tx.Get(&item, `SELECT i.id, i.request_id, i.before, i.after FROM change_items i JOIN change_requests q ON q.id = i.request_id
		WHERE i.person_id = $1 AND i.action IN ('add','readd') AND q.status = 'open' AND q.author_id = $2
		ORDER BY i.id LIMIT 1`, old.ID, s.by.UserID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	s.join(item.RequestID)
	var asked models.ItemState
	if err := json.Unmarshal(item.After, &asked); err != nil {
		return false, err
	}
	if after.ParentID == nil {
		after.ParentID, after.ParentName = asked.ParentID, asked.ParentName
		after.ParentKind, after.ParentGender = asked.ParentKind, asked.ParentGender
	}
	var was *models.ItemState // nil for an 'add'
	if item.Before != nil {
		if err := json.Unmarshal(item.Before, &was); err != nil {
			return false, err
		}
		if old.Name != asked.Name {
			was.Name = old.Name
		}
		if old.Gender != asked.Gender {
			was.Gender = old.Gender
		}
	}
	before, err := jsonArg(was)
	if err != nil {
		return false, err
	}
	now, err := jsonArg(after)
	if err != nil {
		return false, err
	}
	res, err := s.tx.Exec(`UPDATE change_items SET before = $2::jsonb, after = $3::jsonb
		WHERE id = $1 AND (before, after) IS DISTINCT FROM ($2::jsonb, $3::jsonb)`, item.ID, before, now)
	return true, s.touchIfAny(res, err, item.RequestID)
}

// askChange puts a change of a published person into a request. The plan leaves
// out those that change nothing.
func (s *familySaver) askChange(now *models.Person, c models.FamilyChange) error {
	before, err := s.state(now)
	if err != nil {
		return err
	}
	wanted := *now
	item := s.take(now.ID, false)
	// The panel did not show what another family's request asks of this person,
	// so it must not be lost.
	if item != nil && !item.Shown && item.Action == "change" {
		if err := s.keepAsked(&wanted, item); err != nil {
			return err
		}
	}
	s.apply(&wanted, c)
	after, err := s.state(&wanted)
	if err != nil {
		return err
	}
	return s.putItem(item, "change", now.ID, before, after)
}

// keepAsked puts what the stored change asks for into p. A new parent whom the
// author no longer sees is left out, as when the family itself is saved again.
func (s *familySaver) keepAsked(p *models.Person, item *storedItem) error {
	if item.Before == nil || item.After == nil {
		return nil
	}
	var before, after models.ItemState
	if err := errors.Join(json.Unmarshal(item.Before, &before), json.Unmarshal(item.After, &after)); err != nil {
		return err
	}
	if after.Name != before.Name {
		p.Name = after.Name
	}
	if after.Gender != before.Gender {
		p.Gender = after.Gender
	}
	if !sameParent(after.ParentID, before.ParentID) {
		parent, err := s.seenParent(after.ParentID)
		if err != nil {
			return err
		}
		if parent != nil {
			p.ParentID, p.SortOrder = after.ParentID, nil
		}
	}
	return nil
}

func (s *familySaver) remove(p *models.Person, mode string) error {
	if mode == models.ModeRequest {
		before, err := s.state(p)
		if err != nil {
			return err
		}
		return s.putItem(s.take(p.ID, false), "delete", p.ID, before, nil)
	}
	if err := s.notForeign(p.ID); err != nil {
		return err
	}
	// The plan has moved or deleted every child that it knew of. Another one in
	// sight was hidden when the family was read.
	left, err := s.childrenInOrder(p.ID)
	if err != nil {
		return err
	}
	if len(left) > 0 {
		return ErrFamilyChanged
	}
	if !s.by.Staff {
		s.take(p.ID, false)
		s.take(p.ID, true)
		var requests []int
		if err := s.tx.Select(&requests, `DELETE FROM change_items i USING change_requests q
			WHERE q.id = i.request_id AND q.status = 'open' AND q.author_id = $2
				AND i.person_id = $1 AND i.action IN ('add','readd')
			RETURNING i.request_id`, p.ID, s.by.UserID); err != nil {
			return err
		}
		for _, id := range requests {
			s.touched[id] = true
		}
	}
	return deletePerson(s.tx, p.ID)
}

// notForeign refuses to move or delete a person who waits in someone else's
// request. Staff are stopped by the plan, which shows them all requests.
func (s *familySaver) notForeign(id int) error {
	if s.by.Staff {
		return nil
	}
	in, err := inForeignRequest(s.tx, id, s.by.UserID)
	if err == nil && in {
		return ErrInRequest
	}
	return err
}

func (s *familySaver) order(step models.PlanStep) error {
	parent := s.id(*step.Change.Parent)
	ids := make([]int, len(step.Change.Children))
	listed := map[int]bool{}
	for i, ref := range step.Change.Children {
		ids[i] = s.id(ref)
		listed[ids[i]] = true
	}
	item := s.take(parent, true)
	if step.Mode != models.ModeRequest {
		return applyOrder(s.tx, parent, ids)
	}

	now, err := s.childrenInOrder(parent)
	if err != nil {
		return err
	}
	var was []models.PersonRef
	same := []int{}
	for _, c := range now {
		was = append(was, c.PersonRef)
		if listed[c.ID] && c.SortOrder != nil {
			same = append(same, c.ID)
		}
	}
	if slices.Equal(same, ids) {
		return nil
	}
	refs, err := personRefs(s.tx, ids)
	if err != nil {
		return err
	}
	wanted := make([]models.PersonRef, len(ids))
	for i, id := range ids {
		wanted[i] = *refs[id]
	}
	p, err := s.person(parent)
	if err != nil {
		return err
	}
	before, err := s.state(p)
	if err != nil {
		return err
	}
	after := *before
	before.Order, after.Order = was, wanted
	return s.putItem(item, "order", parent, before, &after)
}

type orderedChild struct {
	models.PersonRef
	SortOrder *int
}

// childrenInOrder returns the children the caller sees, wives first.
func (s *familySaver) childrenInOrder(parent int) ([]orderedChild, error) {
	cond, uses := s.viewer.VisibleCond("p", 2)
	args := []any{parent}
	if uses {
		args = append(args, s.viewer.UserID)
	}
	var rows []struct {
		ID        int     `db:"id"`
		Name      string  `db:"name"`
		AltName   *string `db:"alt_name"`
		SortOrder *int    `db:"sort_order"`
	}
	if err := s.tx.Select(&rows, `SELECT p.id, p.name, p.alt_name, p.sort_order FROM persons p
		WHERE p.parent_id = $1 AND `+cond+`
		ORDER BY p.kind = 'wife' DESC, p.sort_order NULLS LAST, p.name, p.id`, args...); err != nil {
		return nil, err
	}
	out := make([]orderedChild, len(rows))
	for i, row := range rows {
		out[i] = orderedChild{models.PersonRef{ID: row.ID, Name: row.Name, AltName: row.AltName}, row.SortOrder}
	}
	return out, nil
}

// applyOrder gives the listed children who are still there the places from 1.
// The others who have a place follow in the order they had, those without stay
// without. Expects the parent and the children to be locked.
func applyOrder(tx *sqlx.Tx, parent int, ids []int) error {
	var kids []struct {
		ID        int  `db:"id"`
		SortOrder *int `db:"sort_order"`
	}
	if err := tx.Select(&kids, `SELECT id, sort_order FROM persons WHERE parent_id = $1
		ORDER BY sort_order NULLS LAST, name, id`, parent); err != nil {
		return err
	}
	there := map[int]bool{}
	for _, k := range kids {
		there[k.ID] = true
	}
	place := map[int]int{}
	put := func(id int) {
		if there[id] && place[id] == 0 {
			place[id] = len(place) + 1
		}
	}
	for _, id := range ids {
		put(id)
	}
	for _, k := range kids {
		if k.SortOrder != nil {
			put(k.ID)
		}
	}
	for _, k := range kids {
		n := place[k.ID]
		if n == 0 || k.SortOrder != nil && *k.SortOrder == n {
			continue
		}
		if _, err := tx.Exec("UPDATE persons SET sort_order = $2 WHERE id = $1", k.ID, n); err != nil {
			return err
		}
	}
	return nil
}

// itemState is the person as a side of a change. Whoever reads the item reads
// of the parent: it must be nil when the author does not see them.
func itemState(p, parent *models.Person) *models.ItemState {
	s := &models.ItemState{
		Name: p.Name, Gender: p.Gender, Kind: p.Kind, ParentID: p.ParentID, SortOrder: p.SortOrder,
	}
	s.DescribeParent(parent)
	return s
}

func (s *familySaver) state(p *models.Person) (*models.ItemState, error) {
	parent, err := s.seenParent(p.ParentID)
	return itemState(p, parent), err
}

// seenParent is nil for nobody and for a person the caller does not see.
func (s *familySaver) seenParent(id *int) (*models.Person, error) {
	if id == nil {
		return nil, nil
	}
	cond, uses := s.viewer.VisibleCond("p", 2)
	args := []any{*id}
	if uses {
		args = append(args, s.viewer.UserID)
	}
	var parent models.Person
	err := s.tx.Get(&parent, "SELECT p.* FROM persons p WHERE p.id = $1 AND "+cond, args...)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &parent, err
}

func jsonArg(state *models.ItemState) (any, error) {
	if state == nil {
		return nil, nil
	}
	raw, err := json.Marshal(state)
	return string(raw), err
}

// putItem writes the change over the stored one, in whatever request of the
// author that is, or adds it to the request of the family.
func (s *familySaver) putItem(stored *storedItem, action string, person int, before, after *models.ItemState) error {
	if stored == nil {
		return s.insertItem(action, person, before, after)
	}
	stored.drop = false
	s.join(stored.RequestID)
	was, err := jsonArg(before)
	if err != nil {
		return err
	}
	wanted, err := jsonArg(after)
	if err != nil {
		return err
	}
	if !stored.Shown { // from now on this family shows it, or the next save would lose it
		s.touched[stored.RequestID] = true
		if _, err := s.tx.Exec("UPDATE change_items SET family_id = $2, family_name = $3 WHERE id = $1",
			stored.ID, s.family.Head.ID, s.family.Head.Name); err != nil {
			return err
		}
	}
	res, err := s.tx.Exec(`UPDATE change_items SET action = $2, before = $3::jsonb, after = $4::jsonb
		WHERE id = $1 AND (action, before, after) IS DISTINCT FROM ($2, $3::jsonb, $4::jsonb)`, stored.ID, action, was, wanted)
	return s.touchIfAny(res, err, stored.RequestID)
}

func (s *familySaver) insertItem(action string, person int, before, after *models.ItemState) error {
	request, err := s.ownRequest()
	if err != nil {
		return err
	}
	was, err := jsonArg(before)
	if err != nil {
		return err
	}
	wanted, err := jsonArg(after)
	if err != nil {
		return err
	}
	s.touched[request] = true
	_, err = s.tx.Exec(`INSERT INTO change_items (request_id, family_id, family_name, action, person_id, before, after)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`, request, s.family.Head.ID, s.family.Head.Name, action, person, was, wanted)
	return err
}

// ownRequest returns the request that the changes of this family go to.
func (s *familySaver) ownRequest() (int, error) {
	if s.family.Request != nil {
		return s.family.Request.ID, nil
	}
	if s.request != 0 {
		return s.request, nil
	}
	err := s.tx.Get(&s.request, `INSERT INTO change_requests (family_id, family_name, author_id, source)
		VALUES ($1, $2, $3, NULLIF($4, '')) RETURNING id`, s.family.Head.ID, s.family.Head.Name, s.by.UserID, s.source)
	return s.request, err
}

// join remembers the first request that a change was written into in place.
func (s *familySaver) join(request int) {
	if s.joined == 0 {
		s.joined = request
	}
}

func (s *familySaver) touchIfAny(res sql.Result, err error, request int) error {
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if n > 0 {
		s.touched[request] = true
	}
	return err
}

// settle drops the changes that were not asked for again and closes the
// requests left empty. It returns the open request the author is to look at.
func (s *familySaver) settle() (*int, error) {
	if s.by.Staff {
		return nil, nil
	}
	dropped := []int{}
	for _, item := range s.stored {
		if item.drop {
			dropped = append(dropped, item.ID)
			s.touched[item.RequestID] = true
		}
	}
	if _, err := s.tx.Exec("DELETE FROM change_items WHERE id = ANY($1)", pq.Array(dropped)); err != nil {
		return nil, err
	}
	if s.family.Request != nil && s.source != nil {
		res, err := s.tx.Exec(`UPDATE change_requests SET source = NULLIF($2, '')
			WHERE id = $1 AND source IS DISTINCT FROM NULLIF($2, '')`, s.family.Request.ID, *s.source)
		if err := s.touchIfAny(res, err, s.family.Request.ID); err != nil {
			return nil, err
		}
	}
	touched := []int{}
	for id := range s.touched {
		touched = append(touched, id)
	}
	if _, err := s.tx.Exec(`UPDATE change_requests q SET updated_at = NOW(), status = CASE
			WHEN EXISTS (SELECT 1 FROM change_items i WHERE i.request_id = q.id) THEN 'open' ELSE 'withdrawn' END
		WHERE q.id = ANY($1)`, pq.Array(touched)); err != nil {
		return nil, err
	}

	own := s.request
	if s.family.Request != nil {
		own = s.family.Request.ID
	}
	for _, id := range []int{own, s.joined} {
		var open bool
		if err := s.tx.Get(&open, "SELECT EXISTS (SELECT 1 FROM change_requests WHERE id = $1 AND status = 'open')", id); err != nil {
			return nil, err
		}
		if open {
			return &id, nil
		}
	}
	return nil, nil
}

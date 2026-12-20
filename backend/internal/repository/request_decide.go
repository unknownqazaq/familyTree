package repository

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"slices"
	"sort"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// ErrBadSelection means the chosen items cannot be accepted together.
var ErrBadSelection = errors.New("bad selection")

// GetRequestCards returns the open requests, oldest first. For staff only.
func (r *PersonRepository) GetRequestCards(limit int) ([]models.RequestCard, error) {
	tx, err := r.snapshot()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback() //nolint:errcheck // only reads
	reviews, err := loadReviews(tx, "q.status = 'open' ORDER BY q.created_at, q.id LIMIT $1", limit)
	if err != nil {
		return nil, err
	}
	cards := make([]models.RequestCard, len(reviews))
	for i, v := range reviews {
		cards[i] = v.card
	}
	return cards, nil
}

// requestReview holds a request against the tree as it is now.
type requestReview struct {
	card    models.RequestCard
	author  int // 0: the account is gone
	live    *liveTree
	brought map[int]*models.CardItem // 'add' and 'readd' by person
	changes map[int]*models.CardItem // 'change' and 'delete' by person
}

// liveTree is the part of the tree that the requests concern.
type liveTree struct {
	people   map[int]*models.Person  // everyone named with all those above them
	children map[int][]models.Person // of those who may be deleted, changed or have them ordered; as displayed
	counts   map[int]childStat
	openIn   map[int][]int // the open requests that bring the person
}

func isBrought(i *models.CardItem) bool { return brings(i.Action) }
func brings(action string) bool         { return action == "add" || action == "readd" }

// loadReviews returns the requests q that match the condition on $1.
func loadReviews(q sqlx.Queryer, which string, arg any) ([]*requestReview, error) {
	var rows []struct {
		models.Request
		AuthorID  *int    `db:"author_id"`
		FirstName *string `db:"first_name"`
		LastName  *string `db:"last_name"`
	}
	if err := sqlx.Select(q, &rows, `SELECT q.id, q.family_id, q.family_name, q.source, q.status, q.note,
			q.created_at, q.updated_at, q.decided_at, NOT `+unseenSQL+` AS seen, u.id AS author_id, u.first_name, u.last_name
		FROM change_requests q LEFT JOIN users u ON u.id = q.author_id WHERE `+which, arg); err != nil {
		return nil, err
	}
	ids, families := make([]int, len(rows)), []int{}
	for i, row := range rows {
		ids[i] = row.ID
		if row.FamilyID != nil {
			families = append(families, *row.FamilyID)
		}
	}
	items, err := loadItems(q, AllViewer(), "i.request_id = ANY($1)", pq.Array(ids))
	if err != nil {
		return nil, err
	}
	live, err := loadLive(q, items)
	if err != nil {
		return nil, err
	}
	places, err := places(q, families)
	if err != nil {
		return nil, err
	}

	byRequest := map[int][]models.CardItem{}
	for _, item := range items {
		byRequest[item.RequestID] = append(byRequest[item.RequestID], models.CardItem{
			RequestItem: item, Texts: map[string]string{}, Warnings: []string{}, Needs: []int{},
		})
	}
	reviews := make([]*requestReview, len(rows))
	named := []namedChild{}
	owners := []*models.CardItem{} // of the names
	for i, row := range rows {
		v := &requestReview{live: live, brought: map[int]*models.CardItem{}, changes: map[int]*models.CardItem{}}
		v.card = models.RequestCard{
			Request: row.Request, Author: userRef(row.AuthorID, row.FirstName, row.LastName),
			Path: []models.PersonRef{}, Items: byRequest[row.ID],
		}
		if row.AuthorID != nil {
			v.author = *row.AuthorID
		}
		if row.FamilyID != nil {
			v.card.Generation, v.card.Path = places[*row.FamilyID].generation, places[*row.FamilyID].path
		}
		for _, item := range v.items() {
			switch {
			case item.PersonID == nil:
			case isBrought(item):
				v.brought[*item.PersonID] = item
			case item.Action != "order":
				v.changes[*item.PersonID] = item
			}
		}
		v.judge()
		for _, item := range v.items() {
			if child := v.named(item); child != nil {
				named, owners = append(named, *child), append(owners, item)
			}
		}
		reviews[i] = v
	}
	same, err := namesakes(q, named)
	if err != nil {
		return nil, err
	}
	hasNamesake := map[*models.CardItem]bool{}
	for i, item := range owners {
		hasNamesake[item] = len(same[i]) > 0
	}
	for _, v := range reviews {
		for _, item := range v.items() {
			v.describe(item, hasNamesake[item])
		}
		raw, err := json.Marshal(v.card)
		if err != nil {
			return nil, err
		}
		sum := sha256.Sum256(raw)
		v.card.Version = hex.EncodeToString(sum[:])
	}
	return reviews, nil
}

func loadLive(q sqlx.Queryer, items []models.RequestItem) (*liveTree, error) {
	t := &liveTree{
		people: map[int]*models.Person{}, children: map[int][]models.Person{}, openIn: map[int][]int{},
	}
	named, about, parents := []int{}, []int{}, []int{}
	for _, item := range items {
		if item.PersonID != nil {
			about = append(about, *item.PersonID)
			if !brings(item.Action) {
				parents = append(parents, *item.PersonID)
			}
		}
		for _, s := range []*models.ItemState{item.Before, item.After} {
			if s != nil && s.ParentID != nil {
				named = append(named, *s.ParentID)
			}
		}
	}
	var people, children []models.Person
	if err := sqlx.Select(q, &people, `WITH RECURSIVE up AS (
			SELECT id, parent_id FROM persons WHERE id = ANY($1)
			UNION
			SELECT p.id, p.parent_id FROM up JOIN persons p ON p.id = up.parent_id
		) SELECT p.* FROM persons p WHERE p.id IN (SELECT id FROM up)`, pq.Array(append(named, about...))); err != nil {
		return nil, err
	}
	for i := range people {
		t.people[people[i].ID] = &people[i]
	}
	if err := sqlx.Select(q, &children, `SELECT p.* FROM persons p WHERE p.parent_id = ANY($1)
		ORDER BY p.kind = 'wife' DESC, p.sort_order NULLS LAST, p.name, p.id`, pq.Array(parents)); err != nil {
		return nil, err
	}
	for _, c := range children {
		t.children[*c.ParentID] = append(t.children[*c.ParentID], c)
	}
	var open []struct {
		Person  int `db:"person_id"`
		Request int `db:"request_id"`
	}
	if err := sqlx.Select(q, &open, `SELECT i.person_id, i.request_id FROM change_items i JOIN change_requests q ON q.id = i.request_id
		WHERE q.status = 'open' AND i.action IN ('add','readd') AND i.person_id = ANY($1)`, pq.Array(about)); err != nil {
		return nil, err
	}
	for _, o := range open {
		t.openIn[o.Person] = append(t.openIn[o.Person], o.Request)
	}
	var err error
	t.counts, err = childrenCounts(q, about, AllViewer())
	return t, err
}

func (v *requestReview) items() []*models.CardItem {
	out := make([]*models.CardItem, len(v.card.Items))
	for i := range v.card.Items {
		out[i] = &v.card.Items[i]
	}
	return out
}

// person is nil for one who is gone.
func (v *requestReview) person(item *models.CardItem) *models.Person {
	if item.PersonID == nil {
		return nil
	}
	return v.live.people[*item.PersonID]
}

// What a 'change' asks for: only that is written.
func asksName(i *models.CardItem) bool {
	return i.Action == "change" && i.Before.Name != i.After.Name
}
func asksGender(i *models.CardItem) bool {
	return i.Action == "change" && i.Before.Gender != i.After.Gender
}
func asksParent(i *models.CardItem) bool {
	return i.Action == "change" && !sameParent(i.Before.ParentID, i.After.ParentID)
}

func need(item, other *models.CardItem) {
	if !slices.Contains(item.Needs, other.ID) {
		item.Needs = append(item.Needs, other.ID)
	}
}

// judge finds what cannot be accepted at all and what only with other items.
func (v *requestReview) judge() {
	items := v.items()
	for _, item := range items {
		item.Blocked = v.blockedAlone(item)
	}
	v.blockLoops()
	moves := v.moves(notBlocked)
	for _, item := range items {
		if item.Blocked != "" {
			continue
		}
		p := v.person(item)
		switch {
		case item.Action == "delete" && v.someoneStays(item, moves, false):
			item.Blocked = "has_children"
		case asksGender(item) && item.After.Gender == "f" && p.Gender != "f" && v.someoneStays(item, moves, true):
			item.Blocked = "invalid" // wives need a husband
		}
	}
	byID := map[int]*models.CardItem{}
	for _, item := range items {
		byID[item.ID] = item
		if item.Blocked != "" {
			item.Needs = []int{}
		}
		sort.Ints(item.Needs)
	}
	for again := true; again; {
		again = false
		for _, item := range items {
			if item.Blocked == "" && slices.ContainsFunc(item.Needs, func(id int) bool { return byID[id].Blocked != "" }) {
				item.Blocked, again = "needs", true
			}
		}
	}
}

func notBlocked(item *models.CardItem) bool { return item.Blocked == "" }

// blockedAlone looks at the person and at whom they are to stand under.
func (v *requestReview) blockedAlone(item *models.CardItem) string {
	p := v.person(item)
	if p == nil {
		return "gone"
	}
	parent := p.ParentID
	switch {
	case isBrought(item):
		if parent == nil {
			if item.After.ParentID != nil {
				return "parent_gone"
			}
			return "" // submitted again as a root, which they were
		}
	case item.Action == "delete" || asksParent(item):
		// As for everyone: who waits in a request is not moved or deleted past it.
		if p.Status != "published" && slices.ContainsFunc(v.live.openIn[p.ID], func(id int) bool { return id != v.card.ID }) {
			return "invalid"
		}
		if item.Action == "delete" {
			return ""
		}
		if parent = item.After.ParentID; parent == nil {
			return "parent_gone"
		}
	default:
		return ""
	}
	return v.checkParent(item, p, v.live.people[*parent])
}

// checkParent: a public person stands under those whom everyone sees, or will
// see with this request. A wife's children are of her husband's family too.
func (v *requestReview) checkParent(item *models.CardItem, p, parent *models.Person) string {
	if parent == nil {
		return "parent_gone"
	}
	family := []*models.Person{parent}
	if parent.Kind == "wife" && parent.ParentID != nil {
		family = append(family, v.live.people[*parent.ParentID])
	}
	for _, f := range family {
		if isLive(f) {
			continue
		}
		if v.brought[f.ID] == nil {
			return "parent_gone"
		}
		need(item, v.brought[f.ID])
	}
	if p.Kind != "wife" {
		return ""
	}
	if parent.Kind == "wife" {
		return "invalid"
	}
	if parent.Gender == "f" {
		man := v.changes[parent.ID]
		if man == nil || !asksGender(man) || man.After.Gender == "f" {
			return "invalid"
		}
		need(item, man)
	}
	return ""
}

// someoneStays reports whether the person keeps children (or wives) whatever
// is accepted, or gets new ones. If not, the item needs all that take them away.
func (v *requestReview) someoneStays(item *models.CardItem, moves map[int]int, onlyWives bool) bool {
	id := *item.PersonID
	for _, c := range v.live.children[id] {
		if onlyWives && c.Kind != "wife" {
			continue
		}
		away := v.changes[c.ID]
		if away == nil || away.Action == "change" && (!asksParent(away) || sameParent(away.After.ParentID, &id)) {
			return true
		}
		need(item, away)
	}
	for who, to := range moves {
		if to == id && (!onlyWives || v.live.people[who].Kind == "wife") {
			return true
		}
	}
	return false
}

// moves returns the new parents that the items which pass the test give.
func (v *requestReview) moves(pass func(*models.CardItem) bool) map[int]int {
	out := map[int]int{}
	for _, item := range v.items() {
		if v.person(item) != nil && asksParent(item) && item.After.ParentID != nil && pass(item) {
			out[*item.PersonID] = *item.After.ParentID
		}
	}
	return out
}

// lineUp returns those above the person once the moves are done. Someone in a
// loop finds themselves there.
func (v *requestReview) lineUp(id int, moves map[int]int) []int {
	line := []int{}
	seen := map[int]bool{}
	for {
		parent, moved := moves[id]
		if !moved {
			p := v.live.people[id]
			if p == nil || p.ParentID == nil {
				return line
			}
			parent = *p.ParentID
		}
		if seen[parent] {
			return line
		}
		seen[parent] = true
		line = append(line, parent)
		id = parent
	}
}

func (v *requestReview) inLoop(id int, moves map[int]int) bool {
	return slices.Contains(v.lineUp(id, moves), id)
}

// blockLoops blocks moves until all the others together make no loop, the last
// one asked for first. A move under one's own present descendant then needs
// those that take the descendant out of the way. Some selections can still make
// a loop: choose refuses them.
func (v *requestReview) blockLoops() {
	for {
		moves := v.moves(notBlocked)
		var last *models.CardItem
		for _, item := range v.items() {
			if notBlocked(item) && asksParent(item) && v.inLoop(*item.PersonID, moves) {
				last = item
			}
		}
		if last == nil {
			break
		}
		last.Blocked = "cycle"
	}
	all := v.moves(notBlocked)
	for _, item := range v.items() {
		if !notBlocked(item) || !asksParent(item) {
			continue
		}
		id := *item.PersonID
		with := map[int]int{id: all[id]}
		for v.inLoop(id, with) {
			next := slices.IndexFunc(v.lineUp(id, with), func(up int) bool {
				_, moves := all[up]
				_, taken := with[up]
				return moves && !taken
			})
			if next < 0 { // cannot be: all of them together make no loop
				item.Blocked = "cycle"
				break
			}
			up := v.lineUp(id, with)[next]
			with[up] = all[up]
			need(item, v.changes[up])
		}
	}
}

// parentToBe is whom the item puts the person under, or leaves them under.
func (v *requestReview) parentToBe(item *models.CardItem) *models.Person {
	parent := v.person(item).ParentID
	if asksParent(item) {
		parent = item.After.ParentID
	}
	if parent == nil {
		return nil
	}
	return v.live.people[*parent]
}

// named is the person as the item names them, nil if it gives them neither a
// name nor a father.
func (v *requestReview) named(item *models.CardItem) *namedChild {
	p := v.person(item)
	if p == nil || !isBrought(item) && !asksName(item) && !asksParent(item) {
		return nil
	}
	father := v.parentToBe(item)
	if father == nil {
		return nil
	}
	child := &namedChild{ID: p.ID, Father: father.ID, Name: p.Name, Kind: p.Kind}
	if father.Kind == "wife" && father.ParentID != nil {
		child.Father = *father.ParentID
	}
	if asksName(item) {
		child.Name = item.After.Name
	}
	return child
}

// describe adds what the moderator should know besides the change itself.
func (v *requestReview) describe(item *models.CardItem, namesake bool) {
	// The names of now: the father may have been renamed, or not seen by the author.
	for _, s := range []*models.ItemState{item.Before, item.After} {
		if s != nil && s.ParentID != nil && v.live.people[*s.ParentID] != nil {
			s.ParentName = &v.live.people[*s.ParentID].Name
		}
	}
	p := v.person(item)
	if p == nil {
		return
	}
	item.ChildrenCount = v.live.counts[p.ID].children
	if v.changedSince(item, p) {
		var parentName *string
		if p.ParentID != nil {
			parentName = &v.live.people[*p.ParentID].Name
		}
		item.Now = itemState(p, parentName)
		if item.Action == "order" {
			for _, c := range v.live.children[p.ID] {
				item.Now.Order = append(item.Now.Order, models.PersonRef{ID: c.ID, Name: c.Name, AltName: c.AltName})
			}
		}
		item.Warnings = append(item.Warnings, "changed")
	}
	if namesake {
		item.Warnings = append(item.Warnings, "namesake")
	}
	if asksName(item) && item.ChildrenCount > 0 {
		item.Warnings = append(item.Warnings, "children_stay")
	}
	if isBrought(item) || asksParent(item) {
		if parent := v.parentToBe(item); parent != nil && slices.ContainsFunc(v.lineUp(parent.ID, nil), func(id int) bool {
			return !isLive(v.live.people[id]) && v.brought[id] == nil
		}) {
			item.Warnings = append(item.Warnings, "hidden_father")
		}
	}
	if isBrought(item) {
		for name, text := range map[string]*string{
			"alt_name": p.AltName, "designation": p.Designation, "reference": p.Reference, "history": p.History,
		} {
			if text != nil && *text != "" {
				item.Texts[name] = *text
			}
		}
	}
}

// changedSince: what the item is about is no longer as the author left it.
func (v *requestReview) changedSince(item *models.CardItem, p *models.Person) bool {
	switch item.Action {
	case "change":
		return asksName(item) && p.Name != item.Before.Name || asksGender(item) && p.Gender != item.Before.Gender ||
			asksParent(item) && !sameParent(p.ParentID, item.Before.ParentID)
	case "order":
		// Those who came since, or whom the author did not see, change nothing.
		was, now := []int{}, []int{}
		for _, c := range item.Before.Order {
			was = append(was, c.ID)
		}
		for _, c := range v.live.children[p.ID] {
			if slices.Contains(was, c.ID) {
				now = append(now, c.ID)
			}
		}
		return !slices.Equal(was, now)
	}
	left := item.Before
	if isBrought(item) {
		left = item.After // theirs from the start: only others can make it differ
	}
	return p.Name != left.Name || p.Gender != left.Gender || p.Kind != left.Kind || !sameParent(p.ParentID, left.ParentID)
}

// DecideRequest carries out the accepted items of an open request, all or
// none, and declines the others. version is that of the card the moderator
// saw: for another one, or when the request is no longer open, the answer is
// ErrFamilyChanged. The note (may be nil) is for the author.
func (r *PersonRepository) DecideRequest(id int, version string, accept []int, note *string, moderator int) (status string, err error) {
	// As in WithdrawRequest: the answer that counts is the one after the lock.
	if err := checkOpen(r.db, id); err != nil {
		return "", err
	}
	err = r.inTx(func(tx *sqlx.Tx) error {
		if _, err := tx.Exec("SELECT pg_advisory_xact_lock($1)", moveLock); err != nil {
			return err
		}
		if err := checkOpen(tx, id); err != nil {
			return err
		}
		if err := lockRequest(tx, id); err != nil {
			return err
		}
		reviews, err := loadReviews(tx, "q.id = $1", id)
		if err != nil {
			return err
		}
		if len(reviews) == 0 || reviews[0].card.Version != version {
			return ErrFamilyChanged
		}
		d := &decision{requestReview: reviews[0], tx: tx, accepted: map[int]bool{}, deleted: map[int]bool{}, note: note, moderator: moderator}
		if err := d.choose(accept); err != nil {
			return err
		}
		status, err = d.carryOut()
		return err
	})
	if err != nil {
		return "", asFamilyChanged(err)
	}
	return status, nil
}

func checkOpen(q sqlx.Queryer, id int) error {
	var status string
	err := sqlx.Get(q, &status, "SELECT status FROM change_requests WHERE id = $1", id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNoRequest
	}
	if err == nil && status != "open" {
		return ErrFamilyChanged
	}
	return err
}

// lockRequest locks the people of the request, those they are to stand under
// with the husbands of the mothers among them, and the children that the
// items are about.
func lockRequest(tx *sqlx.Tx, id int) error {
	var people, parents []int
	if err := tx.Select(&people, `WITH named AS (
			SELECT p.id, p.parent_id FROM change_items i JOIN persons p ON p.id IN (i.person_id, (i.after->>'parent_id')::int)
			WHERE i.request_id = $1
		) SELECT id FROM named UNION SELECT parent_id FROM named WHERE parent_id IS NOT NULL`, id); err != nil {
		return err
	}
	if err := tx.Select(&parents, `SELECT i.person_id FROM change_items i WHERE i.request_id = $1 AND i.person_id IS NOT NULL
		AND (i.action IN ('delete','order') OR i.before->>'gender' <> i.after->>'gender')`, id); err != nil {
		return err
	}
	return lockPeople(tx, people, parents)
}

// decision is what a moderator makes of a request.
type decision struct {
	*requestReview
	tx        *sqlx.Tx
	accepted  map[int]bool // items
	deleted   map[int]bool // people
	note      *string
	moderator int
}

func (d *decision) isAccepted(item *models.CardItem) bool { return d.accepted[item.ID] }

// choose takes in the accepted items if they can be carried out together.
func (d *decision) choose(accept []int) error {
	for _, id := range accept {
		if d.accepted[id] {
			return ErrBadSelection
		}
		d.accepted[id] = true
	}
	found := 0
	for _, item := range d.items() {
		if !d.isAccepted(item) {
			continue
		}
		found++
		if item.Blocked != "" || slices.ContainsFunc(item.Needs, func(id int) bool { return !d.accepted[id] }) {
			return ErrBadSelection
		}
		if item.Action == "delete" {
			d.deleted[*item.PersonID] = true
		}
	}
	moves := d.moves(d.isAccepted)
	for id := range moves {
		if d.inLoop(id, moves) {
			return ErrBadSelection
		}
	}
	if found != len(accept) {
		return ErrBadSelection
	}
	return nil
}

func (d *decision) carryOut() (status string, err error) {
	switch len(d.accepted) {
	case 0:
		status = "declined"
	case len(d.card.Items):
		status = "accepted"
	default:
		status = "partial"
	}
	// Closed first: from here on its people can be decided like any others.
	if _, err := d.tx.Exec(`UPDATE change_requests SET status = $2, note = $3, decided_by = $4, decided_at = NOW(), updated_at = NOW()
		WHERE id = $1`, d.card.ID, status, d.note, d.moderator); err != nil {
		return "", err
	}
	accepted := []int{}
	for id := range d.accepted {
		accepted = append(accepted, id)
	}
	if _, err := d.tx.Exec(`UPDATE change_items SET result = CASE WHEN id = ANY($2) THEN 'accepted' ELSE 'declined' END
		WHERE request_id = $1`, d.card.ID, pq.Array(accepted)); err != nil {
		return "", err
	}
	for _, step := range []func() error{d.decideNew, d.applyChanges, d.applyOrders, d.keepLastState, d.applyDeletions} {
		if err := step(); err != nil {
			return "", err
		}
	}
	return status, nil
}

// decideNew publishes or rejects the new people. Who is to be deleted is
// neither: an accepted deletion wins, and nobody sees them on the way.
func (d *decision) decideNew() error {
	for _, item := range d.items() {
		p := d.person(item)
		if !isBrought(item) || p == nil || d.deleted[p.ID] || p.Status != "pending" {
			continue
		}
		if !d.isAccepted(item) {
			if err := reject(d.tx, p.ID, p.UpdatedAt, d.note); err != nil {
				return err
			}
			continue
		}
		if d.card.Source != nil {
			if _, err := d.tx.Exec("UPDATE persons SET reference = $2 WHERE id = $1 AND COALESCE(BTRIM(reference), '') = ''",
				p.ID, *d.card.Source); err != nil {
				return err
			}
		}
		if err := publish(d.tx, p.ID, p.UpdatedAt); err != nil {
			return err
		}
	}
	return nil
}

// applyChanges moves whoever is above in the resulting tree first, or a move
// could make a loop on the way.
func (d *decision) applyChanges() error {
	changes := []*models.CardItem{}
	depth := map[*models.CardItem]int{}
	moves := d.moves(d.isAccepted)
	for _, item := range d.items() {
		if item.Action == "change" && d.isAccepted(item) {
			changes = append(changes, item)
			depth[item] = len(d.lineUp(*item.PersonID, moves))
		}
	}
	sort.SliceStable(changes, func(i, j int) bool { return depth[changes[i]] < depth[changes[j]] })
	staff := &familySaver{tx: d.tx, viewer: AllViewer()}
	for _, item := range changes {
		old, err := staff.person(*item.PersonID)
		if err != nil {
			return err
		}
		p := *old
		fields := []string{}
		if asksName(item) {
			p.Name = item.After.Name
			fields = append(fields, "name")
		}
		if asksGender(item) {
			p.Gender = item.After.Gender
			fields = append(fields, "gender")
		}
		if asksParent(item) {
			fields = append(fields, "parent_id")
			if !sameParent(p.ParentID, item.After.ParentID) {
				p.ParentID = item.After.ParentID
				if p.SortOrder, err = staff.lastPlace(*p.ParentID, p.Kind); err != nil {
					return err
				}
			}
		}
		if err := updateTx(d.tx, old, &p, Editor{UserID: d.moderator, Staff: true}); err != nil {
			return err
		}
		// Also what was so already: an edit that a revert can still undo may have
		// made it so.
		if err := agree(d.tx, &p, fields); err != nil {
			return err
		}
	}
	return nil
}

func (d *decision) applyOrders() error {
	for _, item := range d.items() {
		if item.Action != "order" || !d.isAccepted(item) {
			continue
		}
		ids := make([]int, len(item.After.Order))
		for i, c := range item.After.Order {
			ids[i] = c.ID
		}
		if err := applyOrder(d.tx, *item.PersonID, ids); err != nil {
			return err
		}
	}
	return nil
}

// keepLastState leaves in the request what became of the new people, with no
// more about their fathers than the author sees.
func (d *decision) keepLastState() error {
	author := &familySaver{tx: d.tx, viewer: UserViewer(d.author)}
	for _, item := range d.items() {
		if !isBrought(item) || d.person(item) == nil || d.deleted[*item.PersonID] {
			continue
		}
		p, err := author.person(*item.PersonID)
		if err != nil {
			return err
		}
		state, err := author.state(p)
		if err != nil {
			return err
		}
		raw, err := jsonArg(state)
		if err != nil {
			return err
		}
		if _, err := d.tx.Exec("UPDATE change_items SET after = $2 WHERE id = $1", item.ID, raw); err != nil {
			return err
		}
	}
	return nil
}

// applyDeletions deletes the lowest first. Nobody is left under them by now.
func (d *decision) applyDeletions() error {
	ids := []int{}
	for id := range d.deleted {
		ids = append(ids, id)
	}
	ids, err := parentsFirst(d.tx, ids)
	if err != nil {
		return err
	}
	slices.Reverse(ids)
	for _, id := range ids {
		if err := deletePerson(d.tx, id); err != nil {
			return err
		}
	}
	return nil
}

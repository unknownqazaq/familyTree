package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// ErrPersonChanged means the record is no longer the one the moderator saw.
var ErrPersonChanged = errors.New("person changed")

// ErrParentCycle means the new parent is the person or one of their descendants.
var ErrParentCycle = errors.New("parent is a descendant")

// Editor is who saves a person. Edits by staff are not reviewed.
type Editor struct {
	UserID int
	Staff  bool
}

func (by Editor) viewer() Viewer {
	if by.Staff {
		return AllViewer()
	}
	return UserViewer(by.UserID)
}

func isLive(p *models.Person) bool { return p.Access == "public" && p.Status == "published" }

func (r *PersonRepository) inTx(fn func(tx *sqlx.Tx) error) error {
	tx, err := r.db.Beginx()
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit()
}

// pageTx is inTx for the writers of a person's page and of the moderators'
// queue. A deadlock with a writer of the tree is lost by one of them: as with
// any other race, the caller reads the record again.
func (r *PersonRepository) pageTx(fn func(tx *sqlx.Tx) error) error {
	err := r.inTx(fn)
	var e *pq.Error
	if errors.As(err, &e) && e.Code == "40P01" { // deadlock
		return ErrPersonChanged
	}
	return err
}

// Update saves the person. When someone other than staff edits a record that
// everyone sees, what it was before the first unreviewed edit is kept for the
// moderators; an edit that is undone needs no review.
//
// person must come from a fresh read: its access and status were decided from
// that read, so if the record moved on meanwhile ErrPersonChanged is returned
// instead of publishing something nobody reviewed.
func (r *PersonRepository) Update(person *models.Person, by Editor) error {
	return r.pageTx(func(tx *sqlx.Tx) error {
		var old models.Person
		if err := tx.Get(&old, "SELECT * FROM persons WHERE id = $1 FOR NO KEY UPDATE", person.ID); err != nil {
			return err
		}
		if !old.UpdatedAt.Equal(person.UpdatedAt) {
			return ErrPersonChanged
		}
		if moved(&old, person) {
			if err := lockedBy(tx, person.ID); err != nil {
				return err
			}
		}
		if person.ParentID != nil && !sameParent(old.ParentID, person.ParentID) {
			// moveLock before the new parent, as in the writers of the tree.
			if _, err := tx.Exec("SELECT pg_advisory_xact_lock($1)", moveLock); err != nil {
				return err
			}
			if err := placeUnder(tx, *person.ParentID, by.viewer()); err != nil {
				return err
			}
		}
		return updateTx(tx, &old, person, by)
	})
}

// updateTx is Update once the row is locked. It does not ask about an open
// request: saving and deciding one changes the people who are in it.
func updateTx(tx *sqlx.Tx, old, person *models.Person, by Editor) error {
	if !by.Staff || old.Status != person.Status {
		if _, err := tx.Exec("DELETE FROM person_moderation_notes WHERE person_id = $1", person.ID); err != nil {
			return err
		}
	}
	if err := trackEdit(tx, old, person, by); err != nil {
		return err
	}
	if isLive(old) && !isLive(person) {
		if _, err := tx.Exec("INSERT INTO person_once_public (person_id) VALUES ($1) ON CONFLICT DO NOTHING", person.ID); err != nil {
			return err
		}
	}
	return updatePerson(tx, old.ParentID, person)
}

// moved: the save would change where the person stands or who sees it.
func moved(old, person *models.Person) bool {
	return !sameParent(old.ParentID, person.ParentID) || old.Access != person.Access ||
		old.Status != person.Status || old.Kind != person.Kind
}

func sameParent(a, b *int) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// trackEdit keeps the review of a live record in step with this save: an
// author's first edit opens it, a moderator's own changes are taken as agreed,
// and it closes when nothing is left to review or the record stops being live.
func trackEdit(tx *sqlx.Tx, old, person *models.Person, by Editor) error {
	if !isLive(old) || !isLive(person) {
		return dropReview(tx, person.ID)
	}
	before, err := openReview(tx, person.ID)
	if err != nil {
		return err
	}
	if by.Staff {
		if before == nil {
			return nil
		}
		name, err := personName(tx, person.ParentID)
		if err != nil {
			return err
		}
		before.Rebase(old, person, name)
		return keepReview(tx, person, before)
	}
	if before == nil {
		was := models.SnapshotOf(old)
		if was.ParentName, err = personName(tx, old.ParentID); err != nil {
			return err
		}
		before = &was
	}
	if len(before.Changed(person)) == 0 {
		return dropReview(tx, person.ID)
	}
	raw, err := json.Marshal(before)
	if err != nil {
		return err
	}
	_, err = tx.Exec(`INSERT INTO person_edit_reviews (person_id, before, edited_by) VALUES ($1, $2, $3)
		ON CONFLICT (person_id) DO UPDATE SET edited_by = EXCLUDED.edited_by, updated_at = NOW()`,
		person.ID, string(raw), by.UserID)
	return err
}

// openReview returns what the person was before its unreviewed edits, or nil
// when there are none. It shares nothing with the record: what is done to it
// must not reach what is being saved.
func openReview(q sqlx.Queryer, id int) (*models.PersonSnapshot, error) {
	var raw []byte
	err := sqlx.Get(q, &raw, "SELECT before FROM person_edit_reviews WHERE person_id = $1", id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var s models.PersonSnapshot
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, err
	}
	return &s, nil
}

// keepReview stores the open review again, or closes it when nothing is left
// to look at.
func keepReview(tx *sqlx.Tx, person *models.Person, before *models.PersonSnapshot) error {
	if len(before.Changed(person)) == 0 {
		return dropReview(tx, person.ID)
	}
	raw, err := json.Marshal(before)
	if err != nil {
		return err
	}
	_, err = tx.Exec("UPDATE person_edit_reviews SET before = $2 WHERE person_id = $1", person.ID, string(raw))
	return err
}

// agree takes the fields as they are out of the open review, if there is one:
// a moderator has accepted them, whoever made them so.
func agree(tx *sqlx.Tx, person *models.Person, fields []string) error {
	before, err := openReview(tx, person.ID)
	if err != nil || before == nil {
		return err
	}
	name, err := personName(tx, person.ParentID)
	if err != nil {
		return err
	}
	before.Take(person, fields, name)
	return keepReview(tx, person, before)
}

func dropReview(tx *sqlx.Tx, id int) error {
	_, err := tx.Exec("DELETE FROM person_edit_reviews WHERE person_id = $1", id)
	return err
}

// personName returns nil for no person.
func personName(tx *sqlx.Tx, id *int) (*string, error) {
	if id == nil {
		return nil, nil
	}
	var name string
	err := tx.Get(&name, "SELECT name FROM persons WHERE id = $1", *id)
	return &name, err
}

// moveLock serialises moves in the tree, so two of them at once cannot close a
// loop that neither sees. A variable only for the tests of this package, which
// take another key: an advisory lock is one for the whole database, and the
// tests of other packages wait on it with timers.
var moveLock int64 = 20261220

func updatePerson(tx *sqlx.Tx, oldParent *int, person *models.Person) error {
	if person.ParentID != nil && (oldParent == nil || *oldParent != *person.ParentID) {
		if _, err := tx.Exec("SELECT pg_advisory_xact_lock($1)", moveLock); err != nil {
			return err
		}
		var loop bool
		if err := tx.Get(&loop, `WITH RECURSIVE up AS (
				SELECT id, parent_id FROM persons WHERE id = $1
				UNION
				SELECT p.id, p.parent_id FROM persons p JOIN up ON p.id = up.parent_id
			) SELECT EXISTS (SELECT 1 FROM up WHERE id = $2)`, *person.ParentID, person.ID); err != nil {
			return err
		}
		if loop {
			return ErrParentCycle
		}
	}
	return tx.QueryRow(`
		UPDATE persons SET
			name = $1, parent_id = $2, reference = $3,
			designation = $4, history = $5, access = $6, status = $7,
			kind = $8, alt_name = $9, sort_order = $10, gender = $11,
			updated_at = NOW()
		WHERE id = $12 RETURNING updated_at`,
		person.Name, person.ParentID, person.Reference,
		person.Designation, person.History, person.Access, person.Status,
		person.Kind, person.AltName, person.SortOrder, person.Gender, person.ID).Scan(&person.UpdatedAt)
}

// Publish shows a pending record to everyone. version is the updated_at the
// moderator saw; if the record moved on, ErrPersonChanged is returned.
func (r *PersonRepository) Publish(id int, version time.Time) error {
	return r.pageTx(func(tx *sqlx.Tx) error {
		return publish(tx, id, version)
	})
}

func publish(tx *sqlx.Tx, id int, version time.Time) error {
	if err := decide(tx, "published", id, version); err != nil {
		return err
	}
	if err := dropReview(tx, id); err != nil {
		return err
	}
	_, err := tx.Exec("DELETE FROM person_moderation_notes WHERE person_id = $1", id)
	return err
}

// Reject declines a pending person; the note (may be nil) is for its author.
func (r *PersonRepository) Reject(id int, version time.Time, note *string) error {
	return r.pageTx(func(tx *sqlx.Tx) error {
		return reject(tx, id, version, note)
	})
}

func reject(tx *sqlx.Tx, id int, version time.Time, note *string) error {
	if err := decide(tx, "rejected", id, version); err != nil {
		return err
	}
	return saveNote(tx, id, "rejected", note)
}

// decide never touches access: a record made private meanwhile is not pending
// for anyone and must not become public by a click in the queue.
func decide(tx *sqlx.Tx, status string, id int, version time.Time) error {
	// The row is locked in a statement of its own, and the request lock is read
	// by the next one: in a single UPDATE that waited for the row, the check
	// would still see the snapshot from before a request was submitted.
	if _, err := tx.Exec("SELECT 1 FROM persons WHERE id = $1 FOR NO KEY UPDATE", id); err != nil {
		return err
	}
	if err := lockedBy(tx, id); err != nil {
		if errors.Is(err, ErrInRequest) {
			return ErrPersonChanged
		}
		return err
	}
	res, err := tx.Exec(`UPDATE persons SET status = $2, updated_at = NOW()
		WHERE id = $1 AND status = 'pending' AND access = 'public' AND updated_at = $3`, id, status, version)
	if err != nil {
		return err
	}
	return mustAffect(res)
}

func mustAffect(res sql.Result) error {
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrPersonChanged
	}
	return nil
}

func saveNote(tx *sqlx.Tx, id int, action string, note *string) error {
	_, err := tx.Exec(`INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, $2, $3)
		ON CONFLICT (person_id) DO UPDATE SET action = EXCLUDED.action, note = EXCLUDED.note, created_at = NOW()`,
		id, action, note)
	return err
}

// lockVersion locks the record if it is still the version the moderator saw,
// and returns its current parent.
func lockVersion(tx *sqlx.Tx, id int, version time.Time) (parent *int, err error) {
	err = tx.Get(&parent, "SELECT parent_id FROM persons WHERE id = $1 AND updated_at = $2 FOR NO KEY UPDATE", id, version)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrPersonChanged
	}
	return parent, err
}

func settleReview(tx *sqlx.Tx, id int) error {
	res, err := tx.Exec("DELETE FROM person_edit_reviews WHERE person_id = $1", id)
	if err != nil {
		return err
	}
	return mustAffect(res)
}

// AcceptEdit keeps the edited record as it is.
func (r *PersonRepository) AcceptEdit(id int, version time.Time) error {
	return r.pageTx(func(tx *sqlx.Tx) error {
		if _, err := lockVersion(tx, id, version); err != nil {
			return err
		}
		return settleReview(tx, id)
	})
}

// RevertEdit saves person (the old version, already put together) over the edit.
func (r *PersonRepository) RevertEdit(person *models.Person, version time.Time, note *string) error {
	return r.pageTx(func(tx *sqlx.Tx) error {
		parent, err := lockVersion(tx, person.ID, version)
		if err != nil {
			return err
		}
		if err := settleReview(tx, person.ID); err != nil {
			return err
		}
		if err := updatePerson(tx, parent, person); err != nil {
			return err
		}
		return saveNote(tx, person.ID, "reverted", note)
	})
}

func (r *PersonRepository) ModerationCounts() (models.ModerationCounts, error) {
	var c models.ModerationCounts
	err := r.db.Get(&c, `SELECT
		(SELECT COUNT(*) FROM persons p WHERE p.status = 'pending' AND p.access = 'public' AND `+notLockedSQL+`) AS pending,
		(SELECT COUNT(*) FROM person_edit_reviews e JOIN persons p ON p.id = e.person_id
			WHERE p.status = 'published' AND p.access = 'public') AS edits,
		(SELECT COUNT(*) FROM person_delete_requests d JOIN persons p ON p.id = d.person_id WHERE `+notLockedSQL+`) AS deletions,
		(SELECT COUNT(*) FROM change_requests WHERE status = 'open') AS requests`)
	return c, err
}

// GetModerationNote returns nil when there is no note.
func (r *PersonRepository) GetModerationNote(id int) (*models.ModerationNote, error) {
	var n models.ModerationNote
	err := r.db.Get(&n, "SELECT action, note, created_at FROM person_moderation_notes WHERE person_id = $1", id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &n, nil
}

// GetEditSnapshot returns what the person was before its unreviewed edits, or
// nil when there are none.
func (r *PersonRepository) GetEditSnapshot(id int) (*models.PersonSnapshot, error) {
	return openReview(r.db, id)
}

// moderationRow is a person with the user behind the record or the edit.
type moderationRow struct {
	models.Person
	UserRefID *int       `db:"user_ref_id"`
	FirstName *string    `db:"user_first_name"`
	LastName  *string    `db:"user_last_name"`
	Before    []byte     `db:"before"`
	EditedAt  *time.Time `db:"edited_at"`
	HasWives  bool       `db:"has_wives"`
}

func (row moderationRow) user() *models.UserRef {
	return userRef(row.UserRefID, row.FirstName, row.LastName)
}

func userRef(id *int, names ...*string) *models.UserRef {
	if id == nil {
		return nil
	}
	parts := []string{}
	for _, s := range names {
		if s != nil && strings.TrimSpace(*s) != "" {
			parts = append(parts, strings.TrimSpace(*s))
		}
	}
	return &models.UserRef{ID: *id, Name: strings.Join(parts, " ")}
}

// setRowCounts fills the children counts as staff sees them.
func (r *PersonRepository) setRowCounts(rows []moderationRow) {
	persons := make([]models.Person, len(rows))
	for i := range rows {
		persons[i] = rows[i].Person
	}
	r.setCounts(persons, AllViewer())
	for i := range rows {
		rows[i].Person = persons[i]
	}
}

// GetPending returns the records awaiting moderation, oldest first, so that a
// father comes before the sons added after him. For staff only: it shows
// hidden relatives and who added the record.
func (r *PersonRepository) GetPending(limit int) ([]models.PendingItem, error) {
	rows := []moderationRow{}
	if err := r.db.Select(&rows, `SELECT p.*, u.id AS user_ref_id, u.first_name AS user_first_name, u.last_name AS user_last_name
		FROM persons p LEFT JOIN users u ON u.id = p.created_by
		WHERE p.status = 'pending' AND p.access = 'public' AND `+notLockedSQL+` ORDER BY p.created_at, p.id LIMIT $1`, limit); err != nil {
		return nil, err
	}
	r.setRowCounts(rows)
	places, err := places(r.db, personIDs(rows))
	if err != nil {
		return nil, err
	}
	named := make([]namedChild, len(rows))
	for i, row := range rows {
		named[i] = namedChild{ID: row.ID, Name: row.Name, Kind: row.Kind}
		if f := places[row.ID].father; f != nil {
			named[i].Father = f.ID
		}
	}
	namesakes, err := namesakes(r.db, named)
	if err != nil {
		return nil, err
	}
	out := make([]models.PendingItem, len(rows))
	for i, row := range rows {
		pl := places[row.ID]
		out[i] = models.PendingItem{
			SearchResult:   models.SearchResult{Person: row.Person, Father: pl.father, Generation: pl.generation, Path: pl.path},
			HiddenAncestor: pl.hidden,
			Mother:         pl.mother,
			Namesakes:      namesakes[i],
			Creator:        row.user(),
		}
	}
	return out, nil
}

// GetEdits returns the unreviewed edits, oldest first. For staff only.
func (r *PersonRepository) GetEdits(limit int) ([]models.EditItem, error) {
	rows := []moderationRow{}
	if err := r.db.Select(&rows, `SELECT p.*, e.before, e.updated_at AS edited_at,
			u.id AS user_ref_id, u.first_name AS user_first_name, u.last_name AS user_last_name
		FROM person_edit_reviews e JOIN persons p ON p.id = e.person_id LEFT JOIN users u ON u.id = e.edited_by
		WHERE p.status = 'published' AND p.access = 'public'
		ORDER BY e.created_at, p.id LIMIT $1`, limit); err != nil {
		return nil, err
	}
	r.setRowCounts(rows)
	places, err := places(r.db, personIDs(rows))
	if err != nil {
		return nil, err
	}
	out := make([]models.EditItem, len(rows))
	parentIDs := []int{}
	for i, row := range rows {
		pl := places[row.ID]
		item := models.EditItem{
			SearchResult: models.SearchResult{Person: row.Person, Father: pl.father, Generation: pl.generation, Path: pl.path},
			Mother:       pl.mother,
			Editor:       row.user(),
			EditedAt:     *row.EditedAt,
		}
		if err := json.Unmarshal(row.Before, &item.Before); err != nil {
			return nil, err
		}
		item.Changed = item.Before.Changed(&row.Person)
		for _, id := range []*int{item.Before.ParentID, row.ParentID} {
			if id != nil {
				parentIDs = append(parentIDs, *id)
			}
		}
		out[i] = item
	}
	parents, err := personRefs(r.db, parentIDs)
	if err != nil {
		return nil, err
	}
	for i := range out {
		if id := out[i].Before.ParentID; id != nil {
			out[i].BeforeParent = parents[*id]
		}
		if id := out[i].ParentID; id != nil {
			out[i].Parent = parents[*id]
		}
	}
	return out, nil
}

func personRefs(q sqlx.Queryer, ids []int) (map[int]*models.PersonRef, error) {
	var found []struct {
		ID      int     `db:"id"`
		Name    string  `db:"name"`
		AltName *string `db:"alt_name"`
	}
	if err := sqlx.Select(q, &found, "SELECT id, name, alt_name FROM persons WHERE id = ANY($1)", pq.Array(ids)); err != nil {
		return nil, err
	}
	out := make(map[int]*models.PersonRef, len(found))
	for _, f := range found {
		out[f.ID] = &models.PersonRef{ID: f.ID, Name: f.Name, AltName: f.AltName}
	}
	return out, nil
}

// place is where a record stands in the whole tree, hidden records included.
type place struct {
	father     *models.PersonRef
	mother     *models.PersonRef
	generation *int
	path       []models.PersonRef
	hidden     *models.HiddenRef
}

func personIDs(rows []moderationRow) []int {
	ids := make([]int, len(rows))
	for i, row := range rows {
		ids[i] = row.ID
	}
	return ids
}

func places(q sqlx.Queryer, ids []int) (map[int]place, error) {
	var chain []struct {
		RID      int     `db:"rid"`
		ID       int     `db:"id"`
		ParentID *int    `db:"parent_id"`
		Name     string  `db:"name"`
		AltName  *string `db:"alt_name"`
		Kind     string  `db:"kind"`
		Access   string  `db:"access"`
		Status   string  `db:"status"`
		Depth    int     `db:"depth"`
	}
	if err := sqlx.Select(q, &chain, `WITH RECURSIVE chain AS (
			SELECT id AS rid, id, parent_id, name, alt_name, kind, access, status, 0 AS depth
			FROM persons WHERE id = ANY($1)
			UNION ALL
			SELECT c.rid, a.id, a.parent_id, a.name, a.alt_name, a.kind, a.access, a.status, c.depth + 1
			FROM chain c JOIN persons a ON a.id = c.parent_id WHERE c.depth < 200
		) SELECT * FROM chain ORDER BY rid, depth`, pq.Array(ids)); err != nil {
		return nil, err
	}
	out := make(map[int]place, len(ids))
	for start := 0; start < len(chain); {
		end := start
		for end < len(chain) && chain[end].RID == chain[start].RID {
			end++
		}
		pl := place{path: []models.PersonRef{}}
		persons := 0
		for _, c := range chain[start:end] {
			ref := models.PersonRef{ID: c.ID, Name: c.Name, AltName: c.AltName}
			if c.Kind == "person" {
				persons++
			}
			if c.Depth == 0 {
				continue
			}
			if pl.hidden == nil && !(c.Access == "public" && c.Status == "published") {
				pl.hidden = &models.HiddenRef{PersonRef: ref, Kind: c.Kind, Access: c.Access, Status: c.Status}
			}
			if c.Kind != "person" {
				if c.Depth == 1 {
					m := ref
					pl.mother = &m
				}
				continue
			}
			if pl.father == nil {
				f := ref
				pl.father = &f
			}
			if c.ParentID != nil { // the root itself is left out, as in search
				pl.path = append([]models.PersonRef{ref}, pl.path...)
			}
		}
		if chain[end-1].ParentID == nil && chain[start].Kind == "person" {
			n := persons
			pl.generation = &n
		}
		out[chain[start].RID] = pl
		start = end
	}
	return out, nil
}

// Ancestries returns, for every existing id, that id and its ancestors upwards.
func (r *PersonRepository) Ancestries(ids []int) (map[int][]int, error) {
	var rows []struct {
		RID int `db:"rid"`
		ID  int `db:"id"`
	}
	if err := r.db.Select(&rows, `WITH RECURSIVE chain AS (
			SELECT id AS rid, id, parent_id, 0 AS depth FROM persons WHERE id = ANY($1)
			UNION ALL
			SELECT c.rid, a.id, a.parent_id, c.depth + 1
			FROM chain c JOIN persons a ON a.id = c.parent_id WHERE c.depth < 200
		) SELECT rid, id FROM chain ORDER BY rid, depth`, pq.Array(ids)); err != nil {
		return nil, err
	}
	out := map[int][]int{}
	for _, row := range rows {
		out[row.RID] = append(out[row.RID], row.ID)
	}
	return out, nil
}

// namedChild is a child or a wife of the father, as they are or are to be.
type namedChild struct {
	ID     int
	Father int // 0: none
	Name   string
	Kind   string
}

// namesakes finds, for each in turn, the same father's other children (or
// wives) of the same name.
func namesakes(q sqlx.Queryer, named []namedChild) ([][]models.PersonRef, error) {
	ids, fathers := make([]int, len(named)), make([]int, len(named))
	names, kinds := make([]string, len(named)), make([]string, len(named))
	for i, n := range named {
		ids[i], fathers[i], names[i], kinds[i] = n.ID, n.Father, n.Name, n.Kind
	}
	var found []struct {
		N       int     `db:"n"`
		ID      int     `db:"id"`
		Name    string  `db:"name"`
		AltName *string `db:"alt_name"`
	}
	if err := sqlx.Select(q, &found, `SELECT t.n, s.id, s.name, s.alt_name
		FROM unnest($1::int[], $2::int[], $3::text[], $4::text[]) WITH ORDINALITY AS t(rid, fid, name, kind, n)
		CROSS JOIN LATERAL (
			SELECT c.* FROM persons c WHERE c.parent_id = t.fid
			UNION ALL
			SELECT c.* FROM persons w JOIN persons c ON c.parent_id = w.id WHERE w.parent_id = t.fid AND w.kind = 'wife'
		) s
		WHERE s.id <> t.rid AND s.kind = t.kind AND s.status <> 'rejected'
			AND LOWER(BTRIM(s.name)) = LOWER(BTRIM(t.name))
		ORDER BY t.n, s.id`, pq.Array(ids), pq.Array(fathers), pq.Array(names), pq.Array(kinds)); err != nil {
		return nil, err
	}
	out := make([][]models.PersonRef, len(named))
	for i := range out {
		out[i] = []models.PersonRef{}
	}
	for _, f := range found {
		out[f.N-1] = append(out[f.N-1], models.PersonRef{ID: f.ID, Name: f.Name, AltName: f.AltName})
	}
	return out, nil
}

package repository

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// ErrInRequest means the person is part of an open change request: it can be
// renamed, but not moved, hidden or deleted until the moderators decide.
var ErrInRequest = errors.New("person in request")

var (
	// ErrNoRequest means there is no such request or it is someone else's: the
	// two must not be told apart.
	ErrNoRequest = errors.New("request not found")
	// ErrRequestClosed means the request is decided or withdrawn already.
	ErrRequestClosed = errors.New("request closed")
)

// HasOthersError means that people who are not part of the request stand under
// those it has created. Names are only of those the author sees.
type HasOthersError struct{ Names []string }

func (e *HasOthersError) Error() string { return "has others" }

// lockedSQL: an unpublished person with an 'add' or 'readd' item in an open
// request. Published people are never locked.
const lockedSQL = openItemSQL + `) AND p.status <> 'published'`

// openItemSQL is left unclosed, so that a query can also ask whose request q it is.
const openItemSQL = `EXISTS (SELECT 1 FROM change_items i JOIN change_requests q ON q.id = i.request_id
	WHERE i.person_id = p.id AND i.action IN ('add','readd') AND q.status = 'open'`

// notLockedSQL is the same condition for queries over persons p.
const notLockedSQL = "NOT (" + lockedSQL + ")"

func inOpenRequest(q sqlx.Queryer, personID int) (bool, error) {
	var in bool
	err := sqlx.Get(q, &in, "SELECT "+lockedSQL+" FROM persons p WHERE p.id = $1", personID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return in, err
}

// InOpenRequest reports whether the person is locked by an open request.
func (r *PersonRepository) InOpenRequest(id int) (bool, error) {
	return inOpenRequest(r.db, id)
}

// InOwnRequest reports whether the person is locked by an open request of the
// user.
func (r *PersonRepository) InOwnRequest(id, userID int) (bool, error) {
	var mine bool
	err := r.db.Get(&mine, "SELECT "+openItemSQL+` AND q.author_id = $2) AND p.status <> 'published'
		FROM persons p WHERE p.id = $1`, id, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return mine, err
}

// lockedBy returns ErrInRequest when the person is locked; for the entry
// points, after the person's row is locked.
func lockedBy(tx *sqlx.Tx, id int) error {
	in, err := inOpenRequest(tx, id)
	if err != nil {
		return err
	}
	if in {
		return ErrInRequest
	}
	return nil
}

// inForeignRequest: the person is locked by a request of someone other than
// the author.
func inForeignRequest(q sqlx.Queryer, personID, author int) (bool, error) {
	var in bool
	err := sqlx.Get(q, &in, "SELECT "+openItemSQL+` AND q.author_id IS DISTINCT FROM $2) AND p.status <> 'published'
		FROM persons p WHERE p.id = $1`, personID, author)
	return in, err
}

// unseenSQL: the request q has an answer that its author has not looked at.
const unseenSQL = `(q.status IN ('accepted','partial','declined') AND q.seen_at IS NULL)`

// MyRequests returns the user's requests, newest first, without those withdrawn.
func (r *PersonRepository) MyRequests(userID, limit int) ([]models.Request, error) {
	return r.ownRequests(userID, "q.status <> 'withdrawn' ORDER BY q.created_at DESC, q.id DESC LIMIT $2", limit)
}

// MyRequest returns one request of the user, or ErrNoRequest.
func (r *PersonRepository) MyRequest(id, userID int) (*models.Request, error) {
	requests, err := r.ownRequests(userID, "q.id = $2", id)
	if err != nil {
		return nil, err
	}
	if len(requests) == 0 {
		return nil, ErrNoRequest
	}
	return &requests[0], nil
}

// ownRequests returns the user's requests q that match the condition on $2.
func (r *PersonRepository) ownRequests(userID int, which string, arg any) ([]models.Request, error) {
	tx, err := r.snapshot()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback() //nolint:errcheck // only reads
	v := UserViewer(userID)
	visible, _ := v.VisibleCond("f", 1)
	requests := []models.Request{}
	if err := tx.Select(&requests, fmt.Sprintf(`SELECT q.id, f.id AS family_id, q.family_name, q.source, q.status, q.note,
			q.created_at, q.updated_at, q.decided_at, NOT %s AS seen
		FROM change_requests q LEFT JOIN persons f ON f.id = q.family_id AND %s
		WHERE q.author_id = $1 AND %s`, unseenSQL, visible, which), userID, arg); err != nil {
		return nil, err
	}
	ids := make([]int, len(requests))
	at := make(map[int]int, len(requests))
	for i := range requests {
		requests[i].Items = []models.RequestItem{}
		ids[i] = requests[i].ID
		at[ids[i]] = i
	}
	items, err := requestItems(tx, v, "q.id = ANY($1) AND q.author_id = $2", pq.Array(ids), userID)
	if err != nil {
		return nil, err
	}
	for _, item := range items {
		to := &requests[at[item.RequestID]]
		to.Items = append(to.Items, item)
	}
	return requests, nil
}

// UnseenRequests counts the answers that the user has not looked at.
func (r *PersonRepository) UnseenRequests(userID int) (int, error) {
	var n int
	err := r.db.Get(&n, "SELECT COUNT(*) FROM change_requests q WHERE q.author_id = $1 AND "+unseenSQL, userID)
	return n, err
}

func (r *PersonRepository) MarkRequestsSeen(userID int) error {
	_, err := r.db.Exec("UPDATE change_requests q SET seen_at = NOW() WHERE q.author_id = $1 AND "+unseenSQL, userID)
	return err
}

// WithdrawRequest takes back an open request of the user: the people it has
// created are deleted, those it has submitted again return to what they were.
// The items stay to tell what was asked for.
func (r *PersonRepository) WithdrawRequest(id, userID int) error {
	// Whoever may not is refused before anyone is locked. The answer that counts
	// is the one after the lock: saves and withdrawals go one by one.
	if err := checkOwnOpen(r.db, id, userID); err != nil {
		return err
	}
	return asFamilyChanged(r.inTx(func(tx *sqlx.Tx) error {
		if _, err := tx.Exec("SELECT pg_advisory_xact_lock($1)", moveLock); err != nil {
			return err
		}
		if err := checkOwnOpen(tx, id, userID); err != nil {
			return err
		}
		people, err := broughtPeople(tx, id)
		if err != nil {
			return err
		}
		if err := people.lock(tx); err != nil {
			return err
		}
		// Again: they may have changed while the locks were awaited.
		if people, err = broughtPeople(tx, id); err != nil {
			return err
		}
		if err := people.restore(tx); err != nil {
			return err
		}
		if err := people.deleteAdded(tx, UserViewer(userID)); err != nil {
			return err
		}
		_, err = tx.Exec("UPDATE change_requests SET status = 'withdrawn', updated_at = NOW() WHERE id = $1", id)
		return err
	}))
}

func checkOwnOpen(q sqlx.Queryer, id, userID int) error {
	var status string
	err := sqlx.Get(q, &status, "SELECT status FROM change_requests WHERE id = $1 AND author_id = $2", id, userID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNoRequest
	}
	if err == nil && status != "open" {
		return ErrRequestClosed
	}
	return err
}

// brought are the people whom a request brings before the moderators.
type brought struct {
	added   []int
	readded []readdedPerson
}

type readdedPerson struct {
	id    int
	was   models.ItemState // before the request
	asked models.ItemState // as the request has left them
}

// broughtPeople leaves out the published: they are not the author's to delete
// or to hide, as in lockedSQL.
func broughtPeople(tx *sqlx.Tx, request int) (brought, error) {
	var b brought
	var rows []struct {
		PersonID int    `db:"person_id"`
		Action   string `db:"action"`
		Before   []byte `db:"before"`
		After    []byte `db:"after"`
	}
	if err := tx.Select(&rows, `SELECT i.person_id, i.action, i.before, i.after
		FROM change_items i JOIN persons p ON p.id = i.person_id
		WHERE i.request_id = $1 AND i.action IN ('add','readd') AND p.status <> 'published'
		ORDER BY i.id`, request); err != nil {
		return b, err
	}
	for _, row := range rows {
		if row.Action == "add" {
			b.added = append(b.added, row.PersonID)
			continue
		}
		p := readdedPerson{id: row.PersonID}
		if err := errors.Join(json.Unmarshal(row.Before, &p.was), json.Unmarshal(row.After, &p.asked)); err != nil {
			return b, err
		}
		b.readded = append(b.readded, p)
	}
	return b, nil
}

// lock locks the people and the fathers they return to, parents first, then
// all the children, hidden ones too, of those to be deleted.
func (b brought) lock(tx *sqlx.Tx) error {
	ids := slices.Clone(b.added)
	for _, p := range b.readded {
		ids = append(ids, p.id)
		if p.was.ParentID != nil {
			ids = append(ids, *p.was.ParentID)
		}
	}
	return lockPeople(tx, ids, b.added)
}

// lockPeople locks the people, parents first, then all the children, hidden
// ones too, of the parents.
func lockPeople(tx *sqlx.Tx, ids, parents []int) error {
	ids, err := parentsFirst(tx, ids)
	if err != nil {
		return err
	}
	if _, err := tx.Exec(`SELECT 1 FROM unnest($1::int[]) WITH ORDINALITY AS o(id, n) JOIN persons p ON p.id = o.id
		ORDER BY o.n FOR UPDATE OF p`, pq.Array(ids)); err != nil {
		return err
	}
	_, err = tx.Exec("SELECT 1 FROM persons WHERE parent_id = ANY($1) ORDER BY id FOR UPDATE", pq.Array(parents))
	return err
}

// parentsFirst returns those of the people who exist, each once, by the depth
// in the tree and then by id. The limit of the depth is for a loop: there
// should be none, but nobody is to hang on it.
func parentsFirst(tx *sqlx.Tx, ids []int) ([]int, error) {
	var out []int
	err := tx.Select(&out, `WITH RECURSIVE up AS (
			SELECT id, parent_id, 0 AS depth FROM persons WHERE id = ANY($1)
			UNION ALL
			SELECT up.id, p.parent_id, up.depth + 1 FROM up JOIN persons p ON p.id = up.parent_id WHERE up.depth < 200
		) SELECT id FROM up GROUP BY id ORDER BY MAX(depth), id`, pq.Array(ids))
	return out, err
}

// restore returns the people submitted again to what they were before that. A
// father who is gone, or goes with the request, is nobody. A name or a gender
// that someone has corrected since stays.
func (b brought) restore(tx *sqlx.Tx) error {
	for _, p := range b.readded {
		if _, err := tx.Exec(`UPDATE persons SET name = CASE WHEN name = $2 THEN $3 ELSE name END,
				status = $4, sort_order = $5, updated_at = NOW(),
				parent_id = (SELECT f.id FROM persons f WHERE f.id = $6 AND f.id <> ALL(COALESCE($7::int[], '{}')))
			WHERE id = $1`, p.id, p.asked.Name, p.was.Name, p.was.Status, p.was.SortOrder, p.was.ParentID, pq.Array(b.added)); err != nil {
			return err
		}
		if p.was.Note != nil {
			if err := saveNote(tx, p.id, "rejected", p.was.Note); err != nil {
				return err
			}
		}
	}
	// Only when all are back: one may have stood under another, or have had a
	// wife who returns.
	if err := b.cutLoops(tx); err != nil {
		return err
	}
	for _, p := range b.readded {
		// A husband stays a man, unless his wives go with the request.
		if _, err := tx.Exec(`UPDATE persons p SET gender = $3 WHERE p.id = $1 AND p.gender = $2
			AND NOT ($3 = 'f' AND EXISTS (SELECT 1 FROM persons w
				WHERE w.parent_id = p.id AND w.kind = 'wife' AND w.id <> ALL(COALESCE($4::int[], '{}'))))`,
			p.id, p.asked.Gender, p.was.Gender, pq.Array(b.added)); err != nil {
			return err
		}
	}
	return nil
}

// cutLoops leaves without a father those whose former father stands below them
// by now. A loop of several is cut once, at the oldest record.
func (b brought) cutLoops(tx *sqlx.Tx) error {
	ids := make([]int, len(b.readded))
	for i, p := range b.readded {
		ids[i] = p.id
	}
	for {
		var id *int
		if err := tx.Get(&id, `WITH RECURSIVE up AS (
				SELECT id, parent_id FROM persons WHERE id = ANY($1)
				UNION
				SELECT up.id, p.parent_id FROM up JOIN persons p ON p.id = up.parent_id
			) SELECT MIN(id) FROM up WHERE parent_id = id`, pq.Array(ids)); err != nil || id == nil {
			return err
		}
		if _, err := tx.Exec("UPDATE persons SET parent_id = NULL WHERE id = $1", *id); err != nil {
			return err
		}
	}
}

// deleteAdded deletes the created people, the lowest first. Others under them
// stop it if v sees them; the hidden lose their parent, as in any deletion, and
// nothing is said of them.
func (b brought) deleteAdded(tx *sqlx.Tx, v Viewer) error {
	if len(b.added) == 0 {
		return nil
	}
	visible, _ := v.VisibleCond("p", 2)
	var others []string
	if err := tx.Select(&others, `SELECT p.name FROM persons p
		WHERE p.parent_id = ANY($1) AND p.id <> ALL($1) AND `+visible+` ORDER BY p.id`, pq.Array(b.added), v.UserID); err != nil {
		return err
	}
	if len(others) > 0 {
		return &HasOthersError{Names: others}
	}
	ids, err := parentsFirst(tx, b.added)
	if err != nil {
		return err
	}
	slices.Reverse(ids)
	for _, id := range ids {
		if err := deletePerson(tx, id); err != nil {
			return err
		}
	}
	return nil
}

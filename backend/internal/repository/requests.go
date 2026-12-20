package repository

import (
	"database/sql"
	"errors"

	"github.com/jmoiron/sqlx"
)

// ErrInRequest means the person is part of an open change request: it can be
// renamed, but not moved, hidden or deleted until the moderators decide.
var ErrInRequest = errors.New("person in request")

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

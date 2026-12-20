package repository

import (
	"database/sql"
	"errors"
	"time"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
)

// ErrHasWives means the wives must be deleted or moved first.
var ErrHasWives = errors.New("person has wives")

// Delete removes a person. The children lose their parent, so their version
// moves on: a moderator who saw «son of X» must look again.
func (r *PersonRepository) Delete(id int) error {
	return r.inTx(func(tx *sqlx.Tx) error {
		if _, err := tx.Exec("SELECT 1 FROM persons WHERE id = $1 FOR UPDATE", id); err != nil {
			return err
		}
		return deletePerson(tx, id)
	})
}

// DeleteHidden removes a person that not everyone sees. If it has become
// public meanwhile, ErrPersonChanged is returned: that needs a moderator.
func (r *PersonRepository) DeleteHidden(id int) error {
	return r.inTx(func(tx *sqlx.Tx) error {
		live, err := lockLive(tx, id)
		if err != nil {
			return err
		}
		if live {
			return ErrPersonChanged
		}
		return deletePerson(tx, id)
	})
}

func lockLive(tx *sqlx.Tx, id int) (live bool, err error) {
	err = tx.Get(&live, "SELECT access = 'public' AND status = 'published' FROM persons WHERE id = $1 FOR UPDATE", id)
	if errors.Is(err, sql.ErrNoRows) {
		return false, ErrPersonChanged
	}
	return live, err
}

// deletePerson expects the person to be locked: the parent first, then the
// children in id order, as in SetChildOrder.
func deletePerson(tx *sqlx.Tx, id int) error {
	if _, err := tx.Exec("SELECT 1 FROM persons WHERE parent_id = $1 ORDER BY id FOR NO KEY UPDATE", id); err != nil {
		return err
	}
	if _, err := tx.Exec("UPDATE persons SET parent_id = NULL, updated_at = NOW() WHERE parent_id = $1", id); err != nil {
		return err
	}
	_, err := tx.Exec("DELETE FROM persons WHERE id = $1", id)
	return err
}

// RequestDelete asks the moderators to delete a record that everyone sees; for
// any other ErrPersonChanged is returned. Asking again changes nothing.
func (r *PersonRepository) RequestDelete(id, userID int) error {
	return r.inTx(func(tx *sqlx.Tx) error {
		live, err := lockLive(tx, id)
		if err != nil {
			return err
		}
		if !live {
			return ErrPersonChanged
		}
		if _, err := tx.Exec("DELETE FROM person_moderation_notes WHERE person_id = $1 AND action = 'kept'", id); err != nil {
			return err
		}
		_, err = tx.Exec("INSERT INTO person_delete_requests (person_id, requested_by) VALUES ($1, $2) ON CONFLICT (person_id) DO NOTHING", id, userID)
		return err
	})
}

// CancelDelete withdraws the request, if there is one.
func (r *PersonRepository) CancelDelete(id int) error {
	_, err := r.db.Exec("DELETE FROM person_delete_requests WHERE person_id = $1", id)
	return err
}

func (r *PersonRepository) HasDeleteRequest(id int) (bool, error) {
	var has bool
	err := r.db.Get(&has, "SELECT EXISTS (SELECT 1 FROM person_delete_requests WHERE person_id = $1)", id)
	return has, err
}

func settleDeletion(tx *sqlx.Tx, id int) error {
	res, err := tx.Exec("DELETE FROM person_delete_requests WHERE person_id = $1", id)
	if err != nil {
		return err
	}
	return mustAffect(res)
}

// ApproveDelete deletes the person as requested. version is the updated_at the
// moderator saw; if the record or the request moved on, ErrPersonChanged.
func (r *PersonRepository) ApproveDelete(id int, version time.Time) error {
	return r.inTx(func(tx *sqlx.Tx) error {
		// FOR UPDATE also keeps a new wife from being added meanwhile.
		if _, err := tx.Exec("SELECT 1 FROM persons WHERE id = $1 FOR UPDATE", id); err != nil {
			return err
		}
		if _, err := lockVersion(tx, id, version); err != nil {
			return err
		}
		if err := settleDeletion(tx, id); err != nil {
			return err
		}
		var wives bool
		if err := tx.Get(&wives, "SELECT EXISTS (SELECT 1 FROM persons WHERE parent_id = $1 AND kind = 'wife')", id); err != nil {
			return err
		}
		if wives {
			return ErrHasWives
		}
		return deletePerson(tx, id)
	})
}

// RefuseDelete keeps the person; the note (may be nil) is for its author.
func (r *PersonRepository) RefuseDelete(id int, version time.Time, note *string) error {
	return r.inTx(func(tx *sqlx.Tx) error {
		if _, err := lockVersion(tx, id, version); err != nil {
			return err
		}
		if err := settleDeletion(tx, id); err != nil {
			return err
		}
		return saveNote(tx, id, "kept", note)
	})
}

// GetDeletions returns the requests to delete, oldest first. For staff only.
func (r *PersonRepository) GetDeletions(limit int) ([]models.DeletionItem, error) {
	rows := []moderationRow{}
	if err := r.db.Select(&rows, `SELECT p.*, d.created_at AS edited_at,
			EXISTS (SELECT 1 FROM persons w WHERE w.parent_id = p.id AND w.kind = 'wife') AS has_wives,
			u.id AS user_ref_id, u.first_name AS user_first_name, u.last_name AS user_last_name
		FROM person_delete_requests d JOIN persons p ON p.id = d.person_id LEFT JOIN users u ON u.id = d.requested_by
		WHERE p.status = 'published' AND p.access = 'public'
		ORDER BY d.created_at, p.id LIMIT $1`, limit); err != nil {
		return nil, err
	}
	r.setRowCounts(rows)
	places, err := r.places(rows)
	if err != nil {
		return nil, err
	}
	out := make([]models.DeletionItem, len(rows))
	for i, row := range rows {
		pl := places[row.ID]
		out[i] = models.DeletionItem{
			SearchResult: models.SearchResult{Person: row.Person, Father: pl.father, Generation: pl.generation, Path: pl.path},
			Mother:       pl.mother,
			HasWives:     row.HasWives,
			Requester:    row.user(),
			RequestedAt:  *row.EditedAt,
		}
	}
	return out, nil
}

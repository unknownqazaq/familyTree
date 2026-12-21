package repository

import (
	"errors"

	"family-tree/internal/models"
	"sort"

	"github.com/jmoiron/sqlx"
)

type PersonRepository struct {
	db *sqlx.DB
}

func NewPersonRepository(db *sqlx.DB) *PersonRepository {
	return &PersonRepository{db: db}
}

// Query texts are constants so tests can assert them without a database.
const (
	childrenSQL = `SELECT * FROM persons WHERE parent_id = $1 ORDER BY sort_order NULLS LAST, name`

	childrenForUserSQL = `SELECT * FROM persons
		WHERE parent_id = $1
		AND ((access = 'public' AND status = 'published') OR created_by = $2
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $2))
		ORDER BY sort_order NULLS LAST, name`
)

// ErrParentNotFound means there is no such parent or the caller does not see
// him: the two must not be told apart.
var ErrParentNotFound = errors.New("parent not found")

// Create inserts the person, under a parent as placeUnder allows.
func (r *PersonRepository) Create(person *models.Person, v Viewer) error {
	if person.ParentID == nil {
		return insertPerson(r.db, person)
	}
	return r.inTx(func(tx *sqlx.Tx) error {
		if err := placeUnder(tx, *person.ParentID, v); err != nil {
			return err
		}
		return insertPerson(tx, person)
	})
}

// placeUnder locks the parent whom somebody is to be put under: ErrParentNotFound
// when v does not see him, ErrInRequest when he is somebody new of an open
// request (its family panel puts people under him, into the request, so that
// all is decided together).
func placeUnder(tx *sqlx.Tx, parent int, v Viewer) error {
	// The lock is a statement of its own, as in decide(): the next ones see
	// what it has waited for.
	if _, err := tx.Exec("SELECT 1 FROM persons WHERE id = $1 FOR KEY SHARE", parent); err != nil {
		return err
	}
	cond, uses := v.VisibleCond("p", 2)
	args := []any{parent}
	if uses {
		args = append(args, v.UserID)
	}
	var seen bool
	if err := tx.Get(&seen, "SELECT EXISTS (SELECT 1 FROM persons p WHERE p.id = $1 AND "+cond+")", args...); err != nil {
		return err
	}
	if !seen {
		return ErrParentNotFound
	}
	return lockedBy(tx, parent)
}

func insertPerson(q sqlx.Queryer, person *models.Person) error {
	query := `
		INSERT INTO persons (name, parent_id, reference, designation, history, access, status, created_by, kind, alt_name, gender, sort_order)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		RETURNING id, created_at, updated_at`
	gender := person.Gender
	if gender == "" {
		gender = "m"
		if person.Kind == "wife" {
			gender = "f"
		}
		person.Gender = gender
	}
	return q.QueryRowx(query,
		person.Name, person.ParentID, person.Reference,
		person.Designation, person.History, person.Access, person.Status, person.CreatedBy,
		person.Kind, person.AltName, gender, person.SortOrder,
	).Scan(&person.ID, &person.CreatedAt, &person.UpdatedAt)
}

func (r *PersonRepository) GetByID(id int) (*models.Person, error) {
	person := &models.Person{}
	err := r.db.Get(person, "SELECT * FROM persons WHERE id = $1", id)
	if err != nil {
		return nil, err
	}
	return person, nil
}

func (r *PersonRepository) GetChildren(parentID int) ([]models.Person, error) {
	children := []models.Person{}
	err := r.db.Select(&children, childrenSQL, parentID)
	if err != nil {
		return nil, err
	}
	r.setCounts(children, AllViewer())
	return children, nil
}

func (r *PersonRepository) GetChildrenForUser(parentID, userID int) ([]models.Person, error) {
	children := []models.Person{}
	err := r.db.Select(&children, childrenForUserSQL, parentID, userID)
	if err != nil {
		return nil, err
	}
	r.setCounts(children, UserViewer(userID))
	return children, nil
}

func (r *PersonRepository) GetRootsPublic() ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons,
		"SELECT * FROM persons WHERE parent_id IS NULL AND access = 'public' AND status = 'published' ORDER BY id")
	if err != nil {
		return nil, err
	}
	r.setCounts(persons, PublicViewer())
	return persons, nil
}

func (r *PersonRepository) GetRootsForUser(userID int) ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons,
		`SELECT * FROM persons
		WHERE parent_id IS NULL
		AND ((access = 'public' AND status = 'published') OR created_by = $1
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $1))
		ORDER BY id`, userID)
	if err != nil {
		return nil, err
	}
	r.setCounts(persons, UserViewer(userID))
	return persons, nil
}

func (r *PersonRepository) GetAllPublic() ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons, "SELECT * FROM persons WHERE access = 'public' AND status = 'published' ORDER BY id")
	if err != nil {
		return nil, err
	}
	r.setCounts(persons, PublicViewer())
	return persons, nil
}

func (r *PersonRepository) GetAllForUser(userID int) ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons,
		`SELECT * FROM persons
		WHERE (access = 'public' AND status = 'published') OR created_by = $1
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $1)
		ORDER BY id`, userID)
	if err != nil {
		return nil, err
	}
	r.setCounts(persons, UserViewer(userID))
	return persons, nil
}

func (r *PersonRepository) IsEditor(personID, userID int) (bool, error) {
	var count int
	err := r.db.Get(&count,
		`SELECT COUNT(*) FROM person_editors WHERE person_id = $1 AND user_id = $2`,
		personID, userID)
	return count > 0, err
}

func (r *PersonRepository) CanAccess(personID, userID int) (bool, error) {
	var count int
	err := r.db.Get(&count,
		`SELECT COUNT(*) FROM persons
		WHERE id = $1 AND ((access = 'public' AND status = 'published') OR created_by = $2
			OR id IN (SELECT person_id FROM person_editors WHERE user_id = $2))`,
		personID, userID)
	return count > 0, err
}

func (r *PersonRepository) GetRecent(limit int) ([]models.Person, error) {
	persons := []models.Person{}
	err := r.db.Select(&persons, "SELECT * FROM persons ORDER BY created_at DESC LIMIT $1", limit)
	return persons, err
}

// SetChildOrder assigns sort_order 1..n to ordered and clears it for cleared,
// atomically. Every UPDATE is guarded by parent_id so ids of other parents are
// never touched; updated_at and status are left alone.
func (r *PersonRepository) SetChildOrder(parentID int, ordered []int, cleared []int) error {
	tx, err := r.db.Beginx()
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after commit

	// Serialise reorders of the same parent, then touch child rows in id order
	// so overlapping writers can never lock them in opposite orders.
	if _, err := tx.Exec(`SELECT 1 FROM persons WHERE id = $1 FOR NO KEY UPDATE`, parentID); err != nil {
		return err
	}
	type upd struct{ id, pos int }
	ups := make([]upd, 0, len(ordered)+len(cleared))
	for i, id := range ordered {
		ups = append(ups, upd{id, i + 1})
	}
	for _, id := range cleared {
		ups = append(ups, upd{id, 0})
	}
	sort.SliceStable(ups, func(i, j int) bool { return ups[i].id < ups[j].id })
	for _, u := range ups {
		var pos any = u.pos
		if u.pos == 0 {
			pos = nil
		}
		if _, err := tx.Exec(`UPDATE persons SET sort_order = $1 WHERE id = $2 AND parent_id = $3`, pos, u.id, parentID); err != nil {
			return err
		}
	}
	return tx.Commit()
}

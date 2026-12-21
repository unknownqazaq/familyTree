package repository

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// ErrNotVisible means the caller cannot see the person or there is none: the
// two must not be told apart.
var ErrNotVisible = errors.New("access denied")

// GetFamily returns the family of the person as v sees it. For a wife it is
// her husband's, unless v cannot see him. For staff v.UserID says who asks.
func (r *PersonRepository) GetFamily(id int, v Viewer) (*models.Family, error) {
	// One snapshot for all the queries, or the version would not match the rest.
	tx, err := r.snapshot()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback() //nolint:errcheck // only reads
	return loadFamily(tx, id, v)
}

// snapshot begins a read in which all the queries see the same moment.
func (r *PersonRepository) snapshot() (*sqlx.Tx, error) {
	return r.db.BeginTxx(context.Background(), &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
}

func loadFamily(q sqlx.Ext, id int, v Viewer) (*models.Family, error) {
	head, err := familyHead(q, id, v)
	if err != nil {
		return nil, err
	}
	members, err := familyMembers(q, head, v)
	if err != nil {
		return nil, err
	}
	f := &models.Family{Wives: []models.FamilyMember{}, Children: []models.FamilyMember{}, Changes: []models.RequestItem{}}
	for _, m := range members {
		switch {
		case m.ID == head:
			f.Head = m
		case m.Kind == "wife":
			f.Wives = append(f.Wives, m)
		default:
			f.Children = append(f.Children, m)
		}
	}
	if f.Head.ID == 0 { // gone between the two queries
		return nil, ErrNotVisible
	}
	f.OnlyPrivate = f.Head.Access == "private"
	f.CanEditHead = v.All || f.Head.Mine
	if f.Generation, f.Path, err = lineage(q, head, v); err != nil {
		return nil, err
	}
	// Staff save at once: no request of their own to go on with.
	if !v.All && v.UserID != 0 {
		if f.Request, err = openRequest(q, head, v); err != nil {
			return nil, err
		}
		if f.Changes, err = openChanges(q, f, v); err != nil {
			return nil, err
		}
	}
	f.Version, err = familyVersion(members, f.Request, f.Changes)
	return f, err
}

// familyHead returns whose family is shown for the person.
func familyHead(q sqlx.Queryer, id int, v Viewer) (int, error) {
	p, uses := v.VisibleCond("p", 2)
	h, _ := v.VisibleCond("h", 2)
	args := []any{id}
	if uses {
		args = append(args, v.UserID)
	}
	var head int
	err := sqlx.Get(q, &head, fmt.Sprintf(`SELECT COALESCE(h.id, p.id) FROM persons p
		LEFT JOIN persons h ON h.id = p.parent_id AND p.kind = 'wife' AND %s
		WHERE p.id = $1 AND %s`, h, p), args...)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrNotVisible
	}
	return head, err
}

// familyMembers returns the head, the wives and the children of the head and
// of the visible wives. A child of a hidden wife is left out, as in the counts:
// it would tell of her.
func familyMembers(q sqlx.Queryer, head int, v Viewer) ([]models.FamilyMember, error) {
	wife, _ := v.VisibleCond("w", 2)
	return membersWhere(q, v, fmt.Sprintf(`p.id = $1 OR p.parent_id = $1 OR p.parent_id = ANY(ARRAY(
		SELECT w.id FROM persons w WHERE w.parent_id = $1 AND w.kind = 'wife' AND %s))`, wife), head)
}

// membersWhere returns the people v sees among those that match the condition
// on p and $1.
func membersWhere(q sqlx.Queryer, v Viewer, which string, arg any) ([]models.FamilyMember, error) {
	cond := func(alias string) string {
		c, _ := v.VisibleCond(alias, 2)
		return c
	}
	inRequest := lockedSQL
	if !v.All {
		inRequest = openItemSQL + ` AND q.author_id = $2) AND p.status <> 'published'`
	}
	members := []models.FamilyMember{}
	err := sqlx.Select(q, &members, fmt.Sprintf(`SELECT p.id, p.name, p.alt_name, f.id AS parent_id, p.kind, p.gender,
			CASE WHEN p.sort_order IS NOT NULL AND f.id IS NOT NULL THEN
				(SELECT COUNT(DISTINCT s.sort_order) + 1 FROM persons s
				WHERE s.parent_id = p.parent_id AND s.sort_order < p.sort_order AND %[3]s) END AS sort_order,
			p.access, p.status,
			(SELECT COUNT(*) FROM persons c WHERE c.parent_id = p.id AND %[4]s) AS children_count,
			COALESCE(p.created_by = $2, false) OR e.user_id IS NOT NULL AS mine,
			COALESCE(p.created_by = $2, false) AS owner,
			(%[5]s) AS in_request,
			EXISTS (SELECT 1 FROM person_once_public o WHERE o.person_id = p.id) AS was_public,
			n.note
		FROM persons p
		LEFT JOIN persons f ON f.id = p.parent_id AND %[2]s
		LEFT JOIN person_editors e ON e.person_id = p.id AND e.user_id = $2
		LEFT JOIN person_moderation_notes n ON n.person_id = p.id AND n.action = 'rejected'
		WHERE %[1]s AND (%[6]s)
		ORDER BY sort_order NULLS LAST, p.name, p.id`, // the place computed above, not the column
		cond("p"), cond("f"), cond("s"), cond("c"), inRequest, which), arg, v.UserID)
	if err != nil {
		return nil, err
	}
	for i := range members {
		m := &members[i]
		if v.All {
			m.Locked = m.InRequest
		} else {
			m.Locked = !m.Mine && !(m.Access == "public" && m.Status == "published")
		}
		if !m.Mine {
			m.Note = nil
			m.WasPublic = m.WasPublic && v.All
		}
	}
	return members, nil
}

// lineage returns the generation and the visible line above the person, with
// the meaning they have in SearchV2.
func lineage(q sqlx.Queryer, id int, v Viewer) (*int, []models.PersonRef, error) {
	visible, uses := v.VisibleCond("a", 2)
	args := []any{id}
	if uses {
		args = append(args, v.UserID)
	}
	var row struct {
		Generation *int            `db:"generation"`
		Path       json.RawMessage `db:"path"`
	}
	if err := sqlx.Get(q, &row, ancestryCTE("SELECT * FROM persons WHERE id = $1", visible)+`
		SELECT CASE WHEN i.complete AND m.kind = 'person' THEN i.npersons::int END AS generation, i.path
		FROM info i JOIN persons m ON m.id = i.rid`, args...); err != nil {
		return nil, nil, err
	}
	path := []models.PersonRef{}
	err := json.Unmarshal(row.Path, &path)
	return row.Generation, path, err
}

// openRequest returns the user's open request that a change of this family
// joins: the one that brings the head, else the one about the family. Nil when
// there is none.
func openRequest(q sqlx.Queryer, head int, v Viewer) (*models.RequestRef, error) {
	visible, _ := v.VisibleCond("f", 2)
	var ref models.RequestRef
	err := sqlx.Get(q, &ref, fmt.Sprintf(`SELECT q.id, f.id AS family_id, q.family_name, q.source
		FROM change_requests q
		LEFT JOIN persons f ON f.id = q.family_id AND %s
		CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM change_items i
			WHERE i.request_id = q.id AND i.person_id = $1 AND i.action IN ('add','readd')) AS yes) brings
		WHERE q.author_id = $2 AND q.status = 'open' AND (brings.yes OR q.family_id = $1)
		ORDER BY brings.yes DESC, q.id LIMIT 1`, visible), head, v.UserID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &ref, nil
}

type itemRow struct {
	models.RequestItem
	BeforeJSON []byte `db:"before_json"`
	AfterJSON  []byte `db:"after_json"`
}

// ofFamilySQL: the open item i of request q by the user is shown with a family,
// so a save of that family replaces it. Everyone who reads or drops such items
// must ask in these words, or a save would drop what nobody was shown. An
// 'order' is of the family whose children it puts in order, not of every family
// that its person is in. Its arguments are those of familyItemArgs, $1 to $4.
const ofFamilySQL = `(q.author_id = $2 AND q.status = 'open' AND i.action IN ('change','delete','order')
	AND (i.family_id = $1 OR i.person_id = ANY(CASE WHEN i.action = 'order' THEN $4::int[] ELSE $3::int[] END)))`

func familyItemArgs(f *models.Family, user int) []any {
	parents := []int{f.Head.ID}
	for _, w := range f.Wives {
		parents = append(parents, w.ID)
	}
	members := slices.Clone(parents)
	for _, c := range f.Children {
		members = append(members, c.ID)
	}
	return []any{f.Head.ID, user, pq.Array(members), pq.Array(parents)}
}

// openChanges returns the user's open changes about the family or its members.
func openChanges(q sqlx.Queryer, f *models.Family, v Viewer) ([]models.RequestItem, error) {
	return requestItems(q, v, ofFamilySQL, familyItemArgs(f, v.UserID)...)
}

// requestItems returns the items i of requests q that match the condition, as
// their author may see them now. The author v.UserID must be $2.
func requestItems(q sqlx.Queryer, v Viewer, which string, args ...any) ([]models.RequestItem, error) {
	items, err := loadItems(q, v, which, args...)
	if err != nil {
		return nil, err
	}
	return items, hideUnseen(q, items, v)
}

// loadItems returns the items as they are stored, but for links to a person or
// a family that v does not see.
func loadItems(q sqlx.Queryer, v Viewer, which string, args ...any) ([]models.RequestItem, error) {
	family, _ := v.VisibleCond("f", 2)
	person, _ := v.VisibleCond("p", 2)
	rows := []itemRow{}
	if err := sqlx.Select(q, &rows, fmt.Sprintf(`SELECT i.id, i.request_id, i.action, f.id AS family_id, i.family_name, p.id AS person_id,
			i.before AS before_json, i.after AS after_json, i.result
		FROM change_items i
		JOIN change_requests q ON q.id = i.request_id
		LEFT JOIN persons f ON f.id = i.family_id AND %s
		LEFT JOIN persons p ON p.id = i.person_id AND %s
		WHERE %s
		ORDER BY i.id`, family, person, which), args...); err != nil {
		return nil, err
	}
	items := make([]models.RequestItem, len(rows))
	for i, row := range rows {
		items[i] = row.RequestItem
		for _, side := range []struct {
			raw []byte
			to  **models.ItemState
		}{{row.BeforeJSON, &items[i].Before}, {row.AfterJSON, &items[i].After}} {
			if side.raw == nil {
				continue
			}
			if err := json.Unmarshal(side.raw, side.to); err != nil {
				return nil, err
			}
		}
	}
	return items, nil
}

// hideUnseen leaves the author the texts of their request but takes away what
// now points at a record they cannot see, deleted or hidden alike. The stored
// sort_order goes too: next to the places in the family it would tell of hidden
// siblings.
func hideUnseen(q sqlx.Queryer, items []models.RequestItem, v Viewer) error {
	states := []*models.ItemState{}
	refs := []int{}
	for _, item := range items {
		for _, s := range []*models.ItemState{item.Before, item.After} {
			if s == nil {
				continue
			}
			states = append(states, s)
			if s.ParentID != nil {
				refs = append(refs, *s.ParentID)
			}
			for _, p := range s.Order {
				refs = append(refs, p.ID)
			}
		}
	}
	if len(states) == 0 {
		return nil
	}
	cond, uses := v.VisibleCond("p", 2)
	args := []any{pq.Array(refs)}
	if uses {
		args = append(args, v.UserID)
	}
	var ids []int
	if err := sqlx.Select(q, &ids, "SELECT p.id FROM persons p WHERE p.id = ANY($1) AND "+cond, args...); err != nil {
		return err
	}
	seen := make(map[int]bool, len(ids))
	for _, id := range ids {
		seen[id] = true
	}
	for _, s := range states {
		s.SortOrder = nil
		if s.ParentID != nil && !seen[*s.ParentID] {
			s.ParentID = nil
		}
		var order []models.PersonRef
		for _, p := range s.Order {
			if seen[p.ID] {
				order = append(order, p)
			}
		}
		s.Order = order
	}
	return nil
}

// familyVersion changes when the caller would see another family or other
// changes of their own, the source of their request included: a panel that
// sends a source it was not shown would put back an older one. Texts such as
// the history are left out on purpose: editing them on the person's page must
// not upset an open panel.
func familyVersion(members []models.FamilyMember, request *models.RequestRef, changes []models.RequestItem) (string, error) {
	type person struct {
		ID, Children        int
		Name, Gender, Kind  string
		Access, Status      string
		ParentID, SortOrder *int
	}
	type change struct {
		ID    int
		After *models.ItemState
	}
	var seen struct {
		People  []person
		Request *models.RequestRef // the caller's own
		Changes []change
	}
	seen.Request = request
	for _, m := range members {
		seen.People = append(seen.People, person{
			ID: m.ID, Children: m.ChildrenCount, Name: m.Name, Gender: m.Gender, Kind: m.Kind,
			Access: m.Access, Status: m.Status, ParentID: m.ParentID, SortOrder: m.SortOrder,
		})
	}
	for _, c := range changes {
		seen.Changes = append(seen.Changes, change{c.ID, c.After})
	}
	raw, err := json.Marshal(seen)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

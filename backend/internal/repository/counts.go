package repository

import (
	"fmt"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
	"github.com/lib/pq"
)

// childrenCountSQL builds the one-query batch count of visible children.
// $1 = id array, $2 = user id (only when the viewer uses it).
// children(P) = visible kind='person' children of P
//   - visible children of each visible wife of P.
func childrenCountSQL(v Viewer) (string, func([]int) []any) {
	c, _ := v.VisibleCond("c", 2)
	w, _ := v.VisibleCond("w", 2)
	s, uses := v.VisibleCond("s", 2)
	// Columns: parent, visible children (incl. wives' sons), visible wives.
	q := fmt.Sprintf(`SELECT pid, SUM(n)::int, SUM(wv)::int FROM (
		SELECT c.parent_id AS pid, COUNT(*) AS n, 0 AS wv FROM persons c
		WHERE c.parent_id = ANY($1) AND c.kind = 'person' AND %s GROUP BY c.parent_id
		UNION ALL
		SELECT w.parent_id AS pid, COUNT(s.id) AS n, COUNT(DISTINCT w.id) AS wv FROM persons w
		LEFT JOIN persons s ON s.parent_id = w.id AND s.kind = 'person' AND %s
		WHERE w.parent_id = ANY($1) AND w.kind = 'wife' AND %s GROUP BY w.parent_id
	) t GROUP BY pid`, c, s, w)
	args := func(ids []int) []any {
		a := []any{pq.Array(ids)}
		if uses {
			a = append(a, v.UserID)
		}
		return a
	}
	return q, args
}

type childStat struct{ children, wives int }

func childrenCounts(q sqlx.Queryer, ids []int, v Viewer) (map[int]childStat, error) {
	query, args := childrenCountSQL(v)
	rows, err := q.Query(query, args(ids)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[int]childStat, len(ids))
	for rows.Next() {
		var pid int
		var st childStat
		if err := rows.Scan(&pid, &st.children, &st.wives); err != nil {
			return nil, err
		}
		out[pid] = st
	}
	return out, rows.Err()
}

// HasVisibleChildren reports whether id is expandable for the viewer: it has a
// visible child count > 0 or at least one visible wife (even without sons).
func (r *PersonRepository) HasVisibleChildren(id int, v Viewer) (bool, error) {
	m, err := childrenCounts(r.db, []int{id}, v)
	if err != nil {
		return false, err
	}
	st := m[id]
	return st.children > 0 || st.wives > 0, nil
}

// setCounts sets ChildrenCount and HasChildren for the persons using a single
// query. Errors are non-fatal: the fields stay at their zero value.
func (r *PersonRepository) setCounts(persons []models.Person, v Viewer) {
	if len(persons) == 0 {
		return
	}
	ids := make([]int, len(persons))
	for i, p := range persons {
		ids[i] = p.ID
	}
	counts, err := childrenCounts(r.db, ids, v)
	if err != nil {
		return
	}
	for i := range persons {
		st := counts[persons[i].ID]
		n := st.children
		persons[i].ChildrenCount = &n
		persons[i].HasChildren = n > 0 || st.wives > 0
	}
}

// Counts returns the viewer-visible children count and descendants count
// (kind='person' records in the subtree). Traversal never passes through a
// record the viewer cannot see; wives are traversed but not counted.
func (r *PersonRepository) Counts(id int, v Viewer) (children, descendants int, err error) {
	cm, err := childrenCounts(r.db, []int{id}, v)
	if err != nil {
		return 0, 0, err
	}
	children = cm[id].children

	base, _ := v.VisibleCond("a", 2)
	rec, uses := v.VisibleCond("a", 2)
	q := fmt.Sprintf(`WITH RECURSIVE d AS (
		SELECT a.id, a.kind FROM persons a WHERE a.parent_id = $1 AND %s
		UNION
		SELECT a.id, a.kind FROM persons a JOIN d ON a.parent_id = d.id WHERE %s
	) SELECT COUNT(*) FROM d WHERE kind = 'person'`, base, rec)
	args := []any{id}
	if uses {
		args = append(args, v.UserID)
	}
	if err = r.db.Get(&descendants, q, args...); err != nil {
		return 0, 0, err
	}
	return children, descendants, nil
}

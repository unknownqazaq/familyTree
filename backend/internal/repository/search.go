package repository

import (
	"encoding/json"
	"fmt"
	"strings"

	"family-tree/internal/models"
)

// SearchParams are the inputs of a person search. Q matches name/alt_name,
// Father matches the nearest non-wife ancestor's name/alt_name; ZhuzID/RuID
// restrict results to descendants of that record.
type SearchParams struct {
	Q, Father string
	ZhuzID    *int
	RuID      *int
	Limit     int
}

// maxSearchCandidates bounds how many matches enter ancestor-chain expansion.
const maxSearchCandidates = 200

var likeEscaper = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)

// likeContains builds a case-insensitive "contains" pattern with wildcards escaped.
func likeContains(s string) string { return "%" + likeEscaper.Replace(s) + "%" }

type searchRow struct {
	models.Person
	FatherID   *int            `db:"father_id"`
	FatherName *string         `db:"father_name"`
	FatherAlt  *string         `db:"father_alt"`
	Generation *int            `db:"generation"`
	PathJSON   json.RawMessage `db:"path"`
}

// SearchV2 finds persons visible to v. All ancestor information (father,
// generation, path) comes from one recursive query that walks upward only
// through records visible to v, so a hidden ancestor's name never appears and
// generation is nil when the chain to the root is broken.
func (r *PersonRepository) SearchV2(p SearchParams, v Viewer) ([]models.SearchResult, error) {
	limit := p.Limit
	if limit <= 0 {
		limit = 20
	}
	vm, uses := v.VisibleCond("m", 6)
	va, _ := v.VisibleCond("a", 6)
	vp, _ := v.VisibleCond("p", 6)
	vg, _ := v.VisibleCond("g", 6)
	var father any
	if p.Father != "" {
		father = likeContains(p.Father)
	}
	fm := func(a string) string {
		return fmt.Sprintf(`(LOWER(%[1]s.name) LIKE LOWER($2::text) ESCAPE '\' OR LOWER(COALESCE(%[1]s.alt_name, '')) LIKE LOWER($2::text) ESCAPE '\')`, a)
	}
	q := fmt.Sprintf(`WITH RECURSIVE chain AS (
		SELECT m.id AS rid, m.id AS id, m.parent_id, m.name, m.alt_name, m.kind, 0 AS depth
		FROM (SELECT m.* FROM persons m
			WHERE %[1]s
			AND ($1::text = '%%%%' OR LOWER(m.name) LIKE LOWER($1::text) ESCAPE '\' OR LOWER(COALESCE(m.alt_name, '')) LIKE LOWER($1::text) ESCAPE '\')
			AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM persons p WHERE p.id = m.parent_id AND %[3]s AND (
				(p.kind = 'person' AND %[5]s)
				OR (p.kind = 'wife' AND EXISTS (SELECT 1 FROM persons g WHERE g.id = p.parent_id AND %[4]s AND g.kind = 'person' AND %[6]s)))))
			ORDER BY m.name, m.id LIMIT %[7]d) m
		UNION ALL
		SELECT c.rid, a.id, a.parent_id, a.name, a.alt_name, a.kind, c.depth + 1
		FROM chain c JOIN persons a ON a.id = c.parent_id
		WHERE %[2]s AND c.depth < 200
	), info AS (
		SELECT rid,
			COUNT(*) FILTER (WHERE kind = 'person') AS npersons,
			COALESCE(BOOL_OR(parent_id IS NULL), false) AS complete,
			(ARRAY_AGG(id ORDER BY depth) FILTER (WHERE depth >= 1 AND kind = 'person'))[1] AS father_id,
			COALESCE(JSON_AGG(JSON_BUILD_OBJECT('id', id, 'name', name, 'alt_name', alt_name) ORDER BY depth DESC)
				FILTER (WHERE depth >= 1 AND kind = 'person' AND parent_id IS NOT NULL), '[]'::json) AS path,
			COALESCE(BOOL_OR(depth >= 1 AND id = $3::int), false) AS in_zhuz,
			COALESCE(BOOL_OR(depth >= 1 AND id = $4::int), false) AS in_ru
		FROM chain GROUP BY rid
	)
	SELECT m.*, f.id AS father_id, f.name AS father_name, f.alt_name AS father_alt,
		CASE WHEN i.complete AND m.kind = 'person' THEN i.npersons::int END AS generation, i.path AS path
	FROM info i
	JOIN persons m ON m.id = i.rid
	LEFT JOIN persons f ON f.id = i.father_id
	WHERE ($2::text IS NULL OR %[8]s)
		AND ($3::int IS NULL OR i.in_zhuz)
		AND ($4::int IS NULL OR i.in_ru)
	ORDER BY generation NULLS LAST, m.name, m.id
	LIMIT $5`, vm, va, vp, vg, fm("p"), fm("g"), maxSearchCandidates, fm("f"))
	args := []any{likeContains(p.Q), father, p.ZhuzID, p.RuID, limit}
	if uses {
		args = append(args, v.UserID)
	}
	// Bounded work: a statement timeout guards against pathological queries.
	tx, err := r.db.Beginx()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("SET LOCAL statement_timeout = '3s'"); err != nil {
		return nil, err
	}
	var rows []searchRow
	if err := tx.Select(&rows, q, args...); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	out := make([]models.SearchResult, len(rows))
	persons := make([]models.Person, len(rows))
	for i, row := range rows {
		path := []models.PersonRef{}
		if err := json.Unmarshal(row.PathJSON, &path); err != nil {
			return nil, err
		}
		out[i] = models.SearchResult{Person: row.Person, Generation: row.Generation, Path: path}
		if row.FatherID != nil && row.FatherName != nil {
			out[i].Father = &models.PersonRef{ID: *row.FatherID, Name: *row.FatherName, AltName: row.FatherAlt}
		}
		persons[i] = row.Person
	}
	r.setCounts(persons, v)
	for i := range out {
		out[i].ChildrenCount = persons[i].ChildrenCount
		out[i].HasChildren = persons[i].HasChildren
	}
	return out, nil
}

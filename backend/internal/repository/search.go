package repository

import (
	"encoding/json"
	"fmt"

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
	var father any
	if p.Father != "" {
		father = "%" + p.Father + "%"
	}
	q := fmt.Sprintf(`WITH RECURSIVE chain AS (
		SELECT m.id AS rid, m.id AS id, m.parent_id, m.name, m.alt_name, m.kind, 0 AS depth
		FROM persons m
		WHERE %s AND ($1 = '%%%%' OR LOWER(m.name) LIKE LOWER($1) OR LOWER(COALESCE(m.alt_name, '')) LIKE LOWER($1))
		UNION ALL
		SELECT c.rid, a.id, a.parent_id, a.name, a.alt_name, a.kind, c.depth + 1
		FROM chain c JOIN persons a ON a.id = c.parent_id
		WHERE %s AND c.depth < 200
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
		CASE WHEN i.complete THEN i.npersons::int END AS generation, i.path AS path
	FROM info i
	JOIN persons m ON m.id = i.rid
	LEFT JOIN persons f ON f.id = i.father_id
	WHERE ($2::text IS NULL OR LOWER(f.name) LIKE LOWER($2::text) OR LOWER(COALESCE(f.alt_name, '')) LIKE LOWER($2::text))
		AND ($3::int IS NULL OR i.in_zhuz)
		AND ($4::int IS NULL OR i.in_ru)
	ORDER BY generation NULLS LAST, m.name, m.id
	LIMIT $5`, vm, va)
	args := []any{"%" + p.Q + "%", father, p.ZhuzID, p.RuID, limit}
	if uses {
		args = append(args, v.UserID)
	}
	var rows []searchRow
	if err := r.db.Select(&rows, q, args...); err != nil {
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

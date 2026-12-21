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

// fatherMatchSQL matches the father term ($2) against a person alias's names.
func fatherMatchSQL(a string) string {
	return fmt.Sprintf(`(LOWER(%[1]s.name) LIKE LOWER($2::text) ESCAPE '\' OR LOWER(COALESCE(%[1]s.alt_name, '')) LIKE LOWER($2::text) ESCAPE '\')`, a)
}

// searchCandidatesSQL selects the name/father matches in a stable order; n is
// the placeholder index of the viewer's user id. $3/$4 are the optional zhuz/ru
// filter ids: a candidate must then be a strict descendant of that id through
// rows visible to the viewer (the filter record itself must be visible too),
// so the cap below only ever counts people who pass the filters. The name shortcut compares $1
// with likeContains("") = '%%' (a father-only search) so the name LIKE is
// skipped; this text goes through one Sprintf, hence the doubled-doubled
// percent signs.
func searchCandidatesSQL(v Viewer, n, limit int) string {
	vm, _ := v.VisibleCond("m", n)
	vp, _ := v.VisibleCond("p", n)
	vg, _ := v.VisibleCond("g", n)
	vz, _ := v.VisibleCond("z", n)
	vc, _ := v.VisibleCond("c", n)
	under := func(ph string) string {
		return fmt.Sprintf(`($%[1]s::int IS NULL OR m.id IN (WITH RECURSIVE dsc AS (
			SELECT z.id, 0 AS d FROM persons z WHERE z.id = $%[1]s::int AND %[2]s
			UNION ALL
			SELECT c.id, dsc.d + 1 FROM dsc JOIN persons c ON c.parent_id = dsc.id WHERE %[3]s AND dsc.d < 200
		) SELECT id FROM dsc WHERE d >= 1))`, ph, vz, vc)
	}
	return fmt.Sprintf(`SELECT m.* FROM persons m
		WHERE %[1]s
		AND ($1::text = '%%%%' OR LOWER(m.name) LIKE LOWER($1::text) ESCAPE '\' OR LOWER(COALESCE(m.alt_name, '')) LIKE LOWER($1::text) ESCAPE '\')
		AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM persons p WHERE p.id = m.parent_id AND %[2]s AND (
			(p.kind = 'person' AND %[4]s)
			OR (p.kind = 'wife' AND EXISTS (SELECT 1 FROM persons g WHERE g.id = p.parent_id AND %[3]s AND g.kind = 'person' AND %[5]s)))))
		AND %[7]s AND %[8]s
		ORDER BY m.name, m.id LIMIT %[6]d`, vm, vp, vg, fatherMatchSQL("p"), fatherMatchSQL("g"), limit, under("3"), under("4"))
}

// ancestryCTE opens a query with the ancestry of every row of seed (a SELECT
// over persons) as info: rid, npersons, complete, father_id, path. It walks
// upward only through records a that match visible, so nothing above a hidden
// ancestor shows and complete is false then.
func ancestryCTE(seed, visible string) string {
	return fmt.Sprintf(`WITH RECURSIVE chain AS (
		SELECT m.id AS rid, m.id AS id, m.parent_id, m.name, m.alt_name, m.kind, 0 AS depth
		FROM (%[2]s) m
		UNION ALL
		SELECT c.rid, a.id, a.parent_id, a.name, a.alt_name, a.kind, c.depth + 1
		FROM chain c JOIN persons a ON a.id = c.parent_id
		WHERE %[1]s AND c.depth < 200
	), info AS (
		SELECT rid,
			COUNT(*) FILTER (WHERE kind = 'person') AS npersons,
			COALESCE(BOOL_OR(parent_id IS NULL), false) AS complete,
			(ARRAY_AGG(id ORDER BY depth) FILTER (WHERE depth >= 1 AND kind = 'person'))[1] AS father_id,
			COALESCE(JSON_AGG(JSON_BUILD_OBJECT('id', id, 'name', name, 'alt_name', alt_name) ORDER BY depth DESC)
				FILTER (WHERE depth >= 1 AND kind = 'person' AND parent_id IS NOT NULL), '[]'::json) AS path
		FROM chain GROUP BY rid
	)`, visible, seed)
}

// SearchV2 finds persons visible to v. All ancestor information (father,
// generation, path) comes from one recursive query that walks upward only
// through records visible to v, so a hidden ancestor's name never appears and
// generation is nil when the chain to the root is broken.
//
// The zhuz/ru filters are applied inside the candidate query (before the cap),
// so the outer in_zhuz/in_ru checks became redundant and were dropped: a
// candidate already descends from the filter id through visible rows, which is
// exactly the chain the outer recursion would walk.
//
// The second result reports whether more than maxSearchCandidates records
// matched the name/father terms AND the filters, i.e. some were dropped.
func (r *PersonRepository) SearchV2(p SearchParams, v Viewer) ([]models.SearchResult, bool, error) {
	limit := p.Limit
	if limit <= 0 {
		limit = 20
	}
	_, uses := v.VisibleCond("m", 6)
	va, _ := v.VisibleCond("a", 6)
	var father any
	if p.Father != "" {
		father = likeContains(p.Father)
	}
	cand := func(n, limit int) string { return searchCandidatesSQL(v, n, limit) }
	q := ancestryCTE(cand(6, maxSearchCandidates), va) + fmt.Sprintf(`
	SELECT m.*, f.id AS father_id, f.name AS father_name, f.alt_name AS father_alt,
		CASE WHEN i.complete AND m.kind = 'person' THEN i.npersons::int END AS generation, i.path AS path
	FROM info i
	JOIN persons m ON m.id = i.rid
	LEFT JOIN persons f ON f.id = i.father_id
	WHERE ($2::text IS NULL OR %s)
	ORDER BY generation NULLS LAST, m.name, m.id
	LIMIT $5`, fatherMatchSQL("f"))
	args := []any{likeContains(p.Q), father, p.ZhuzID, p.RuID, limit}
	if uses {
		args = append(args, v.UserID)
	}
	// Bounded work: a statement timeout guards against pathological queries.
	tx, err := r.db.Beginx()
	if err != nil {
		return nil, false, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("SET LOCAL statement_timeout = '3s'"); err != nil {
		return nil, false, err
	}
	var rows []searchRow
	if err := tx.Select(&rows, q, args...); err != nil {
		return nil, false, err
	}
	// One extra candidate row tells whether the cap cut matches off.
	capArgs := []any{likeContains(p.Q), father, p.ZhuzID, p.RuID}
	if uses {
		capArgs = append(capArgs, v.UserID)
	}
	var found int
	if err := tx.Get(&found, "SELECT COUNT(*) FROM ("+cand(5, maxSearchCandidates+1)+") x", capArgs...); err != nil {
		return nil, false, err
	}
	if err := tx.Commit(); err != nil {
		return nil, false, err
	}
	out := make([]models.SearchResult, len(rows))
	persons := make([]models.Person, len(rows))
	for i, row := range rows {
		path := []models.PersonRef{}
		if err := json.Unmarshal(row.PathJSON, &path); err != nil {
			return nil, false, err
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
	return out, found > maxSearchCandidates, nil
}

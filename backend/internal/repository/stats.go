package repository

import "family-tree/internal/models"

// PublicStats counts what everyone sees, whoever asks. Generations and
// descendants follow visible chains from the visible roots; a wife is counted
// as a person but is neither a generation nor a descendant, as elsewhere.
func (r *PersonRepository) PublicStats() (models.PublicStats, error) {
	s := models.PublicStats{Branches: []models.Branch{}}
	pub := PublicViewer()
	vp, _ := pub.VisibleCond("p", 1)
	// The front page asks for this: bounded, like the search.
	tx, err := r.db.Beginx()
	if err != nil {
		return s, err
	}
	defer tx.Rollback()
	if _, err := tx.Exec("SET LOCAL statement_timeout = '3s'"); err != nil {
		return s, err
	}
	if err := tx.Get(&s.People, "SELECT COUNT(*) FROM persons p WHERE "+vp); err != nil {
		return s, err
	}
	var rows []struct {
		ID          *int    `db:"id"`
		Name        *string `db:"name"`
		AltName     *string `db:"alt_name"`
		Generations int     `db:"generations"`
		Descendants int     `db:"descendants"`
	}
	if err := tx.Select(&rows, `WITH RECURSIVE root AS (
			SELECT MIN(p.id) AS id FROM persons p WHERE p.parent_id IS NULL AND `+vp+`
		), t AS (
			SELECT p.id, p.kind, (p.kind = 'person')::int AS gen, NULL::int AS branch
			FROM persons p WHERE p.parent_id IS NULL AND `+vp+`
			UNION ALL
			SELECT p.id, p.kind, t.gen + (p.kind = 'person')::int,
				COALESCE(t.branch, CASE WHEN p.kind = 'person' AND p.parent_id = (SELECT id FROM root) THEN p.id END)
			FROM t JOIN persons p ON p.parent_id = t.id WHERE `+vp+`
		), g AS (
			SELECT branch, MAX(gen) AS generations,
				COUNT(*) FILTER (WHERE kind = 'person' AND id IS DISTINCT FROM branch) AS descendants
			FROM t GROUP BY branch
		)
		SELECT b.id, b.name, b.alt_name, g.generations, g.descendants
		FROM g LEFT JOIN persons b ON b.id = g.branch
		ORDER BY b.sort_order NULLS LAST, b.name`); err != nil {
		return s, err
	}
	for _, row := range rows {
		if row.Generations > s.Generations {
			s.Generations = row.Generations
		}
		if row.ID != nil {
			s.Branches = append(s.Branches, models.Branch{
				PersonRef:   models.PersonRef{ID: *row.ID, Name: *row.Name, AltName: row.AltName},
				Descendants: row.Descendants,
			})
		}
	}
	return s, nil
}

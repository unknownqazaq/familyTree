package repository

import (
	"reflect"
	"testing"

	"family-tree/internal/models"
)

func TestPublicStats(t *testing.T) {
	f := newModFx(t)
	s, err := f.r.PublicStats()
	if err != nil || !reflect.DeepEqual(s, models.PublicStats{Branches: []models.Branch{}}) {
		t.Fatalf("empty: %+v %v", s, err)
	}

	root := f.live("Алаш", 0)
	kishi := f.live("Кіші жүз", root)
	orta := f.live("Орта жүз", root)
	f.add("Жеке жүз", root, "person", "private", "published")
	f.add("Алаштың әйелі", root, "wife", "public", "published")
	father := f.live("Керей", orta)
	mother := f.add("Күн", father, "wife", "public", "published")
	f.live("Сақаба", mother)
	hidden := f.add("Hidden", father, "person", "public", "pending")
	f.live("Under hidden", hidden) // public, but not reachable in the tree
	f.live("Another root", 0)
	mustExec(t, f.db, "UPDATE persons SET sort_order = 1 WHERE id = $1", orta)

	s, err = f.r.PublicStats()
	if err != nil {
		t.Fatal(err)
	}
	if s.People != 9 || s.Generations != 4 {
		t.Fatalf("people %d generations %d", s.People, s.Generations)
	}
	want := []models.Branch{
		{PersonRef: models.PersonRef{ID: orta, Name: "Орта жүз"}, Descendants: 2},
		{PersonRef: models.PersonRef{ID: kishi, Name: "Кіші жүз"}, Descendants: 0},
	}
	if !reflect.DeepEqual(s.Branches, want) {
		t.Fatalf("branches = %+v", s.Branches)
	}
}

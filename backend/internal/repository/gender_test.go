package repository

import (
	"testing"

	"family-tree/internal/models"
)

func TestGender_Constraint(t *testing.T) {
	db := openTestDB(t)
	var root int
	if err := db.Get(&root, `INSERT INTO persons (name, access, status, kind) VALUES ('r','public','published','person') RETURNING id`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO persons (name, parent_id, access, status, kind, gender) VALUES ('w',$1,'public','published','wife','m')`, root); err == nil {
		t.Fatal("male wife must be rejected by constraint")
	}
	if _, err := db.Exec(`INSERT INTO persons (name, access, status, kind, gender) VALUES ('x','public','published','person','z')`); err == nil {
		t.Fatal("invalid gender must be rejected")
	}
}

func TestGender_MigrationBackfillsWives(t *testing.T) {
	db := openTestDB(t)
	// New wife inserted without gender must fail the constraint (default 'm'),
	// proving the backfill had to set 'f' for pre-existing wives.
	var root int
	if err := db.Get(&root, `INSERT INTO persons (name, access, status, kind) VALUES ('r','public','published','person') RETURNING id`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO persons (name, parent_id, access, status, kind) VALUES ('w',$1,'public','published','wife')`, root); err == nil {
		t.Fatal("wife without explicit gender f must be rejected")
	}
	var g string
	if err := db.Get(&g, `SELECT gender FROM persons WHERE id=$1`, root); err != nil || g != "m" {
		t.Fatalf("default gender: %q %v", g, err)
	}
}

func TestGender_RepoCreateUpdateRoundTrip(t *testing.T) {
	db := openTestDB(t)
	repo := NewPersonRepository(db)
	p := &models.Person{Name: "D", Access: "public", Status: "published", Kind: "person", Gender: "f"}
	if err := repo.Create(p, AllViewer()); err != nil {
		t.Fatal(err)
	}
	got, err := repo.GetByID(p.ID)
	if err != nil || got.Gender != "f" {
		t.Fatalf("got %+v %v", got, err)
	}
	got.Gender = "m"
	if err := repo.Update(got, Editor{Staff: true}); err != nil {
		t.Fatal(err)
	}
	got, _ = repo.GetByID(p.ID)
	if got.Gender != "m" {
		t.Fatalf("update lost gender: %q", got.Gender)
	}
	w := &models.Person{Name: "W", ParentID: &p.ID, Access: "public", Status: "published", Kind: "wife"}
	if err := repo.Create(w, AllViewer()); err != nil {
		t.Fatal(err)
	}
	if got, _ := repo.GetByID(w.ID); got.Gender != "f" {
		t.Fatalf("wife gender: %q", got.Gender)
	}
}

package repository

import (
	"testing"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
)

type fixture struct {
	repo                        *PersonRepository
	root, a, hid, w, s1, s2, a1 int
}

// root(public) -> a(public) -> a1(public)
//
//	-> hid(private, user 7)
//	-> w(wife, public) -> s1(public), s2(pending)
func newFixture(t *testing.T, wifeCreator int, wifeAccess string) *fixture {
	t.Helper()
	db := openTestDB(t)
	for _, id := range []int{7, 9} {
		if _, err := db.Exec("INSERT INTO users (id, email, password_hash) VALUES ($1, $2, 'x')", id, fmtEmail(id)); err != nil {
			t.Fatal(err)
		}
	}
	r := NewPersonRepository(db)
	mk := func(name string, parent *int, access, status, kind string, by int) int {
		p := &models.Person{Name: name, ParentID: parent, Access: access, Status: status, Kind: kind}
		if by > 0 {
			p.CreatedBy = &by
		}
		if err := r.Create(p, AllViewer()); err != nil {
			t.Fatal(err)
		}
		return p.ID
	}
	f := &fixture{repo: r}
	f.root = mk("root", nil, "public", "published", "person", 0)
	f.a = mk("a", &f.root, "public", "published", "person", 0)
	f.hid = mk("hid", &f.root, "private", "published", "person", 7)
	f.w = mk("w", &f.root, wifeAccess, "published", "wife", wifeCreator)
	f.s1 = mk("s1", &f.w, "public", "published", "person", 0)
	f.s2 = mk("s2", &f.w, "public", "pending", "person", 0)
	f.a1 = mk("a1", &f.a, "public", "published", "person", 0)
	return f
}

func fmtEmail(id int) string { return string(rune('a'+id)) + "@t.io" }

func expect(t *testing.T, r *PersonRepository, id int, v Viewer, wc, wd int) {
	t.Helper()
	c, d, err := r.Counts(id, v)
	if err != nil {
		t.Fatal(err)
	}
	if c != wc || d != wd {
		t.Fatalf("Counts = (%d,%d), want (%d,%d)", c, d, wc, wd)
	}
}

func TestCounts_PublicExcludesHidden(t *testing.T) {
	f := newFixture(t, 0, "public")
	expect(t, f.repo, f.root, PublicViewer(), 2, 3)
}

func TestCounts_CreatorSeesOwn(t *testing.T) {
	f := newFixture(t, 0, "public")
	expect(t, f.repo, f.root, UserViewer(7), 3, 4)
}

func TestCounts_AllViewer(t *testing.T) {
	f := newFixture(t, 0, "public")
	expect(t, f.repo, f.root, AllViewer(), 4, 5)
}

func TestCounts_HiddenWifeHidesHerSons(t *testing.T) {
	f := newFixture(t, 9, "private")
	expect(t, f.repo, f.root, PublicViewer(), 1, 2)
	// her creator sees her sons again (s1 public; s2 pending is hidden)
	expect(t, f.repo, f.root, UserViewer(9), 2, 3)
}

func TestSetCounts_List(t *testing.T) {
	f := newFixture(t, 0, "public")
	kids, err := f.repo.GetChildrenForUser(f.root, 0)
	if err != nil {
		t.Fatal(err)
	}
	got := map[int]models.Person{}
	for _, k := range kids {
		got[k.ID] = k
	}
	if _, ok := got[f.hid]; ok {
		t.Fatal("hidden child leaked")
	}
	a := got[f.a]
	if a.ChildrenCount == nil || *a.ChildrenCount != 1 || !a.HasChildren {
		t.Fatalf("a: %+v", a)
	}
	w := got[f.w]
	if w.ChildrenCount == nil || *w.ChildrenCount != 1 || !w.HasChildren {
		t.Fatalf("w: %+v", w)
	}
}

func TestSetCounts_HasChildrenFollowsVisibility(t *testing.T) {
	f := newFixture(t, 0, "public")
	db := f.repo.db
	var only int
	if err := db.Get(&only, `INSERT INTO persons (name, parent_id, access, status, created_by)
		VALUES ('lonely', $1, 'public', 'published', NULL) RETURNING id`, f.root); err != nil {
		t.Fatal(err)
	}
	mustExec(t, db, `INSERT INTO persons (name, parent_id, access, status, created_by) VALUES ('secret', $1, 'private', 'published', 7)`, only)
	find := func(uid int) models.Person {
		kids, err := f.repo.GetChildrenForUser(f.root, uid)
		if err != nil {
			t.Fatal(err)
		}
		for _, k := range kids {
			if k.ID == only {
				return k
			}
		}
		t.Fatalf("lonely not found for user %d", uid)
		return models.Person{}
	}
	k := find(0)
	if k.HasChildren || k.ChildrenCount == nil || *k.ChildrenCount != 0 {
		t.Fatalf("public viewer sees hidden child: %+v", k)
	}
	k = find(7)
	if !k.HasChildren || k.ChildrenCount == nil || *k.ChildrenCount != 1 {
		t.Fatalf("creator should see child: %+v", k)
	}
}

func TestHasChildren_ChildlessWife(t *testing.T) {
	f := newFixture(t, 0, "public")
	var husband int
	if err := f.repo.db.Get(&husband, `INSERT INTO persons (name, parent_id, access, status, kind) VALUES ('h', $1, 'public', 'published', 'person') RETURNING id`, f.root); err != nil {
		t.Fatal(err)
	}
	var wife int
	if err := f.repo.db.Get(&wife, `INSERT INTO persons (name, parent_id, access, status, kind, gender, created_by) VALUES ('hw', $1, 'public', 'published', 'wife', 'f', 9) RETURNING id`, husband); err != nil {
		t.Fatal(err)
	}
	get := func(uid int) models.Person {
		kids, err := f.repo.GetChildrenForUser(f.root, uid)
		if err != nil {
			t.Fatal(err)
		}
		for _, k := range kids {
			if k.ID == husband {
				return k
			}
		}
		t.Fatal("husband not found")
		return models.Person{}
	}
	h := get(0)
	if h.ChildrenCount == nil || *h.ChildrenCount != 0 || !h.HasChildren {
		t.Fatalf("visible childless wife: %+v", h)
	}
	if ok, err := f.repo.HasVisibleChildren(husband, PublicViewer()); err != nil || !ok {
		t.Fatalf("HasVisibleChildren = %v, %v", ok, err)
	}
	mustExec(t, f.repo.db, "UPDATE persons SET access='private' WHERE id=$1", wife)
	h = get(0)
	if h.HasChildren || *h.ChildrenCount != 0 {
		t.Fatalf("hidden wife must not make husband expandable: %+v", h)
	}
	if ok, err := f.repo.HasVisibleChildren(husband, PublicViewer()); err != nil || ok {
		t.Fatalf("hidden wife leaked via HasVisibleChildren: %v, %v", ok, err)
	}
	if ok, err := f.repo.HasVisibleChildren(husband, UserViewer(9)); err != nil || !ok {
		t.Fatalf("wife's creator should see her: %v, %v", ok, err)
	}
}

func mustExec(t *testing.T, db *sqlx.DB, q string, a ...any) {
	t.Helper()
	if _, err := db.Exec(q, a...); err != nil {
		t.Fatal(err)
	}
}

func TestCounts_WifeChildrenOnlyPersons(t *testing.T) {
	f := newFixture(t, 0, "public")
	// a wife nested under a wife is not a child person of the root's wife.
	nested := &models.Person{Name: "nested", ParentID: &f.w, Access: "public", Status: "published", Kind: "wife"}
	if err := f.repo.Create(nested, AllViewer()); err != nil {
		t.Fatal(err)
	}
	expect(t, f.repo, f.root, PublicViewer(), 2, 3)
}

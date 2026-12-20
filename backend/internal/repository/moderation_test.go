package repository

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"family-tree/internal/models"

	"github.com/jmoiron/sqlx"
)

type modFx struct {
	t  *testing.T
	db *sqlx.DB
	r  *PersonRepository
}

func newModFx(t *testing.T) *modFx {
	t.Helper()
	db := openTestDB(t)
	mustExec(t, db, `INSERT INTO users (id, email, password_hash, first_name, last_name) VALUES (7, 'a@t.io', 'x', 'Асан', 'Сәрсен'), (8, 'b@t.io', 'x', NULL, NULL)`)
	return &modFx{t, db, NewPersonRepository(db)}
}

func (f *modFx) add(name string, parent int, kind, access, status string) int {
	f.t.Helper()
	uid := 7
	p := &models.Person{Name: name, Kind: kind, Access: access, Status: status, CreatedBy: &uid}
	if parent != 0 {
		p.ParentID = &parent
	}
	if err := f.r.Create(p, AllViewer()); err != nil {
		f.t.Fatal(err)
	}
	return p.ID
}

func (f *modFx) live(name string, parent int) int {
	return f.add(name, parent, "person", "public", "published")
}

func (f *modFx) get(id int) *models.Person {
	f.t.Helper()
	p, err := f.r.GetByID(id)
	if err != nil {
		f.t.Fatal(err)
	}
	return p
}

func (f *modFx) edit(id int, by Editor, change func(*models.Person)) {
	f.t.Helper()
	p := f.get(id)
	change(p)
	if err := f.r.Update(p, by); err != nil {
		f.t.Fatal(err)
	}
}

func (f *modFx) edits() []models.EditItem {
	f.t.Helper()
	e, err := f.r.GetEdits(100)
	if err != nil {
		f.t.Fatal(err)
	}
	return e
}

func (f *modFx) counts(pending, edits int) {
	f.t.Helper()
	c, err := f.r.ModerationCounts()
	if err != nil || c.Pending != pending || c.Edits != edits {
		f.t.Fatalf("counts = %+v (%v), want %d/%d", c, err, pending, edits)
	}
}

var author, staffer = Editor{UserID: 7}, Editor{UserID: 8, Staff: true}

func rename(to string) func(*models.Person) { return func(p *models.Person) { p.Name = to } }

func TestEdit_KeepsTheFirstVersion(t *testing.T) {
	f := newModFx(t)
	root, other := f.live("Root", 0), f.live("Other", 0)
	id := f.live("Old", root)
	f.edit(id, author, rename("New"))
	f.edit(id, Editor{UserID: 8}, func(p *models.Person) { p.Name = "Newer"; p.ParentID = &other })

	e := f.edits()
	if len(e) != 1 {
		t.Fatalf("edits = %d", len(e))
	}
	x := e[0]
	if x.Name != "Newer" || x.Before.Name != "Old" || !reflect.DeepEqual(x.Changed, []string{"name", "parent_id"}) {
		t.Fatalf("got %+v", x)
	}
	if x.BeforeParent == nil || x.BeforeParent.Name != "Root" || x.Parent == nil || x.Parent.Name != "Other" || *x.Before.ParentName != "Root" {
		t.Fatalf("parents: %+v / %+v", x.BeforeParent, x.Parent)
	}
	if x.Editor == nil || x.Editor.ID != 8 || x.Editor.Name != "" {
		t.Fatalf("editor = %+v", x.Editor)
	}
	f.counts(0, 1)
}

func TestEdit_UndoneNeedsNoReview(t *testing.T) {
	f := newModFx(t)
	id := f.live("Old", 0)
	f.edit(id, author, rename("New"))
	empty := ""
	f.edit(id, author, func(p *models.Person) { p.Name = "Old"; p.History = &empty })
	f.counts(0, 0)
}

func TestEdit_NotTracked(t *testing.T) {
	f := newModFx(t)
	f.edit(f.live("A", 0), staffer, rename("A2"))
	f.edit(f.add("B", 0, "person", "private", "published"), author, rename("B2"))
	f.edit(f.add("C", 0, "person", "public", "pending"), author, rename("C2"))
	f.edit(f.live("D", 0), author, func(p *models.Person) {}) // nothing changed
	f.counts(1, 0)
}

func TestEdit_GoingPrivateDropsTheReview(t *testing.T) {
	f := newModFx(t)
	id := f.live("Old", 0)
	f.edit(id, author, rename("New"))
	f.edit(id, author, func(p *models.Person) { p.Access = "private" })
	f.counts(0, 0)
}

func TestEdit_AcceptAndRevert(t *testing.T) {
	f := newModFx(t)
	id := f.live("Old", 0)
	seen := f.get(id).UpdatedAt
	f.edit(id, author, rename("New"))

	// The moderator saw the record before the edit: nothing may happen.
	if err := f.r.AcceptEdit(id, seen); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("stale accept: %v", err)
	}
	old := f.get(id)
	old.Name = "Old"
	if err := f.r.RevertEdit(old, seen, nil); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("stale revert: %v", err)
	}
	if f.get(id).Name != "New" {
		t.Fatal("a stale decision changed the record")
	}
	f.counts(0, 1)

	why := "дубль"
	if err := f.r.RevertEdit(old, f.get(id).UpdatedAt, &why); err != nil {
		t.Fatal(err)
	}
	if f.get(id).Name != "Old" {
		t.Fatal("not reverted")
	}
	f.counts(0, 0)
	n, err := f.r.GetModerationNote(id)
	if err != nil || n == nil || n.Action != "reverted" || *n.Note != why {
		t.Fatalf("note = %+v %v", n, err)
	}
	// The author's next save answers the note.
	f.edit(id, author, rename("New 2"))
	if n, _ := f.r.GetModerationNote(id); n != nil {
		t.Fatal("note must go after the author's save")
	}
	if err := f.r.AcceptEdit(id, f.get(id).UpdatedAt); err != nil {
		t.Fatal(err)
	}
	f.counts(0, 0)
	if err := f.r.AcceptEdit(id, f.get(id).UpdatedAt); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("second accept: %v", err)
	}
}

func TestDecision_Version(t *testing.T) {
	f := newModFx(t)
	id := f.add("P", 0, "person", "public", "pending")
	seen := f.get(id).UpdatedAt
	f.edit(id, author, rename("P2"))
	for name, err := range map[string]error{"publish": f.r.Publish(id, seen), "reject": f.r.Reject(id, seen, nil)} {
		if !errors.Is(err, ErrPersonChanged) {
			t.Fatalf("stale %s: %v", name, err)
		}
	}
	if p := f.get(id); p.Status != "pending" {
		t.Fatalf("status = %s", p.Status)
	}
	now := f.get(id).UpdatedAt
	if err := f.r.Reject(id, now, nil); err != nil {
		t.Fatal(err)
	}
	if n, _ := f.r.GetModerationNote(id); n == nil || n.Action != "rejected" || n.Note != nil {
		t.Fatalf("note = %+v", n)
	}
	// Already decided: the second moderator gets a conflict, not a silent win.
	now = f.get(id).UpdatedAt
	if err := f.r.Publish(id, now); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("publish after reject: %v", err)
	}
	f.edit(id, author, func(p *models.Person) { p.Status = "pending" })
	if err := f.r.Publish(id, f.get(id).UpdatedAt); err != nil || f.get(id).Status != "published" {
		t.Fatalf("publish: %v", err)
	}
	if n, _ := f.r.GetModerationNote(id); n != nil {
		t.Fatal("publishing must clear the note")
	}
}

func TestPending_Place(t *testing.T) {
	f := newModFx(t)
	root := f.live("Алаш", 0)
	zhuz := f.live("Орта жүз", root)
	father := f.live("Сеңге", zhuz)
	mother := f.add("Күн", father, "wife", "public", "pending")
	twin := f.live("Сақаба", father)
	f.add("Сақаба", father, "person", "public", "rejected")
	id := f.add("сақаба ", mother, "person", "public", "pending")
	lone := f.add("Lone", 0, "person", "public", "pending")

	items, err := f.r.GetPending(100)
	if err != nil || len(items) != 3 {
		t.Fatalf("items = %d %v", len(items), err)
	}
	if items[0].ID != mother || items[1].ID != id || items[2].ID != lone {
		t.Fatalf("order: %d %d %d", items[0].ID, items[1].ID, items[2].ID)
	}
	x := items[1]
	if x.Father == nil || x.Father.ID != father || x.Generation == nil || *x.Generation != 4 {
		t.Fatalf("father %+v gen %v", x.Father, x.Generation)
	}
	if !eq(names(x.Path), []string{"Орта жүз", "Сеңге"}) {
		t.Fatalf("path = %v", names(x.Path))
	}
	if x.HiddenAncestor == nil || x.HiddenAncestor.ID != mother || x.HiddenAncestor.Kind != "wife" || x.HiddenAncestor.Status != "pending" {
		t.Fatalf("hidden = %+v", x.HiddenAncestor)
	}
	if len(x.Namesakes) != 1 || x.Namesakes[0].ID != twin {
		t.Fatalf("namesakes = %+v", x.Namesakes)
	}
	if x.Mother == nil || x.Mother.ID != mother || items[0].Mother != nil {
		t.Fatalf("mother = %+v / %+v", x.Mother, items[0].Mother)
	}
	if x.Creator == nil || x.Creator.Name != "Асан Сәрсен" {
		t.Fatalf("creator = %+v", x.Creator)
	}
	if c := items[0].ChildrenCount; c == nil || *c != 1 {
		t.Fatalf("children of the mother = %v", c)
	}
	if items[0].Generation != nil || items[0].HiddenAncestor != nil {
		t.Fatalf("wife: %+v", items[0])
	}
	if l := items[2]; l.Father != nil || len(l.Path) != 0 || l.Namesakes == nil || *l.Generation != 1 {
		t.Fatalf("lone: %+v", l)
	}
}

func TestEdit_ParentDeletedLater(t *testing.T) {
	f := newModFx(t)
	father, next := f.live("Father", 0), f.live("Next", 0)
	id := f.live("Son", father)
	f.edit(id, author, func(p *models.Person) { p.ParentID = &next })
	if err := f.r.Delete(father); err != nil {
		t.Fatal(err)
	}
	e := f.edits()
	if len(e) != 1 || e[0].BeforeParent != nil || *e[0].Before.ParentName != "Father" {
		t.Fatalf("edits = %+v", e)
	}
	// The editor's account goes, the review stays; the person goes with it.
	mustExec(t, f.db, "UPDATE person_edit_reviews SET edited_by = 8")
	mustExec(t, f.db, "DELETE FROM users WHERE id = 8")
	if e := f.edits(); len(e) != 1 || e[0].Editor != nil {
		t.Fatalf("after account deletion: %+v", e)
	}
	if err := f.r.Delete(id); err != nil {
		t.Fatal(err)
	}
	f.counts(0, 0)
}

func TestVersion_SurvivesJSON(t *testing.T) {
	f := newModFx(t)
	id := f.add("P", 0, "person", "public", "pending")
	raw, _ := f.get(id).UpdatedAt.MarshalJSON()
	var v time.Time
	if err := v.UnmarshalJSON(raw); err != nil {
		t.Fatal(err)
	}
	if err := f.r.Publish(id, v); err != nil {
		t.Fatal(err)
	}
}

func TestUpdate_StaleReadCannotPublish(t *testing.T) {
	f := newModFx(t)
	id := f.live("Old", 0)
	stale := f.get(id) // read while public and published
	f.edit(id, author, func(p *models.Person) { p.Access = "private" })
	f.edit(id, author, func(p *models.Person) { p.Access, p.Status = "public", "pending" })
	stale.Name = "Unreviewed"
	if err := f.r.Update(stale, author); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("stale update: %v", err)
	}
	if p := f.get(id); p.Status != "pending" || p.Name != "Old" {
		t.Fatalf("got %s %s", p.Status, p.Name)
	}
}

func TestPrivateRecordIsNotInTheQueue(t *testing.T) {
	f := newModFx(t)
	id := f.add("P", 0, "person", "private", "pending") // left by an older version
	f.counts(0, 0)
	if items, _ := f.r.GetPending(10); len(items) != 0 {
		t.Fatalf("items = %+v", items)
	}
	if err := f.r.Publish(id, f.get(id).UpdatedAt); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("publish: %v", err)
	}
	if p := f.get(id); p.Access != "private" || p.Status != "pending" {
		t.Fatalf("got %s %s", p.Access, p.Status)
	}
}

func TestEdit_StaffChangesAreNotUnderReview(t *testing.T) {
	f := newModFx(t)
	father, next := f.live("Father", 0), f.live("Next", 0)
	id := f.live("Old", father)
	history := "added by staff"
	f.edit(id, author, rename("New"))
	f.edit(id, staffer, func(p *models.Person) { p.History = &history; p.ParentID = &next })
	e := f.edits()
	if len(e) != 1 || !reflect.DeepEqual(e[0].Changed, []string{"name"}) || e[0].Editor.ID != 7 {
		t.Fatalf("edits = %+v", e)
	}
	if b := e[0].Before; b.Name != "Old" || *b.History != history || *b.ParentID != next || *b.ParentName != "Next" {
		t.Fatalf("before = %+v", b)
	}
	// Staff settles the last open field themselves.
	f.edit(id, staffer, rename("Right"))
	f.counts(0, 0)
}

func TestEdits_OnlyLiveRecords(t *testing.T) {
	f := newModFx(t)
	id := f.live("Old", 0)
	f.edit(id, author, rename("New"))
	mustExec(t, f.db, "UPDATE persons SET access = 'private' WHERE id = $1", id) // an older image
	f.counts(0, 0)
	if e := f.edits(); len(e) != 0 {
		t.Fatalf("edits = %+v", e)
	}
}

func TestDelete_MovesTheChildrensVersion(t *testing.T) {
	f := newModFx(t)
	father := f.live("F", 0)
	id := f.add("S", father, "person", "public", "pending")
	seen := f.get(id).UpdatedAt
	if err := f.r.Delete(father); err != nil {
		t.Fatal(err)
	}
	if p := f.get(id); p.ParentID != nil {
		t.Fatalf("parent = %v", *p.ParentID)
	}
	if err := f.r.Publish(id, seen); !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("publish «son of F» after F is gone: %v", err)
	}
}

func TestAncestries(t *testing.T) {
	f := newModFx(t)
	a := f.live("A", 0)
	b := f.live("B", a)
	got, err := f.r.Ancestries([]int{b, 999})
	if err != nil || !reflect.DeepEqual(got, map[int][]int{b: {b, a}}) {
		t.Fatalf("%v %v", got, err)
	}
}

func TestUpdate_NoLoops(t *testing.T) {
	f := newModFx(t)
	a := f.live("A", 0)
	b := f.live("B", a)
	c := f.live("C", b)
	for _, parent := range []int{a, b, c} {
		p := f.get(a)
		p.ParentID = &parent
		if err := f.r.Update(p, staffer); !errors.Is(err, ErrParentCycle) {
			t.Fatalf("A under %d: %v", parent, err)
		}
		p = f.get(a)
		p.ParentID = &parent
		f.r.db.MustExec("INSERT INTO person_edit_reviews (person_id, before) VALUES ($1, '{}') ON CONFLICT DO NOTHING", a)
		if err := f.r.RevertEdit(p, p.UpdatedAt, nil); !errors.Is(err, ErrParentCycle) {
			t.Fatalf("revert A under %d: %v", parent, err)
		}
	}
	if f.get(a).ParentID != nil {
		t.Fatal("a loop was saved")
	}
	f.edit(c, staffer, func(p *models.Person) { p.ParentID = &a })
}

func TestUpdate_TwoMovesAtOnceCannotCloseALoop(t *testing.T) {
	f := newModFx(t)
	for i := 0; i < 20; i++ {
		a, b := f.live("A", 0), f.live("B", 0)
		pa, pb := f.get(a), f.get(b)
		pa.ParentID, pb.ParentID = &b, &a
		errs := make(chan error, 2)
		go func() { errs <- f.r.Update(pa, staffer) }()
		go func() { errs <- f.r.Update(pb, staffer) }()
		e1, e2 := <-errs, <-errs
		if f.get(a).ParentID != nil && f.get(b).ParentID != nil {
			t.Fatalf("loop saved: %v %v", e1, e2)
		}
	}
}

func (f *modFx) wantNoLoop() {
	f.t.Helper()
	var n int
	if err := f.db.Get(&n, `WITH RECURSIVE up AS (
			SELECT id, parent_id FROM persons
			UNION
			SELECT up.id, p.parent_id FROM up JOIN persons p ON p.id = up.parent_id
		) SELECT COUNT(*) FROM up WHERE id = parent_id`); err != nil || n != 0 {
		f.t.Fatalf("%d people are their own ancestors (%v)", n, err)
	}
}

// The former father is in the open review, and below by now: to go back to him
// is a loop all the same.
func TestUpdate_NoWayBackUnderADescendant(t *testing.T) {
	for name, by := range map[string]Editor{"author": author, "staff": staffer} {
		t.Run(name, func(t *testing.T) {
			f := newModFx(t)
			old, other := f.live("Old", 0), f.live("Other", 0)
			a := f.live("A", old)
			f.edit(a, author, func(p *models.Person) { p.ParentID = &other })
			f.edit(old, author, func(p *models.Person) { p.ParentID = &a })
			p := f.get(a)
			p.ParentID = &old
			if err := f.r.Update(p, by); !errors.Is(err, ErrParentCycle) {
				t.Errorf("err = %v", err)
			}
			f.wantNoLoop()
		})
	}
}

// What staff did not touch is still the author's edit, unseen by anyone.
func TestEdit_StaffSaveLeavesTheRestUnderReview(t *testing.T) {
	f := newModFx(t)
	root, other := f.live("Root", 0), f.live("Other", 0)
	id := f.live("A", root)
	text := func(s string) *string { return &s }
	f.edit(id, staffer, func(p *models.Person) {
		p.AltName, p.Reference, p.Designation, p.History = text("alt 1"), text("ref 1"), text("des 1"), text("his 1")
	})
	f.edit(id, author, func(p *models.Person) {
		p.ParentID = &other
		p.AltName, p.Reference, p.Designation, p.History = text("alt 2"), text("ref 2"), text("des 2"), text("his 2")
	})
	f.edit(id, staffer, rename("Right"))
	if p := f.get(id); p.Name != "Right" || *p.ParentID != other || *p.History != "his 2" || *p.Reference != "ref 2" {
		t.Errorf("live: %+v", p)
	}
	e := f.edits()
	if len(e) != 1 {
		t.Fatalf("%d edits under review", len(e))
	}
	b := e[0].Before
	if b.Name != "Right" || *b.ParentID != root || *b.ParentName != "Root" || *b.AltName != "alt 1" || *b.Reference != "ref 1" || *b.Designation != "des 1" || *b.History != "his 1" {
		t.Errorf("before: %+v", b)
	}
}

// There should be no loop, but nobody may hang on one that is there.
func TestParentsFirst_EndsOnALoop(t *testing.T) {
	f := newModFx(t)
	a := f.live("A", 0)
	b := f.live("B", a)
	mustExec(t, f.db, "UPDATE persons SET parent_id = $2 WHERE id = $1", a, b)
	err := f.r.inTx(func(tx *sqlx.Tx) error {
		if _, err := tx.Exec("SET LOCAL statement_timeout = '3s'; SET LOCAL work_mem = '1MB'; SET LOCAL temp_file_limit = '200MB'"); err != nil {
			return err
		}
		ids, err := parentsFirst(tx, []int{b, a})
		if err == nil && len(ids) != 2 {
			t.Errorf("ids %v", ids)
		}
		return err
	})
	if err != nil {
		t.Error(err)
	}
}

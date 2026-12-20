package repository

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"family-tree/internal/models"
)

func (f *modFx) family(id int, v Viewer) *models.Family {
	f.t.Helper()
	fam, err := f.r.GetFamily(id, v)
	if err != nil {
		f.t.Fatalf("GetFamily(%d, %+v): %v", id, v, err)
	}
	return fam
}

func (f *modFx) familyJSON(id int, v Viewer) string {
	f.t.Helper()
	raw, err := json.Marshal(f.family(id, v))
	if err != nil {
		f.t.Fatal(err)
	}
	return string(raw)
}

func (f *modFx) order(id, n int) {
	f.t.Helper()
	mustExec(f.t, f.db, "UPDATE persons SET sort_order = $2 WHERE id = $1", id, n)
}

// states fills the before and after of an item.
func (f *modFx) states(item int, before, after *models.ItemState) {
	f.t.Helper()
	b, _ := json.Marshal(before)
	a, _ := json.Marshal(after)
	mustExec(f.t, f.db, "UPDATE change_items SET before = $2, after = $3 WHERE id = $1", item, string(b), string(a))
}

func ids(members []models.FamilyMember) []int {
	out := []int{}
	for _, m := range members {
		out = append(out, m.ID)
	}
	return out
}

func member(t *testing.T, fam *models.Family, id int) models.FamilyMember {
	t.Helper()
	for _, m := range append(append([]models.FamilyMember{fam.Head}, fam.Wives...), fam.Children...) {
		if m.ID == id {
			return m
		}
	}
	t.Fatalf("person %d is not in the family", id)
	return models.FamilyMember{}
}

func TestFamily_WivesChildrenOrder(t *testing.T) {
	f := newModFx(t)
	root := f.live("Root", 0)
	father := f.live("Father", root)
	head := f.live("Head", father)
	second := f.add("Second", head, "wife", "public", "published")
	first := f.add("First", head, "wife", "public", "published")
	f.order(second, 2)
	f.order(first, 1)
	zhan := f.live("Zhan", first)
	aset := f.live("Aset", first)
	own := f.live("Own", head)
	last := f.live("Last", second)
	f.order(last, 1)
	f.live("Grandchild", aset)
	f.add("Daughter-in-law", aset, "wife", "public", "published")

	fam := f.family(head, PublicViewer())
	if fam.Head.ID != head || !reflect.DeepEqual(ids(fam.Wives), []int{first, second}) {
		t.Fatalf("head %d, wives %v", fam.Head.ID, ids(fam.Wives))
	}
	if got, want := ids(fam.Children), []int{last, aset, own, zhan}; !reflect.DeepEqual(got, want) {
		t.Fatalf("children = %v, want %v", got, want)
	}
	for id, parent := range map[int]int{zhan: first, aset: first, own: head, last: second, first: head, head: father} {
		if m := member(t, fam, id); m.ParentID == nil || *m.ParentID != parent {
			t.Errorf("%s: parent = %v, want %d", m.Name, m.ParentID, parent)
		}
	}
	for id, n := range map[int]int{head: 3, first: 2, second: 1, aset: 2, own: 0} {
		if m := member(t, fam, id); m.ChildrenCount != n {
			t.Errorf("%s: children_count = %d, want %d", m.Name, m.ChildrenCount, n)
		}
	}
	if fam.Generation == nil || *fam.Generation != 3 || len(fam.Path) != 1 || fam.Path[0].ID != father {
		t.Errorf("generation %v, path %+v", fam.Generation, fam.Path)
	}
	if fam.Request != nil || fam.Changes == nil || len(fam.Changes) != 0 || fam.OnlyPrivate || fam.CanEditHead {
		t.Errorf("got %+v", fam)
	}
	for _, v := range []Viewer{PublicViewer(), UserViewer(8), AllViewer()} {
		if f.familyJSON(first, v) != f.familyJSON(head, v) {
			t.Errorf("%+v: the wife's family differs from the husband's", v)
		}
	}
	if len(fam.Version) != 64 {
		t.Errorf("version = %q", fam.Version)
	}
}

func TestFamily_HiddenPeople(t *testing.T) {
	f := newModFx(t)
	secret := f.add("Secret father", 0, "person", "private", "published")
	head := f.live("Head", secret)
	wife := f.add("Wife", head, "wife", "public", "published")
	a, b := f.live("A", head), f.live("B", head)
	f.order(a, 1)
	f.order(b, 2)
	f.order(f.live("Third", wife), 3) // of another mother, stands after A and B
	before := map[int]string{}
	for _, uid := range []int{0, 8} {
		before[uid] = f.familyJSON(head, UserViewer(uid))
	}
	all := f.family(head, AllViewer()).Version

	// Everything below is hidden from user 8 and from a guest.
	hidden := []int{
		f.add("Private", head, "person", "private", "published"),
		f.add("Pending", wife, "person", "public", "pending"),
		f.add("Rejected", a, "person", "public", "rejected"),
	}
	f.order(hidden[0], 1)
	f.order(a, 5)
	f.order(b, 9)
	hiddenWife := f.add("Hidden wife", head, "wife", "private", "published")
	orphan := f.live("Public child of a hidden wife", hiddenWife)
	f.item(f.request(7, head, "open"), head, "change", a)
	mustExec(t, f.db, "UPDATE persons SET name = 'Renamed', parent_id = $2 WHERE id = $1", secret, f.add("Older", 0, "person", "private", "published"))
	mustExec(t, f.db, "INSERT INTO person_once_public (person_id) VALUES ($1)", a)
	mustExec(t, f.db, "INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, 'rejected', 'why')", b)

	for _, uid := range []int{0, 8} {
		if after := f.familyJSON(head, UserViewer(uid)); after != before[uid] {
			t.Errorf("user %d notices hidden records:\n%s\n%s", uid, before[uid], after)
		}
	}
	fam := f.family(head, UserViewer(8))
	if fam.Head.ParentID != nil || fam.Generation != nil || len(fam.Path) != 0 || fam.Head.ChildrenCount != 3 {
		t.Errorf("head = %+v, generation %v, path %v", fam.Head, fam.Generation, fam.Path)
	}
	if f.family(head, AllViewer()).Version == all {
		t.Error("staff: the version must change")
	}
	mine := f.family(head, UserViewer(7))
	if got := ids(mine.Children); len(got) != 6 {
		t.Errorf("author sees children %v", got)
	}
	if m := member(t, mine, a); m.ChildrenCount != 1 {
		t.Errorf("author: children_count of A = %d", m.ChildrenCount)
	}

	for _, id := range append(hidden, hiddenWife, secret, 999999) {
		if _, err := f.r.GetFamily(id, UserViewer(8)); !errors.Is(err, ErrNotVisible) {
			t.Errorf("GetFamily(%d) = %v, want ErrNotVisible", id, err)
		}
	}
	// The mother is hidden, the child is not: a family of their own.
	if got := f.family(orphan, UserViewer(8)); got.Head.ID != orphan || got.Head.ParentID != nil {
		t.Errorf("orphan's family: %+v", got.Head)
	}
}

func TestFamily_HiddenHusband(t *testing.T) {
	f := newModFx(t)
	husband := f.add("Husband", 0, "person", "private", "published")
	wife := f.add("Wife", husband, "wife", "public", "published")
	f.add("Co-wife", husband, "wife", "public", "published")
	kid := f.live("Kid", wife)

	fam := f.family(wife, UserViewer(8))
	if fam.Head.ID != wife || len(fam.Wives) != 0 || !reflect.DeepEqual(ids(fam.Children), []int{kid}) {
		t.Fatalf("got %+v", fam)
	}
	if fam.Head.ParentID != nil || fam.Generation != nil || len(fam.Path) != 0 {
		t.Errorf("the husband shows through: %+v", fam)
	}
	if got := f.family(wife, UserViewer(7)); got.Head.ID != husband || !got.OnlyPrivate {
		t.Errorf("author: head %+v, only_private %v", got.Head, got.OnlyPrivate)
	}
}

func TestFamily_LockedMineOwner(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.add("Kid", head, "person", "public", "pending")
	live := f.live("Live", head)
	rejected := f.add("Rejected", head, "person", "public", "rejected")
	mustExec(t, f.db, "INSERT INTO person_editors (person_id, user_id) VALUES ($1, 8)", kid)
	mustExec(t, f.db, "INSERT INTO person_once_public (person_id) VALUES ($1)", rejected)
	mustExec(t, f.db, "INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, 'rejected', 'No source')", rejected)
	mustExec(t, f.db, "INSERT INTO person_moderation_notes (person_id, action, note) VALUES ($1, 'kept', 'Stays')", live)
	req := f.request(7, head, "open")
	f.item(req, head, "add", kid)
	f.item(req, head, "change", live)

	editor := f.family(head, UserViewer(8))
	if m := member(t, editor, kid); !m.Mine || m.Owner || m.Locked || m.InRequest {
		t.Errorf("editor: %+v", m)
	}
	if editor.CanEditHead || editor.Request != nil || len(editor.Changes) != 0 {
		t.Errorf("editor sees the author's request: %+v", editor)
	}

	owner := f.family(head, UserViewer(7))
	if m := member(t, owner, kid); !m.Mine || !m.Owner || m.Locked || !m.InRequest {
		t.Errorf("owner: %+v", m)
	}
	if m := member(t, owner, rejected); m.Note == nil || *m.Note != "No source" || !m.WasPublic {
		t.Errorf("owner, rejected: %+v", m)
	}
	if m := member(t, owner, live); m.Note != nil || m.InRequest {
		t.Errorf("owner, live: %+v", m)
	}
	if !owner.CanEditHead || owner.Request == nil || owner.Request.ID != req || len(owner.Changes) != 1 {
		t.Errorf("owner: %+v", owner)
	}

	staff := f.family(head, Viewer{UserID: 8, All: true})
	if m := member(t, staff, kid); !m.Locked || !m.InRequest || !m.Mine || m.Owner {
		t.Errorf("staff, in a request: %+v", m)
	}
	if m := member(t, staff, rejected); m.Locked || m.InRequest || m.Mine || !m.WasPublic || m.Note != nil {
		t.Errorf("staff, rejected: %+v", m)
	}
	if !staff.CanEditHead || staff.Request != nil || staff.Changes == nil || len(staff.Changes) != 0 {
		t.Errorf("staff: %+v", staff)
	}
	// Staff's own request from before the promotion is not offered either.
	if own := f.family(head, Viewer{UserID: 7, All: true}); own.Request != nil || len(own.Changes) != 0 {
		t.Errorf("staff with a request: %+v", own)
	}

	// Somebody else's request about the author's people.
	mustExec(t, f.db, "UPDATE change_requests SET author_id = 8 WHERE id = $1", req)
	other := f.family(head, UserViewer(7))
	if other.Request != nil || len(other.Changes) != 0 || member(t, other, kid).InRequest {
		t.Errorf("author sees another's request: %+v", other)
	}
}

func TestFamily_RequestOfNewHead(t *testing.T) {
	f := newModFx(t)
	grandfather := f.live("Grandfather", 0)
	father := f.live("Father", grandfather)
	head := f.add("Head", father, "person", "public", "pending")
	f.request(7, head, "withdrawn")
	req := f.request(7, father, "open")
	mustExec(t, f.db, "UPDATE change_requests SET source = 'Book' WHERE id = $1", req)
	f.item(req, father, "add", head)

	got := f.family(head, UserViewer(7)).Request
	if got == nil || got.ID != req || got.FamilyID == nil || *got.FamilyID != father || got.FamilyName != "Family" || got.Source == nil || *got.Source != "Book" {
		t.Fatalf("request = %+v, want %d", got, req)
	}
	// The request the head came with wins over one of the head's own family.
	f.request(7, head, "open")
	if got := f.family(head, UserViewer(7)).Request; got == nil || got.ID != req {
		t.Fatalf("request = %+v, want %d", got, req)
	}
	// The family of that request is hidden later: its link goes, the text stays.
	mustExec(t, f.db, "UPDATE persons SET access = 'private', created_by = 8 WHERE id = $1", father)
	got = f.family(head, UserViewer(7)).Request
	if got == nil || got.ID != req || got.FamilyID != nil || got.FamilyName != "Family" {
		t.Fatalf("request = %+v", got)
	}
}

func TestFamily_Changes(t *testing.T) {
	f := newModFx(t)
	head, uncle := f.live("Head", 0), f.live("Uncle", 0)
	a, b, c := f.live("A", head), f.live("B", head), f.live("C", head)
	cousin := f.live("Cousin", uncle)
	req := f.request(7, head, "open")
	uncles := f.request(7, uncle, "open")
	name, place := "Uncle", 4
	move := f.item(req, head, "change", a)
	f.states(move, &models.ItemState{Name: "A", ParentID: &head, SortOrder: &place},
		&models.ItemState{Name: "A2", Gender: "m", Kind: "person", ParentID: &uncle, ParentName: &name})
	order := f.item(req, head, "order", head)
	f.states(order, nil, &models.ItemState{Order: []models.PersonRef{{ID: b, Name: "B"}, {ID: c, Name: "C"}, {ID: a, Name: "A"}}})
	gone := f.item(req, head, "delete", c)
	viaPerson := f.item(uncles, uncle, "change", b)
	f.item(uncles, uncle, "change", cousin)
	f.item(f.request(7, cousin, "declined"), head, "change", a)

	fam := f.family(head, UserViewer(7))
	var got []int
	for _, i := range fam.Changes {
		got = append(got, i.ID)
	}
	if want := []int{move, order, gone, viaPerson}; !reflect.DeepEqual(got, want) {
		t.Fatalf("changes = %v, want %v", got, want)
	}
	if x := fam.Changes[0]; x.Before.Name != "A" || x.Before.SortOrder != nil || x.After.Name != "A2" ||
		x.After.ParentID == nil || *x.After.ParentID != uncle || *x.After.ParentName != "Uncle" {
		t.Errorf("move = %+v -> %+v", x.Before, x.After)
	}
	if x := fam.Changes[1]; x.Before != nil || len(x.After.Order) != 3 {
		t.Errorf("order = %+v", x)
	}

	f.states(move, nil, &models.ItemState{Name: "A3", ParentID: &uncle, ParentName: &name})
	changed := f.family(head, UserViewer(7))
	if changed.Version == fam.Version {
		t.Error("the version must follow the caller's own changes")
	}

	// What is hidden later leaves only the texts of the request.
	mustExec(t, f.db, "UPDATE persons SET access = 'private', created_by = 8 WHERE id IN ($1, $2)", uncle, c)
	hidden := f.family(head, UserViewer(7))
	if x := hidden.Changes[0].After; x.ParentID != nil || *x.ParentName != "Uncle" {
		t.Errorf("hidden new father: %+v", x)
	}
	if x := hidden.Changes[1].After.Order; len(x) != 2 || x[0].ID != b || x[1].ID != a {
		t.Errorf("order with a hidden child: %+v", x)
	}
	if x := hidden.Changes[2]; x.ID != gone || x.PersonID != nil {
		t.Errorf("deletion of a hidden child: %+v", x)
	}
	if x := hidden.Changes[3]; x.FamilyID != nil || x.PersonID == nil || *x.PersonID != b {
		t.Errorf("change from a hidden family: %+v", x)
	}
	was := f.familyJSON(head, UserViewer(7))
	mustExec(t, f.db, "UPDATE persons SET name = 'Other', sort_order = 1 WHERE id IN ($1, $2)", uncle, c)
	if now := f.familyJSON(head, UserViewer(7)); now != was {
		t.Errorf("hidden records show:\n%s\n%s", was, now)
	}
}

func TestFamily_VersionIgnoresTexts(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.live("Kid", head)
	was := f.family(head, UserViewer(7)).Version
	f.edit(kid, author, func(p *models.Person) { h := "told"; p.History = &h })
	if f.family(head, UserViewer(7)).Version != was {
		t.Error("a history edit changed the version")
	}
	f.edit(kid, author, rename("Other"))
	if f.family(head, UserViewer(7)).Version == was {
		t.Error("a rename did not change the version")
	}
}

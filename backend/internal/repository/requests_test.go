package repository

import (
	"errors"
	"testing"
	"time"

	"family-tree/internal/models"
)

// request inserts a change request straight into the table.
func (f *modFx) request(author, family int, status string) int {
	f.t.Helper()
	var id int
	if err := f.db.Get(&id, `INSERT INTO change_requests (family_id, family_name, author_id, status)
		VALUES ($1, 'Family', $2, $3) RETURNING id`, family, author, status); err != nil {
		f.t.Fatal(err)
	}
	return id
}

func (f *modFx) item(request, family int, action string, person int) int {
	f.t.Helper()
	var id int
	if err := f.db.Get(&id, `INSERT INTO change_items (request_id, family_id, family_name, action, person_id)
		VALUES ($1, $2, 'Family', $3, $4) RETURNING id`, request, family, action, person); err != nil {
		f.t.Fatal(err)
	}
	return id
}

func (f *modFx) tryUpdate(id int, by Editor, change func(*models.Person)) error {
	f.t.Helper()
	p := f.get(id)
	change(p)
	return f.r.Update(p, by)
}

func TestInRequest_PageCannotMoveHideOrDelete(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	other := f.live("Other", 0)
	kid := f.add("Kid", head, "person", "public", "pending")
	f.item(f.request(7, head, "open"), head, "add", kid)

	if in, err := f.r.InOpenRequest(kid); err != nil || !in {
		t.Fatalf("InOpenRequest = %v, %v", in, err)
	}
	for user, want := range map[int]bool{7: true, 8: false, 0: false} {
		if mine, err := f.r.InOwnRequest(kid, user); err != nil || mine != want {
			t.Errorf("InOwnRequest(user %d) = %v, %v; want %v", user, mine, err, want)
		}
	}
	for name, change := range map[string]func(*models.Person){
		"parent":  func(p *models.Person) { p.ParentID = &other },
		"private": func(p *models.Person) { p.Access = "private"; p.Status = "published" },
		"kind":    func(p *models.Person) { p.Kind = "wife" },
	} {
		for _, by := range []Editor{author, {UserID: 8, Staff: true}} {
			if err := f.tryUpdate(kid, by, change); !errors.Is(err, ErrInRequest) {
				t.Errorf("%s (staff %v): err = %v, want ErrInRequest", name, by.Staff, err)
			}
		}
	}
	if err := f.r.Delete(kid); !errors.Is(err, ErrInRequest) {
		t.Errorf("Delete: %v", err)
	}
	if err := f.r.DeleteUnpublished(kid); !errors.Is(err, ErrInRequest) {
		t.Errorf("DeleteUnpublished: %v", err)
	}
	if err := f.tryUpdate(kid, author, func(p *models.Person) {
		p.Name = "Renamed"
		p.Gender = "f"
		h := "told"
		p.History = &h
	}); err != nil {
		t.Errorf("rename: %v", err)
	}
	if got := f.get(kid); got.ParentID == nil || *got.ParentID != head || got.Name != "Renamed" {
		t.Errorf("person after: %+v", got)
	}
}

func TestInRequest_LeavesTheOldQueue(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.add("Kid", head, "person", "public", "pending")
	f.item(f.request(7, head, "open"), head, "add", kid)

	pending, err := f.r.GetPending(100)
	if err != nil || len(pending) != 0 {
		t.Fatalf("GetPending = %d (%v), want 0", len(pending), err)
	}
	c, err := f.r.ModerationCounts()
	if err != nil || c.Pending != 0 || c.Requests != 1 {
		t.Fatalf("counts = %+v (%v), want Pending 0, Requests 1", c, err)
	}
	version := f.get(kid).UpdatedAt
	if err := f.r.Publish(kid, version); !errors.Is(err, ErrPersonChanged) {
		t.Errorf("Publish: %v", err)
	}
	if err := f.r.Reject(kid, version, nil); !errors.Is(err, ErrPersonChanged) {
		t.Errorf("Reject: %v", err)
	}
}

func TestInRequest_ClosedRequestAndPublishedAreFree(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	other := f.live("Other", 0)
	kid := f.add("Kid", head, "person", "public", "pending")
	f.item(f.request(7, head, "declined"), head, "add", kid)
	if in, err := f.r.InOpenRequest(kid); err != nil || in {
		t.Fatalf("declined request locks: %v, %v", in, err)
	}
	if mine, err := f.r.InOwnRequest(kid, 7); err != nil || mine {
		t.Fatalf("declined request is the author's open one: %v, %v", mine, err)
	}
	if err := f.tryUpdate(kid, author, func(p *models.Person) { p.ParentID = &other }); err != nil {
		t.Errorf("move after decline: %v", err)
	}

	live := f.live("Live", head)
	f.item(f.request(7, head, "open"), head, "change", live)
	if err := f.tryUpdate(live, staffer, func(p *models.Person) { p.ParentID = &other }); err != nil {
		t.Errorf("move published: %v", err)
	}
	if err := f.r.Delete(live); err != nil {
		t.Errorf("delete published: %v", err)
	}
}

// A request submitted while a moderator's click waits for the row must still
// stop the click, though the row itself did not change.
func TestInRequest_PublishWaitingForASubmissionIsStopped(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.add("Kid", head, "person", "public", "pending")
	version := f.get(kid).UpdatedAt

	a, err := f.db.Beginx()
	if err != nil {
		t.Fatal(err)
	}
	defer a.Rollback() //nolint:errcheck // no-op after commit
	if _, err := a.Exec("SELECT 1 FROM persons WHERE id = $1 FOR NO KEY UPDATE", kid); err != nil {
		t.Fatal(err)
	}
	var req int
	if err := a.Get(&req, `INSERT INTO change_requests (family_id, family_name, author_id) VALUES ($1, 'Family', 7) RETURNING id`, head); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Exec(`INSERT INTO change_items (request_id, family_id, family_name, action, person_id)
		VALUES ($1, $2, 'Family', 'readd', $3)`, req, head, kid); err != nil {
		t.Fatal(err)
	}

	done := make(chan error, 1)
	go func() { done <- f.r.Publish(kid, version) }()
	select {
	case err := <-done:
		t.Fatalf("Publish did not wait for the row lock: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	if err := a.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := <-done; !errors.Is(err, ErrPersonChanged) {
		t.Fatalf("Publish = %v, want ErrPersonChanged", err)
	}
	if got := f.get(kid); got.Status != "pending" {
		t.Fatalf("status = %s, want pending", got.Status)
	}
}

// Deleting a person sets family_id to NULL in both tables: without an index
// each deletion would read them whole.
func TestFamilyColumnsAreIndexed(t *testing.T) {
	f := newModFx(t)
	for _, table := range []string{"change_requests", "change_items"} {
		var n int
		// The catalogs, not pg_indexes: its pg_get_indexdef() fails on an index
		// that the tests of another package are dropping meanwhile.
		if err := f.db.Get(&n, `SELECT COUNT(*) FROM pg_index i
			JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace s ON s.oid = t.relnamespace
			JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = i.indkey[0]
			WHERE s.nspname = current_schema() AND t.relname = $1 AND i.indnkeyatts = 1
				AND i.indpred IS NULL AND a.attname = 'family_id'`, table); err != nil || n != 1 {
			t.Errorf("%s: %d indexes on family_id (%v)", table, n, err)
		}
	}
}

func (f *modFx) child(parent int, access string) *models.Person {
	uid := 7
	status := "published"
	if access == "public" {
		status = "pending"
	}
	return &models.Person{Name: "Grandson", ParentID: &parent, Kind: "person", Access: access, Status: status, CreatedBy: &uid}
}

// The old form cannot add under somebody new of an open request: the panel
// adds a grandson into the request, so that both are decided together.
func TestCreate_NotUnderAPersonInRequest(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.add("Kid", head, "person", "public", "pending")
	q := f.request(7, head, "open")
	f.item(q, head, "add", kid)
	for _, v := range []Viewer{UserViewer(7), AllViewer()} {
		for _, access := range []string{"public", "private"} {
			if err := f.r.Create(f.child(kid, access), v); !errors.Is(err, ErrInRequest) {
				t.Errorf("%+v, %s: err = %v, want ErrInRequest", v, access, err)
			}
		}
	}
	var n int
	if err := f.db.Get(&n, "SELECT COUNT(*) FROM persons WHERE parent_id = $1", kid); err != nil || n != 0 {
		t.Fatalf("%d added (%v)", n, err)
	}
	f.must(f.r.Create(f.child(head, "public"), UserViewer(7))) // the head is published
	f.db.MustExec("UPDATE change_requests SET status = 'declined' WHERE id = $1", q)
	f.must(f.r.Create(f.child(kid, "public"), UserViewer(7)))
}

// A request that comes while the parent is awaited is seen.
func TestCreate_WaitsForARequest(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.add("Kid", head, "person", "private", "published")
	tx := f.db.MustBegin()
	defer tx.Rollback() //nolint:errcheck // no-op after commit
	tx.MustExec(lockRow, kid)
	var q int
	if err := tx.Get(&q, `INSERT INTO change_requests (family_id, family_name, author_id) VALUES ($1, 'Head', 7) RETURNING id`, head); err != nil {
		t.Fatal(err)
	}
	tx.MustExec("UPDATE persons SET access = 'public', status = 'pending' WHERE id = $1", kid)
	tx.MustExec(`INSERT INTO change_items (request_id, family_id, family_name, action, person_id) VALUES ($1, $2, 'Head', 'readd', $3)`, q, head, kid)
	done := make(chan error, 1)
	go func() { done <- f.r.Create(f.child(kid, "public"), UserViewer(7)) }()
	select {
	case err := <-done:
		t.Fatalf("did not wait: %v", err)
	case <-time.After(200 * time.Millisecond):
	}
	f.must(tx.Commit())
	if err := <-done; !errors.Is(err, ErrInRequest) {
		t.Fatalf("err = %v, want ErrInRequest", err)
	}
}

// Whoever does not see the parent learns nothing of him, not even of his
// request: a hidden parent is answered as one who does not exist.
func TestCreate_UnderAHiddenParent(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.add("Kid", head, "person", "public", "pending") // created by 7
	f.item(f.request(7, head, "open"), head, "add", kid)
	private := f.add("Private", head, "person", "private", "published")
	for name, parent := range map[string]int{"locked": kid, "private": private, "missing": private + 100} {
		if err := f.r.Create(f.child(parent, "private"), UserViewer(8)); !errors.Is(err, ErrParentNotFound) {
			t.Errorf("%s: err = %v, want ErrParentNotFound", name, err)
		}
	}
	if err := f.r.Create(f.child(kid, "private"), UserViewer(7)); !errors.Is(err, ErrInRequest) {
		t.Errorf("the author: err = %v, want ErrInRequest", err)
	}
	f.db.MustExec("INSERT INTO person_editors (person_id, user_id) VALUES ($1, 8)", private)
	f.must(f.r.Create(f.child(private, "private"), UserViewer(8)))
}

// Nobody is moved on a page under somebody new of an open request, as in
// Create; whoever does not see the new parent is told that there is none.
// Leaving such a parent is not refused.
func TestUpdate_NotUnderAPersonInRequest(t *testing.T) {
	f := newModFx(t)
	head := f.live("Head", 0)
	kid := f.add("Kid", head, "person", "public", "pending") // created by 7
	q := f.request(7, head, "open")
	f.item(q, head, "add", kid)
	var hidden, below int
	if err := f.db.Get(&hidden, `INSERT INTO persons (name, parent_id, access, status, created_by, kind, gender)
		VALUES ('Hidden', $1, 'private', 'published', 8, 'person', 'm') RETURNING id`, head); err != nil {
		t.Fatal(err)
	}
	if err := f.db.Get(&below, `INSERT INTO persons (name, parent_id, access, status, created_by, kind, gender)
		VALUES ('Below', $1, 'private', 'published', 7, 'person', 'm') RETURNING id`, kid); err != nil {
		t.Fatal(err)
	}
	live := f.live("Live", head)
	mine := f.add("Mine", head, "person", "private", "published")
	to := func(parent int) func(*models.Person) { return func(p *models.Person) { p.ParentID = &parent } }

	for _, id := range []int{live, mine} {
		for _, by := range []Editor{author, staffer} {
			if err := f.tryUpdate(id, by, to(kid)); !errors.Is(err, ErrInRequest) {
				t.Errorf("%d under the locked one (staff %v): %v", id, by.Staff, err)
			}
		}
	}
	other := Editor{UserID: 8}
	for name, parent := range map[string]int{"locked": kid, "missing": kid + 100} {
		if err := f.tryUpdate(live, other, to(parent)); !errors.Is(err, ErrParentNotFound) {
			t.Errorf("%s for another user: %v, want ErrParentNotFound", name, err)
		}
	}
	if err := f.tryUpdate(live, author, to(hidden)); !errors.Is(err, ErrParentNotFound) {
		t.Errorf("hidden: %v, want ErrParentNotFound", err)
	}
	if got := f.get(live).ParentID; got == nil || *got != head {
		t.Fatalf("moved: %v", got)
	}

	f.edit(below, author, rename("Renamed")) // the parent stays
	f.edit(below, author, to(head))          // and may be left
	f.edit(live, other, to(hidden))          // 8 sees his own
	f.db.MustExec("UPDATE change_requests SET status = 'declined' WHERE id = $1", q)
	f.edit(mine, author, to(kid))
}

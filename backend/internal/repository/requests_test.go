package repository

import (
	"errors"
	"testing"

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

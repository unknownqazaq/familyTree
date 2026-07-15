package services

import (
	"errors"
	"testing"

	"family-tree/internal/models"
)

// ─── Mock ────────────────────────────────────────────────────────────────────

type mockPersonRepo struct {
	persons  map[int]*models.Person
	editors  map[[2]int]bool // [personID, userID] → true
	createFn func(*models.Person) error
}

func newMockRepo() *mockPersonRepo {
	uid := 1
	return &mockPersonRepo{
		persons: map[int]*models.Person{
			1: {ID: 1, Name: "Alice", Access: "public", Status: "published", CreatedBy: &uid},
			2: {ID: 2, Name: "Bob", Access: "private", Status: "published", CreatedBy: &uid},
		},
		editors: make(map[[2]int]bool),
	}
}

func (m *mockPersonRepo) GetByID(id int) (*models.Person, error) {
	p, ok := m.persons[id]
	if !ok {
		return nil, errors.New("not found")
	}
	return p, nil
}

func (m *mockPersonRepo) Create(p *models.Person) error {
	if m.createFn != nil {
		return m.createFn(p)
	}
	p.ID = len(m.persons) + 1
	m.persons[p.ID] = p
	return nil
}

func (m *mockPersonRepo) Update(p *models.Person) error {
	m.persons[p.ID] = p
	return nil
}

func (m *mockPersonRepo) Delete(id int) error {
	delete(m.persons, id)
	return nil
}

func (m *mockPersonRepo) CanAccess(personID, userID int) (bool, error) {
	p, ok := m.persons[personID]
	if !ok {
		return false, nil
	}
	if p.Access == "public" && p.Status == "published" {
		return true, nil
	}
	if p.CreatedBy != nil && *p.CreatedBy == userID {
		return true, nil
	}
	return m.editors[[2]int{personID, userID}], nil
}

func (m *mockPersonRepo) IsEditor(personID, userID int) (bool, error) {
	return m.editors[[2]int{personID, userID}], nil
}

func (m *mockPersonRepo) Search(q string, limit int) ([]models.Person, error) { return nil, nil }
func (m *mockPersonRepo) SearchForUser(q string, uid int, limit int) ([]models.Person, error) {
	return nil, nil
}
func (m *mockPersonRepo) GetChildren(pid int) ([]models.Person, error) {
	var out []models.Person
	for _, p := range m.persons {
		if p.ParentID != nil && *p.ParentID == pid {
			out = append(out, *p)
		}
	}
	return out, nil
}
func (m *mockPersonRepo) GetChildrenForUser(parentID, userID int) ([]models.Person, error) {
	var out []models.Person
	for _, p := range m.persons {
		if p.ParentID == nil || *p.ParentID != parentID {
			continue
		}
		if p.Access == "public" && p.Status == "published" {
			out = append(out, *p)
			continue
		}
		if p.CreatedBy != nil && *p.CreatedBy == userID {
			out = append(out, *p)
			continue
		}
		if m.editors[[2]int{p.ID, userID}] {
			out = append(out, *p)
		}
	}
	return out, nil
}
func (m *mockPersonRepo) GetRootsPublic() ([]models.Person, error)         { return nil, nil }
func (m *mockPersonRepo) GetRootsForUser(uid int) ([]models.Person, error) { return nil, nil }
func (m *mockPersonRepo) GetAllPublic() ([]models.Person, error)           { return nil, nil }
func (m *mockPersonRepo) GetAllForUser(uid int) ([]models.Person, error)   { return nil, nil }
func (m *mockPersonRepo) GetPending() ([]models.Person, error)             { return nil, nil }
func (m *mockPersonRepo) GetRecent(limit int) ([]models.Person, error)     { return nil, nil }
func (m *mockPersonRepo) Publish(id int) error {
	if p, ok := m.persons[id]; ok {
		p.Status = "published"
	}
	return nil
}
func (m *mockPersonRepo) Reject(id int) error {
	if p, ok := m.persons[id]; ok {
		p.Status = "rejected"
	}
	return nil
}

// ─── Get ─────────────────────────────────────────────────────────────────────

func TestGet_PublicPerson_NoAuth(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Get(1, 0, "")
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if p.Name != "Alice" {
		t.Fatalf("expected Alice, got %s", p.Name)
	}
}

func TestGet_PrivatePerson_NoAuth(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Get(2, 0, "")
	if err == nil || err.Error() != "access denied" {
		t.Fatalf("expected access denied, got %v", err)
	}
}

func TestGet_PrivatePerson_Owner(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Get(2, 1, "user")
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if p.Name != "Bob" {
		t.Fatalf("expected Bob, got %s", p.Name)
	}
}

func TestGet_PrivatePerson_Admin(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Get(2, 999, "admin")
	if err != nil {
		t.Fatalf("expected no error for admin, got %v", err)
	}
	if p.Name != "Bob" {
		t.Fatalf("expected Bob, got %s", p.Name)
	}
}

func TestGet_PrivatePerson_UnrelatedUser(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Get(2, 999, "user")
	if err == nil || err.Error() != "access denied" {
		t.Fatalf("expected access denied, got %v", err)
	}
}

func TestGet_NotFound(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Get(999, 0, "")
	if err == nil || err.Error() != "person not found" {
		t.Fatalf("expected person not found, got %v", err)
	}
}

func TestGet_PublicPendingHiddenFromAnon(t *testing.T) {
	repo := newMockRepo()
	someUID := 7
	repo.persons[3] = &models.Person{ID: 3, Name: "Draft", Access: "public", Status: "pending", CreatedBy: &someUID}
	svc := NewPersonService(repo)

	_, err := svc.Get(3, 0, "")
	if err == nil || err.Error() != "access denied" {
		t.Fatalf("expected access denied for anon on public+pending, got %v", err)
	}

	p, err := svc.Get(3, someUID, "user")
	if err != nil {
		t.Fatalf("expected owner to see public+pending person, got error %v", err)
	}
	if p.Name != "Draft" {
		t.Fatalf("expected Draft, got %s", p.Name)
	}
}

// ─── Create ──────────────────────────────────────────────────────────────────

func TestCreate_DefaultsToPrivate(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "Test"}, 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Access != "private" {
		t.Fatalf("expected private, got %s", p.Access)
	}
}

func TestCreate_RespectsExplicitAccess(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "Test", Access: "public"}, 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Access != "public" {
		t.Fatalf("expected public, got %s", p.Access)
	}
}

func TestCreate_SetsCreatedBy(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "Test"}, 42)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.CreatedBy == nil || *p.CreatedBy != 42 {
		t.Fatalf("expected created_by=42, got %v", p.CreatedBy)
	}
}

func TestCreate_RepoError(t *testing.T) {
	repo := newMockRepo()
	repo.createFn = func(p *models.Person) error { return errors.New("db error") }
	svc := NewPersonService(repo)
	_, err := svc.Create(&models.CreatePersonParams{Name: "Test"}, 1)
	if err == nil || err.Error() != "failed to create person" {
		t.Fatalf("expected failure, got %v", err)
	}
}

// ─── Update ──────────────────────────────────────────────────────────────────

func TestUpdate_OwnerCanEdit(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	name := "Updated"
	p, err := svc.Update(1, &models.UpdatePersonParams{Name: &name}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Name != "Updated" {
		t.Fatalf("expected Updated, got %s", p.Name)
	}
}

func TestUpdate_NonOwnerDenied(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	name := "Hacked"
	_, err := svc.Update(1, &models.UpdatePersonParams{Name: &name}, 999, "user")
	if err == nil || err.Error() != "not authorized to edit this person" {
		t.Fatalf("expected auth error, got %v", err)
	}
}

func TestUpdate_AdminCanEdit(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	name := "AdminEdit"
	p, err := svc.Update(1, &models.UpdatePersonParams{Name: &name}, 999, "admin")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Name != "AdminEdit" {
		t.Fatalf("expected AdminEdit, got %s", p.Name)
	}
}

func TestUpdate_EditorCanEdit(t *testing.T) {
	repo := newMockRepo()
	repo.editors[[2]int{1, 5}] = true
	svc := NewPersonService(repo)
	name := "EditorEdit"
	p, err := svc.Update(1, &models.UpdatePersonParams{Name: &name}, 5, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Name != "EditorEdit" {
		t.Fatalf("expected EditorEdit, got %s", p.Name)
	}
}

func TestUpdate_PartialFields(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	ref := "source"
	p, err := svc.Update(1, &models.UpdatePersonParams{Reference: &ref}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Reference == nil || *p.Reference != "source" {
		t.Fatalf("expected reference=source, got %v", p.Reference)
	}
	if p.Name != "Alice" {
		t.Fatalf("name should remain Alice, got %s", p.Name)
	}
}

// ─── Delete ──────────────────────────────────────────────────────────────────

func TestDelete_OwnerCanDelete(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	err := svc.Delete(1, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestDelete_NonOwnerDenied(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	err := svc.Delete(1, 999, "user")
	if err == nil || err.Error() != "not authorized to delete this person" {
		t.Fatalf("expected auth error, got %v", err)
	}
}

func TestDelete_AdminCanDelete(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	err := svc.Delete(1, 999, "admin")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestDelete_NotFound(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	err := svc.Delete(999, 1, "user")
	if err == nil || err.Error() != "person not found" {
		t.Fatalf("expected not found, got %v", err)
	}
}

// ─── Search ──────────────────────────────────────────────────────────────────

func TestSearch_AnonymousUsesPublicSearch(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Search("test", 0, 10)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestSearch_AuthenticatedUsesUserSearch(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Search("test", 1, 10)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

// ─── GetChildren ─────────────────────────────────────────────────────────────

func seedChildren(repo *mockPersonRepo, ownerX int) {
	parentID := 1
	repo.persons[10] = &models.Person{ID: 10, Name: "PublicChild", ParentID: &parentID, Access: "public", Status: "published", CreatedBy: &ownerX}
	repo.persons[11] = &models.Person{ID: 11, Name: "PrivateChild", ParentID: &parentID, Access: "private", Status: "published", CreatedBy: &ownerX}
}

func TestGetChildren_AnonSeesOnlyPublicPublished(t *testing.T) {
	repo := newMockRepo()
	seedChildren(repo, 5)
	svc := NewPersonService(repo)
	children, err := svc.GetChildren(1, 0, "")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(children) != 1 || children[0].Name != "PublicChild" {
		t.Fatalf("expected only PublicChild, got %v", children)
	}
}

func TestGetChildren_OwnerSeesPrivate(t *testing.T) {
	repo := newMockRepo()
	seedChildren(repo, 5)
	svc := NewPersonService(repo)
	children, err := svc.GetChildren(1, 5, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(children) != 2 {
		t.Fatalf("expected 2 children for owner, got %v", children)
	}
}

func TestGetChildren_AdminSeesAll(t *testing.T) {
	repo := newMockRepo()
	seedChildren(repo, 5)
	svc := NewPersonService(repo)
	children, err := svc.GetChildren(1, 999, "admin")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(children) != 2 {
		t.Fatalf("expected admin to see both children, got %v", children)
	}
}

// ─── Status derivation ─────────────────────────────────────────────────────────

func TestCreate_PublicIsPending(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "T", Access: "public"}, 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPending {
		t.Fatalf("expected public create to be pending, got %s", p.Status)
	}
}

func TestCreate_PrivateIsPublished(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "T", Access: "private"}, 1)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPublished {
		t.Fatalf("expected private create to be published, got %s", p.Status)
	}
}

func TestUpdate_FlippingPublicRequeues(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	// Bob (id 2) is private+published, owned by user 1. Owner flips to public → must re-queue.
	pub := "public"
	p, err := svc.Update(2, &models.UpdatePersonParams{Access: &pub}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPending {
		t.Fatalf("expected re-queued to pending, got %s", p.Status)
	}
}

func TestUpdate_FlippingPrivateAutoPublishes(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	// Alice (id 1) is public+pending (awaiting moderation), owned by user 1.
	// Start her at a non-published status so the assertion below actually
	// proves the auto-publish transition, rather than trivially passing
	// because she was already published.
	repo.persons[1].Status = StatusPending
	// Owner flips to private → auto-published.
	priv := "private"
	p, err := svc.Update(1, &models.UpdatePersonParams{Access: &priv}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPublished {
		t.Fatalf("expected auto-published, got %s", p.Status)
	}
}

func TestUpdate_UnrelatedFieldDoesNotRequeue(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	// Alice (id 1) is public+published, owned by user 1. Editing an unrelated
	// field (not Access) must not trigger status re-derivation.
	ref := "some-reference"
	p, err := svc.Update(1, &models.UpdatePersonParams{Reference: &ref}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPublished {
		t.Fatalf("expected unrelated edit to leave status published, got %s", p.Status)
	}
}

func TestUpdate_AdminAccessChangeDoesNotRequeue(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	// Admin edits should not trigger re-moderation; admins use publish/reject.
	pub := "public"
	p, err := svc.Update(2, &models.UpdatePersonParams{Access: &pub}, 999, "admin")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != "published" {
		t.Fatalf("expected admin edit to keep status published, got %s", p.Status)
	}
}

func TestReject_SetsRejected(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	if err := svc.Reject(1); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if repo.persons[1].Status != StatusRejected {
		t.Fatalf("expected rejected, got %s", repo.persons[1].Status)
	}
}

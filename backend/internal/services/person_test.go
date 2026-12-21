package services

import (
	"errors"
	"strings"
	"testing"
	"time"

	"family-tree/internal/models"
	"family-tree/internal/repository"
)

// ─── Mock ────────────────────────────────────────────────────────────────────

type mockPersonRepo struct {
	persons    map[int]*models.Person
	countsFn   func(id int, v repository.Viewer) (int, int, error)
	lastViewer repository.Viewer
	hasErr     error
	editors    map[[2]int]bool // [personID, userID] → true
	createFn   func(*models.Person) error

	orderCalls      []orderCall
	updateCalls     int
	lastEditor      repository.Editor
	conflicts       int // the first n updates lose a race
	onConflict      func()
	notes           map[int]*models.ModerationNote
	deleteRequests  map[int]int
	inRequest       map[int]bool
	requestAuthor   map[int]int // person → author of the open request about them
	onceShown       map[int]bool
	beforeDelete    func()
	snapshots       map[int]*models.PersonSnapshot
	edits           []models.EditItem
	reverted        *models.Person
	savedNote       *string
	publishCalls    int
	childrenCalls   int
	childrenUserCal int
}

type orderCall struct {
	parent  int
	ordered []int
	cleared []int
}

func (m *mockPersonRepo) SetChildOrder(parentID int, ordered []int, cleared []int) error {
	m.orderCalls = append(m.orderCalls, orderCall{parentID, ordered, cleared})
	return nil
}

func newMockRepo() *mockPersonRepo {
	uid := 1
	return &mockPersonRepo{
		persons: map[int]*models.Person{
			1: {ID: 1, Name: "Alice", Access: "public", Status: "published", CreatedBy: &uid},
			2: {ID: 2, Name: "Bob", Access: "private", Status: "published", CreatedBy: &uid},
		},
		editors:        make(map[[2]int]bool),
		deleteRequests: make(map[int]int),
	}
}

func (m *mockPersonRepo) HasVisibleChildren(id int, v repository.Viewer) (bool, error) {
	if m.hasErr != nil {
		return false, m.hasErr
	}
	c, _, err := m.Counts(id, v)
	return c > 0, err
}

func (m *mockPersonRepo) Counts(id int, v repository.Viewer) (int, int, error) {
	m.lastViewer = v
	if m.countsFn != nil {
		return m.countsFn(id, v)
	}
	return 0, 0, nil
}

func (m *mockPersonRepo) GetByID(id int) (*models.Person, error) {
	p, ok := m.persons[id]
	if !ok {
		return nil, errors.New("not found")
	}
	return p, nil
}

func (m *mockPersonRepo) Create(p *models.Person, _ repository.Viewer) error {
	if m.createFn != nil {
		return m.createFn(p)
	}
	p.ID = len(m.persons) + 1
	m.persons[p.ID] = p
	return nil
}

func (m *mockPersonRepo) InOpenRequest(id int) (bool, error) { return m.inRequest[id], nil }

func (m *mockPersonRepo) InOwnRequest(id, userID int) (bool, error) {
	return m.inRequest[id] && m.requestAuthor[id] == userID, nil
}

func (m *mockPersonRepo) Update(p *models.Person, by repository.Editor) error {
	m.updateCalls++
	m.lastEditor = by
	if m.inRequest[p.ID] {
		return repository.ErrInRequest
	}
	if m.updateCalls <= m.conflicts {
		if m.onConflict != nil {
			m.onConflict()
		}
		return repository.ErrPersonChanged
	}
	m.persons[p.ID] = p
	return nil
}

func (m *mockPersonRepo) Delete(id int) error {
	delete(m.persons, id)
	return nil
}
func (m *mockPersonRepo) WasShown(id int) (bool, error) {
	p := m.persons[id]
	return m.onceShown[id] || p.Access == AccessPublic && p.Status == StatusPublished, nil
}
func (m *mockPersonRepo) DeleteUnpublished(id int) error {
	if m.beforeDelete != nil {
		m.beforeDelete()
	}
	if p := m.persons[id]; p.Access == AccessPublic && p.Status == StatusPublished {
		return repository.ErrPersonChanged
	}
	return m.Delete(id)
}
func (m *mockPersonRepo) RequestDelete(id, userID int) error {
	m.deleteRequests[id] = userID
	return nil
}
func (m *mockPersonRepo) CancelDelete(id int) error {
	delete(m.deleteRequests, id)
	return nil
}
func (m *mockPersonRepo) HasDeleteRequest(id int) (bool, error) {
	_, has := m.deleteRequests[id]
	return has, nil
}
func (m *mockPersonRepo) GetDeletions(int) ([]models.DeletionItem, error)      { return nil, nil }
func (m *mockPersonRepo) ApproveDelete(id int, _ time.Time, _ int) error       { return m.Delete(id) }
func (m *mockPersonRepo) RefuseDelete(id int, _ time.Time, note *string) error { return nil }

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

func (m *mockPersonRepo) SearchV2(p repository.SearchParams, v repository.Viewer) ([]models.SearchResult, bool, error) {
	m.lastViewer = v
	return nil, false, nil
}
func (m *mockPersonRepo) GetChildren(pid int) ([]models.Person, error) {
	m.childrenCalls++
	var out []models.Person
	for _, p := range m.persons {
		if p.ParentID != nil && *p.ParentID == pid {
			out = append(out, *p)
		}
	}
	return out, nil
}
func (m *mockPersonRepo) GetChildrenForUser(parentID, userID int) ([]models.Person, error) {
	m.childrenUserCal++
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
func (m *mockPersonRepo) GetPending(int) ([]models.PendingItem, error)     { return nil, nil }
func (m *mockPersonRepo) GetEdits(int) ([]models.EditItem, error)          { return m.edits, nil }
func (m *mockPersonRepo) GetEditSnapshot(id int) (*models.PersonSnapshot, error) {
	return m.snapshots[id], nil
}
func (m *mockPersonRepo) GetModerationNote(id int) (*models.ModerationNote, error) {
	return m.notes[id], nil
}
func (m *mockPersonRepo) ModerationCounts() (models.ModerationCounts, error) {
	return models.ModerationCounts{}, nil
}
func (m *mockPersonRepo) Ancestries(ids []int) (map[int][]int, error) {
	out := map[int][]int{}
	for _, id := range ids {
		for next := &id; next != nil; {
			p, ok := m.persons[*next]
			if !ok {
				break
			}
			out[id] = append(out[id], p.ID)
			next = p.ParentID
		}
	}
	return out, nil
}
func (m *mockPersonRepo) PublicStats() (models.PublicStats, error)   { return models.PublicStats{}, nil }
func (m *mockPersonRepo) AcceptEdit(id int, version time.Time) error { return nil }
func (m *mockPersonRepo) RevertEdit(p *models.Person, version time.Time, note *string) error {
	m.reverted, m.savedNote = p, note
	return nil
}
func (m *mockPersonRepo) GetRecent(limit int) ([]models.Person, error) { return nil, nil }
func (m *mockPersonRepo) Publish(id int, version time.Time) error {
	m.publishCalls++
	if p, ok := m.persons[id]; ok {
		p.Status = "published"
	}
	return nil
}
func (m *mockPersonRepo) Reject(id int, version time.Time, note *string) error {
	m.savedNote = note
	if p, ok := m.persons[id]; ok {
		p.Status = "rejected"
	}
	return nil
}

// ─── Get ─────────────────────────────────────────────────────────────────────

func TestGet_SetsCounts(t *testing.T) {
	repo := newMockRepo()
	repo.countsFn = func(id int, v repository.Viewer) (int, int, error) { return 2, 5, nil }
	svc := NewPersonService(repo)
	p, err := svc.Get(1, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if p.ChildrenCount == nil || *p.ChildrenCount != 2 || p.DescendantsCount == nil || *p.DescendantsCount != 5 || !p.HasChildren {
		t.Fatalf("counts not propagated: %+v", p)
	}
	if repo.lastViewer != repository.PublicViewer() {
		t.Fatalf("viewer = %+v, want public", repo.lastViewer)
	}
	if _, err := svc.Get(1, 3, "user"); err != nil || repo.lastViewer != repository.UserViewer(3) {
		t.Fatalf("viewer = %+v", repo.lastViewer)
	}
	if _, err := svc.Get(1, 4, "staff"); err != nil || repo.lastViewer != repository.AllViewer() {
		t.Fatalf("viewer = %+v", repo.lastViewer)
	}
}

func TestGet_CountsError_FailsClosed(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].HasChildren = true
	repo.countsFn = func(id int, v repository.Viewer) (int, int, error) { return 0, 0, errors.New("db") }
	p, err := NewPersonService(repo).Get(1, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if p.HasChildren || p.ChildrenCount != nil || p.DescendantsCount != nil {
		t.Fatalf("expected fail-closed, got %+v", p)
	}
}

func TestUpdate_ReturnsVisibleCounts(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].HasChildren = true // stale raw value must not leak
	repo.countsFn = func(id int, v repository.Viewer) (int, int, error) { return 0, 0, nil }
	name := "Alice2"
	p, err := NewPersonService(repo).Update(1, &models.UpdatePersonParams{Name: &name}, 1, "user")
	if err != nil {
		t.Fatal(err)
	}
	if p.HasChildren || p.ChildrenCount == nil || *p.ChildrenCount != 0 {
		t.Fatalf("got %+v", p)
	}
	if repo.lastViewer != repository.UserViewer(1) {
		t.Fatalf("viewer %+v", repo.lastViewer)
	}
}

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
	p, err := svc.Create(&models.CreatePersonParams{Name: "Test"}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Access != "private" {
		t.Fatalf("expected private, got %s", p.Access)
	}
}

func TestCreate_RespectsExplicitAccess(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "Test", Access: "public"}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Access != "public" {
		t.Fatalf("expected public, got %s", p.Access)
	}
}

func TestCreate_SetsCreatedBy(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "Test"}, 42, "user")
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
	_, err := svc.Create(&models.CreatePersonParams{Name: "Test"}, 1, "user")
	if err == nil || err.Error() != "failed to create person" {
		t.Fatalf("expected failure, got %v", err)
	}
}

// A parent in an open request: the caller is told why, staff as well.
func TestCreate_ParentInRequest(t *testing.T) {
	repo := newMockRepo()
	repo.createFn = func(p *models.Person) error { return repository.ErrInRequest }
	svc := NewPersonService(repo)
	parent := 1
	_, err := svc.Create(&models.CreatePersonParams{Name: "Grandson", ParentID: &parent}, 1, "user")
	if !errors.Is(err, ErrInRequest) || err.Error() != "person in request" {
		t.Fatalf("err = %v, want ErrInRequest", err)
	}
}

// A parent whom the caller does not see is answered as one who does not exist,
// before anything else about him is told; staff see everyone.
func TestCreate_HiddenParentIsNotFound(t *testing.T) {
	repo := newMockRepo()
	other := 9
	repo.persons[3] = &models.Person{ID: 3, Name: "Hidden", Kind: "wife", Gender: "f", Access: "private", Status: "published", CreatedBy: &other}
	called := false
	repo.createFn = func(*models.Person) error { called = true; return nil }
	svc := NewPersonService(repo)
	for _, kind := range []string{"person", "wife"} {
		for _, parent := range []int{3, 404} {
			_, err := svc.Create(&models.CreatePersonParams{Name: "X", Kind: kind, ParentID: intp(parent)}, 1, "user")
			if !errors.Is(err, ErrParentNotFound) || err.Error() != "parent not found" {
				t.Errorf("%s under %d: err = %v", kind, parent, err)
			}
		}
	}
	if called {
		t.Fatal("repo.Create must not be called")
	}
	if _, err := svc.Create(&models.CreatePersonParams{Name: "X", ParentID: intp(3)}, 1, "staff"); err != nil {
		t.Fatalf("staff: %v", err)
	}
}

// ─── Update ──────────────────────────────────────────────────────────────────

// A new parent whom the editor does not see is one who does not exist, before
// anything about him is told; the parent kept as it is is not asked about.
func TestUpdate_HiddenNewParentIsNotFound(t *testing.T) {
	repo := newMockRepo()
	other := 9
	repo.persons[3] = &models.Person{ID: 3, Name: "Hidden", Kind: "wife", Gender: "f", Access: "private", Status: "published", CreatedBy: &other}
	repo.persons[4] = &models.Person{ID: 4, Name: "Mine", Kind: "person", Access: "private", Status: "published", CreatedBy: intp(1), ParentID: intp(3)}
	svc := NewPersonService(repo)
	for _, kind := range []string{"person", "wife"} {
		for _, parent := range []int{3, 404} {
			_, err := svc.Update(2, &models.UpdatePersonParams{ParentID: intp(parent), Kind: strp(kind)}, 1, "user")
			if !errors.Is(err, ErrParentNotFound) || err.Error() != "parent not found" {
				t.Errorf("%s under %d: err = %v", kind, parent, err)
			}
		}
	}
	if repo.updateCalls != 0 {
		t.Fatal("repo.Update must not be called")
	}
	if _, err := svc.Update(4, &models.UpdatePersonParams{Name: strp("N"), ParentID: intp(3)}, 1, "user"); err != nil {
		t.Fatalf("the same hidden parent: %v", err)
	}
	if _, err := svc.Update(2, &models.UpdatePersonParams{ParentID: intp(3)}, 1, "staff"); err != nil {
		t.Fatalf("staff: %v", err)
	}
}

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
	_, err := svc.Delete(1, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestDelete_NonOwnerDenied(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Delete(1, 999, "user")
	if err == nil || err.Error() != "not authorized to delete this person" {
		t.Fatalf("expected auth error, got %v", err)
	}
}

func TestDelete_AdminCanDelete(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Delete(1, 999, "admin")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestDelete_NotFound(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	_, err := svc.Delete(999, 1, "user")
	if err == nil || err.Error() != "person not found" {
		t.Fatalf("expected not found, got %v", err)
	}
}

func TestDelete_LiveRecordGoesToAModerator(t *testing.T) {
	for _, c := range []struct {
		role, access, status string
		requested            bool
	}{
		{"user", "public", "published", true},
		{"user", "public", "pending", false},
		{"user", "public", "rejected", false},
		{"user", "private", "published", false},
		{"staff", "public", "published", false},
		{"admin", "public", "published", false},
	} {
		repo := newMockRepo()
		repo.persons[1].Access, repo.persons[1].Status = c.access, c.status
		requested, err := NewPersonService(repo).Delete(1, 1, c.role)
		_, stays := repo.persons[1]
		if err != nil || requested != c.requested || stays != c.requested || (repo.deleteRequests[1] == 1) != c.requested {
			t.Errorf("%+v: requested=%v stays=%v err=%v", c, requested, stays, err)
		}
	}
}

func TestDelete_HidingFirstDoesNotHelp(t *testing.T) {
	repo := newMockRepo() // 2 is private
	repo.onceShown = map[int]bool{2: true}
	requested, err := NewPersonService(repo).Delete(2, 1, "user")
	if _, stays := repo.persons[2]; err != nil || !requested || !stays {
		t.Fatalf("requested=%v stays=%v err=%v", requested, stays, err)
	}
}

// Published between the read and the delete: the author still cannot delete it.
func TestDelete_PublishedMeanwhile(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].Access, repo.persons[1].Status = AccessPublic, StatusPending
	repo.beforeDelete = func() {
		live := *repo.persons[1]
		live.Status = StatusPublished
		repo.persons[1] = &live
	}
	requested, err := NewPersonService(repo).Delete(1, 1, "user")
	if _, stays := repo.persons[1]; err != nil || !requested || !stays {
		t.Fatalf("requested=%v stays=%v err=%v", requested, stays, err)
	}
}

func TestCancelDelete_OnlyByTheAuthor(t *testing.T) {
	repo := newMockRepo()
	repo.deleteRequests[1] = 1
	svc := NewPersonService(repo)
	if err := svc.CancelDelete(1, 999); err == nil || len(repo.deleteRequests) != 1 {
		t.Fatalf("a stranger cancelled: %v", err)
	}
	if err := svc.CancelDelete(1, 1); err != nil || len(repo.deleteRequests) != 0 {
		t.Fatalf("author: %v", err)
	}
}

// ─── Search ──────────────────────────────────────────────────────────────────

func TestSearch_ViewerMapping(t *testing.T) {
	for _, c := range []struct {
		uid  int
		role string
		want repository.Viewer
	}{
		{0, "", repository.PublicViewer()},
		{1, "user", repository.UserViewer(1)},
		{2, "admin", repository.AllViewer()},
		{3, "staff", repository.AllViewer()},
	} {
		repo := newMockRepo()
		svc := NewPersonService(repo)
		if _, _, err := svc.Search(repository.SearchParams{Q: "x"}, c.uid, c.role); err != nil {
			t.Fatal(err)
		}
		if repo.lastViewer != c.want {
			t.Fatalf("uid=%d role=%q: viewer %+v, want %+v", c.uid, c.role, repo.lastViewer, c.want)
		}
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
	p, err := svc.Create(&models.CreatePersonParams{Name: "T", Access: "public"}, 1, "user")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if p.Status != StatusPending {
		t.Fatalf("expected public create to be pending, got %s", p.Status)
	}
}

// Staff do not review themselves: what they add in public is published at
// once, as in the family panel.
func TestCreate_PublicByStaffIsPublished(t *testing.T) {
	for _, role := range []string{"staff", "admin"} {
		p, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "T", Access: "public"}, 2, role)
		if err != nil {
			t.Fatalf("%s: unexpected error: %v", role, err)
		}
		if p.Status != StatusPublished || p.Access != AccessPublic {
			t.Fatalf("%s: got %s/%s, want published/public", role, p.Status, p.Access)
		}
	}
}

func TestCreate_PrivateIsPublished(t *testing.T) {
	svc := NewPersonService(newMockRepo())
	p, err := svc.Create(&models.CreatePersonParams{Name: "T", Access: "private"}, 1, "user")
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
	if err := svc.Reject(1, time.Now(), nil); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if repo.persons[1].Status != StatusRejected {
		t.Fatalf("expected rejected, got %s", repo.persons[1].Status)
	}
}

// ─── kind / alt_name / sort_order ────────────────────────────────────────────

func strp(s string) *string { return &s }
func intp(i int) *int       { return &i }

func TestCreate_WifeWithoutParent(t *testing.T) {
	repo := newMockRepo()
	called := false
	repo.createFn = func(*models.Person) error { called = true; return nil }
	_, err := NewPersonService(repo).Create(&models.CreatePersonParams{Name: "W", Kind: "wife"}, 1, "user")
	if err == nil || err.Error() != "wife must have a parent" {
		t.Fatalf("got %v", err)
	}
	if called {
		t.Fatal("repo.Create must not be called")
	}
}

func TestCreate_WifeUnderWife(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "W1", Kind: "wife", ParentID: intp(1), CreatedBy: intp(1)}
	_, err := NewPersonService(repo).Create(&models.CreatePersonParams{Name: "W2", Kind: "wife", ParentID: intp(3)}, 1, "user")
	if err == nil || err.Error() != "parent cannot be a wife" {
		t.Fatalf("got %v", err)
	}
}

func TestCreate_WifeUnderPerson_OK(t *testing.T) {
	p, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "W", Kind: "wife", ParentID: intp(1)}, 1, "user")
	if err != nil || p.Kind != "wife" {
		t.Fatalf("got %v %v", p, err)
	}
}

func TestCreate_DefaultKindIsPerson(t *testing.T) {
	p, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "X"}, 1, "user")
	if err != nil || p.Kind != "person" {
		t.Fatalf("got %v %v", p, err)
	}
}

func TestUpdate_ToWife_WithWifeChildren(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "W", Kind: "wife", ParentID: intp(2)}
	_, err := NewPersonService(repo).Update(2, &models.UpdatePersonParams{Kind: strp("wife"), ParentID: intp(1)}, 1, "user")
	if err == nil || err.Error() != "wife cannot have wives" {
		t.Fatalf("got %v", err)
	}
}

func TestCreate_InvalidKind(t *testing.T) {
	_, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "X", Kind: "husband"}, 1, "user")
	if err == nil || err.Error() != "invalid kind" {
		t.Fatalf("got %v", err)
	}
}

func TestCreate_AltNameTooLong(t *testing.T) {
	long := strings.Repeat("ұ", 256)
	_, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "X", AltName: &long}, 1, "user")
	if err == nil || err.Error() != "alt_name too long" {
		t.Fatalf("got %v", err)
	}
}

func TestCreate_EmptyAltNameBecomesNil(t *testing.T) {
	p, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "X", AltName: strp("  ")}, 1, "user")
	if err != nil || p.AltName != nil {
		t.Fatalf("got %v %v", p, err)
	}
}

func TestUpdate_ParentChange_ResetsSortOrder(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "C", Access: "private", Status: "published", Kind: "person", ParentID: intp(1), SortOrder: intp(3), CreatedBy: intp(1)}
	svc := NewPersonService(repo)
	p, err := svc.Update(3, &models.UpdatePersonParams{ParentID: intp(2)}, 1, "user")
	if err != nil || p.SortOrder != nil {
		t.Fatalf("expected nil sort order, got %v %v", p.SortOrder, err)
	}
	repo.persons[3].SortOrder = intp(3)
	p, err = svc.Update(3, &models.UpdatePersonParams{ParentID: intp(2)}, 1, "user")
	if err != nil || p.SortOrder == nil || *p.SortOrder != 3 {
		t.Fatalf("same parent must keep sort order, got %v %v", p.SortOrder, err)
	}
}

func TestUpdate_KindAndAltName_KeepStatus(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "C", Access: "public", Status: "published", ParentID: intp(1), CreatedBy: intp(1)}
	p, err := NewPersonService(repo).Update(3, &models.UpdatePersonParams{Kind: strp("wife"), AltName: strp("Alt")}, 1, "user")
	if err != nil || p.Status != "published" || p.Kind != "wife" || p.AltName == nil || *p.AltName != "Alt" {
		t.Fatalf("got %+v %v", p, err)
	}
}

// ─── ReorderChildren ─────────────────────────────────────────────────────────

func reorderRepo() *mockPersonRepo {
	m := newMockRepo() // person 1 created by user 1
	parent := 1
	other := 99
	for _, id := range []int{5, 6, 7} {
		m.persons[id] = &models.Person{ID: id, Name: "c", ParentID: &parent, Access: "public", Status: "published", CreatedBy: &other}
	}
	m.persons[8] = &models.Person{ID: 8, Name: "hidden", ParentID: &parent, Access: "private", Status: "published", CreatedBy: &other}
	return m
}

func TestReorder_ParentNotFound(t *testing.T) {
	m := reorderRepo()
	_, err := NewPersonService(m).ReorderChildren(404, []int{5}, 1, "user")
	if err == nil || err.Error() != "person not found" {
		t.Fatalf("got %v", err)
	}
}

func TestReorder_NotEditor(t *testing.T) {
	m := reorderRepo()
	_, err := NewPersonService(m).ReorderChildren(1, []int{5}, 42, "user")
	if err == nil || err.Error() != "not authorized to edit this person" {
		t.Fatalf("got %v", err)
	}
	if len(m.orderCalls) != 0 {
		t.Fatal("SetChildOrder must not be called")
	}
}

func TestReorder_ForeignId(t *testing.T) {
	m := reorderRepo()
	for _, ids := range [][]int{{5, 999}, {8}} { // unknown, and hidden
		_, err := NewPersonService(m).ReorderChildren(1, ids, 1, "user")
		if err == nil || err.Error() != "invalid child order" {
			t.Fatalf("ids %v: got %v", ids, err)
		}
	}
	if len(m.orderCalls) != 0 {
		t.Fatal("SetChildOrder must not be called")
	}
}

func TestReorder_DuplicateId(t *testing.T) {
	m := reorderRepo()
	_, err := NewPersonService(m).ReorderChildren(1, []int{5, 5}, 1, "user")
	if err == nil || err.Error() != "invalid child order" {
		t.Fatalf("got %v", err)
	}
	if len(m.orderCalls) != 0 {
		t.Fatal("SetChildOrder must not be called")
	}
}

func TestReorder_HiddenChildUntouched(t *testing.T) {
	m := reorderRepo()
	if _, err := NewPersonService(m).ReorderChildren(1, []int{7, 5}, 1, "user"); err != nil {
		t.Fatal(err)
	}
	if len(m.orderCalls) != 1 {
		t.Fatalf("calls: %d", len(m.orderCalls))
	}
	c := m.orderCalls[0]
	if c.parent != 1 || len(c.ordered) != 2 || c.ordered[0] != 7 || c.ordered[1] != 5 ||
		len(c.cleared) != 1 || c.cleared[0] != 6 {
		t.Fatalf("unexpected call %+v", c)
	}
}

func TestReorder_EmptyClearsAllVisible(t *testing.T) {
	m := reorderRepo()
	if _, err := NewPersonService(m).ReorderChildren(1, nil, 1, "user"); err != nil {
		t.Fatal(err)
	}
	c := m.orderCalls[0]
	if len(c.ordered) != 0 || len(c.cleared) != 3 {
		t.Fatalf("unexpected call %+v", c)
	}
}

func TestReorder_AdminSeesAll(t *testing.T) {
	m := reorderRepo()
	if _, err := NewPersonService(m).ReorderChildren(1, []int{8, 5}, 999, "admin"); err != nil {
		t.Fatal(err)
	}
	if m.childrenUserCal != 0 || m.childrenCalls == 0 {
		t.Fatalf("admin must use GetChildren (user=%d admin=%d)", m.childrenUserCal, m.childrenCalls)
	}
	c := m.orderCalls[0]
	if len(c.cleared) != 2 {
		t.Fatalf("cleared %v", c.cleared)
	}
}

func TestReorder_DoesNotTouchStatus(t *testing.T) {
	m := reorderRepo()
	if _, err := NewPersonService(m).ReorderChildren(1, []int{7, 5}, 1, "user"); err != nil {
		t.Fatal(err)
	}
	if m.updateCalls != 0 || m.publishCalls != 0 {
		t.Fatalf("update=%d publish=%d", m.updateCalls, m.publishCalls)
	}
}

func TestDelete_HusbandWithWivesBlocked(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].Kind = "person"
	uid := 1
	pid := 1
	// the deleter's own private wife is visible to them and blocks deletion
	repo.persons[20] = &models.Person{ID: 20, Name: "Wife", ParentID: &pid, Kind: "wife", Access: "private", Status: "published", CreatedBy: &uid}
	svc := NewPersonService(repo)
	_, err := svc.Delete(1, 1, "user")
	if !errors.Is(err, ErrHasWives) {
		t.Fatalf("want ErrHasWives, got %v", err)
	}
	if _, ok := repo.persons[1]; !ok {
		t.Fatal("person must not be deleted")
	}
}

// A wife the deleter cannot see (another user's private record) must not block
// the delete or reveal that she exists; she is detached like any child.
func TestDelete_HiddenWifeDoesNotBlockOrLeak(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].Kind = "person"
	other := 2
	pid := 1
	repo.persons[20] = &models.Person{ID: 20, Name: "Wife", ParentID: &pid, Kind: "wife", Access: "private", Status: "published", CreatedBy: &other}
	if _, err := NewPersonService(repo).Delete(1, 1, "user"); err != nil {
		t.Fatalf("hidden wife must not block: %v", err)
	}
}

func TestDelete_AdminBlockedByAnyWife(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].Kind = "person"
	other := 2
	pid := 1
	repo.persons[20] = &models.Person{ID: 20, Name: "Wife", ParentID: &pid, Kind: "wife", Access: "private", Status: "published", CreatedBy: &other}
	if _, err := NewPersonService(repo).Delete(1, 99, "admin"); !errors.Is(err, ErrHasWives) {
		t.Fatalf("admin sees all wives, want ErrHasWives, got %v", err)
	}
}

func TestDelete_HusbandWithOnlyChildrenAllowed(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].Kind = "person"
	uid := 1
	pid := 1
	repo.persons[21] = &models.Person{ID: 21, Name: "Kid", ParentID: &pid, Kind: "person", Access: "public", Status: "published", CreatedBy: &uid}
	svc := NewPersonService(repo)
	if _, err := svc.Delete(1, 1, "user"); err != nil {
		t.Fatalf("unexpected: %v", err)
	}
}

func TestDelete_WifeWithChildrenAllowed(t *testing.T) {
	repo := newMockRepo()
	uid := 1
	repo.persons[22] = &models.Person{ID: 22, Name: "Wife", Kind: "wife", Access: "public", Status: "published", CreatedBy: &uid}
	wid := 22
	repo.persons[23] = &models.Person{ID: 23, Name: "Son", ParentID: &wid, Kind: "person", Access: "public", Status: "published", CreatedBy: &uid}
	svc := NewPersonService(repo)
	if _, err := svc.Delete(22, 1, "user"); err != nil {
		t.Fatalf("unexpected: %v", err)
	}
}

func TestDelete_UnauthorizedBeforeWivesCheck(t *testing.T) {
	repo := newMockRepo()
	uid := 1
	pid := 1
	repo.persons[20] = &models.Person{ID: 20, Name: "Wife", ParentID: &pid, Kind: "wife", Access: "private", Status: "published", CreatedBy: &uid}
	_, err := NewPersonService(repo).Delete(1, 999, "user")
	if errors.Is(err, ErrHasWives) || err == nil {
		t.Fatalf("non-owner must get auth error, got %v", err)
	}
}

// ─── gender ──────────────────────────────────────────────────────────────────

func TestCreate_GenderDefaultsToMale(t *testing.T) {
	p, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "X"}, 1, "user")
	if err != nil || p.Gender != "m" {
		t.Fatalf("got %+v %v", p, err)
	}
}

func TestCreate_GenderFemaleKept(t *testing.T) {
	p, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "X", Gender: "f"}, 1, "user")
	if err != nil || p.Gender != "f" {
		t.Fatalf("got %+v %v", p, err)
	}
}

func TestCreate_WifeIsAlwaysFemale(t *testing.T) {
	p, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "W", Kind: "wife", ParentID: intp(1)}, 1, "user")
	if err != nil || p.Gender != "f" {
		t.Fatalf("got %+v %v", p, err)
	}
}

func TestCreate_WifeMaleRejected(t *testing.T) {
	_, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "W", Kind: "wife", ParentID: intp(1), Gender: "m"}, 1, "user")
	if err == nil || err.Error() != "wife must be female" {
		t.Fatalf("got %v", err)
	}
}

func TestCreate_InvalidGender(t *testing.T) {
	_, err := NewPersonService(newMockRepo()).Create(&models.CreatePersonParams{Name: "X", Gender: "x"}, 1, "user")
	if err == nil || err.Error() != "invalid gender" {
		t.Fatalf("got %v", err)
	}
}

func TestUpdate_GenderFromRequestOrKept(t *testing.T) {
	repo := newMockRepo()
	svc := NewPersonService(repo)
	p, err := svc.Update(2, &models.UpdatePersonParams{Gender: strp("f")}, 1, "admin")
	if err != nil || p.Gender != "f" {
		t.Fatalf("got %+v %v", p, err)
	}
	p, err = svc.Update(2, &models.UpdatePersonParams{Name: strp("N")}, 1, "admin")
	if err != nil || p.Gender != "f" {
		t.Fatalf("gender must be kept, got %+v %v", p, err)
	}
}

func TestUpdate_InvalidGender(t *testing.T) {
	_, err := NewPersonService(newMockRepo()).Update(2, &models.UpdatePersonParams{Gender: strp("z")}, 1, "admin")
	if err == nil || err.Error() != "invalid gender" {
		t.Fatalf("got %v", err)
	}
}

func TestUpdate_ToWifeBecomesFemale(t *testing.T) {
	p, err := NewPersonService(newMockRepo()).Update(2, &models.UpdatePersonParams{Kind: strp("wife"), ParentID: intp(1)}, 1, "admin")
	if err != nil || p.Gender != "f" {
		t.Fatalf("got %+v %v", p, err)
	}
}

func TestUpdate_WifeMaleRejected(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "W", Kind: "wife", Gender: "f", ParentID: intp(1), Access: "private", Status: "published", CreatedBy: intp(1)}
	_, err := NewPersonService(repo).Update(3, &models.UpdatePersonParams{Gender: strp("m")}, 1, "admin")
	if err == nil || err.Error() != "wife must be female" {
		t.Fatalf("got %v", err)
	}
}

func TestUpdate_WifeToPersonResetsToMale(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "W", Kind: "wife", Gender: "f", ParentID: intp(1), Access: "private", Status: "published", CreatedBy: intp(1)}
	svc := NewPersonService(repo)
	p, err := svc.Update(3, &models.UpdatePersonParams{Kind: strp("person")}, 1, "admin")
	if err != nil || p.Gender != "m" {
		t.Fatalf("got %+v %v", p, err)
	}
	repo.persons[3] = &models.Person{ID: 3, Name: "W", Kind: "wife", Gender: "f", ParentID: intp(1), Access: "private", Status: "published", CreatedBy: intp(1)}
	p, err = svc.Update(3, &models.UpdatePersonParams{Kind: strp("person"), Gender: strp("f")}, 1, "admin")
	if err != nil || p.Gender != "f" {
		t.Fatalf("explicit f must win, got %+v %v", p, err)
	}
}

func TestUpdate_HusbandCannotBecomeFemale(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "W", Kind: "wife", Gender: "f", ParentID: intp(2), Access: "private", Status: "published", CreatedBy: intp(1)}
	_, err := NewPersonService(repo).Update(2, &models.UpdatePersonParams{Gender: strp("f")}, 1, "admin")
	if err == nil || err.Error() != "husband must be male" {
		t.Fatalf("got %v", err)
	}
	if repo.persons[2].Gender == "f" {
		t.Fatal("must not be saved as female")
	}
}

func TestUpdate_FemaleWithoutWivesAllowed(t *testing.T) {
	repo := newMockRepo()
	repo.persons[3] = &models.Person{ID: 3, Name: "C", Kind: "person", Gender: "m", ParentID: intp(2), Access: "private", Status: "published", CreatedBy: intp(1)}
	p, err := NewPersonService(repo).Update(2, &models.UpdatePersonParams{Gender: strp("f")}, 1, "admin")
	if err != nil || p.Gender != "f" {
		t.Fatalf("got %+v %v", p, err)
	}
}

func TestUpdate_ExistingFemaleWithWivesNotLockedOut(t *testing.T) {
	repo := newMockRepo()
	repo.persons[2].Gender = "f"
	repo.persons[3] = &models.Person{ID: 3, Name: "W", Kind: "wife", Gender: "f", ParentID: intp(2), Access: "private", Status: "published", CreatedBy: intp(1)}
	p, err := NewPersonService(repo).Update(2, &models.UpdatePersonParams{Name: strp("N")}, 1, "admin")
	if err != nil || p.Name != "N" {
		t.Fatalf("got %+v %v", p, err)
	}
	if _, err := NewPersonService(repo).Update(2, &models.UpdatePersonParams{Gender: strp("f")}, 1, "admin"); err != nil {
		t.Fatalf("re-sending f must not be blocked: %v", err)
	}
}

func TestCreate_WifeUnderFemaleRejected(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].Gender = "f"
	_, err := NewPersonService(repo).Create(&models.CreatePersonParams{Name: "W", Kind: "wife", ParentID: intp(1)}, 1, "user")
	if err == nil || err.Error() != "wife's parent must be male" {
		t.Fatalf("got %v", err)
	}
}

func TestUpdate_WifeUnderFemaleRejected(t *testing.T) {
	repo := newMockRepo()
	repo.persons[1].Gender = "f"
	_, err := NewPersonService(repo).Update(2, &models.UpdatePersonParams{Kind: strp("wife"), ParentID: intp(1)}, 1, "admin")
	if err == nil || err.Error() != "wife's parent must be male" {
		t.Fatalf("got %v", err)
	}
}

func TestUpdate_InRequestIsPassedThrough(t *testing.T) {
	repo := newMockRepo()
	repo.inRequest = map[int]bool{1: true}
	svc := NewPersonService(repo)
	name := "Updated"
	_, err := svc.Update(1, &models.UpdatePersonParams{Name: &name}, 1, "user")
	if !errors.Is(err, repository.ErrInRequest) {
		t.Fatalf("want ErrInRequest, got %v", err)
	}
	if p, err := svc.Get(1, 1, "user"); err != nil || !p.InRequest {
		t.Fatalf("Get: in_request = %v (%v), want true", p != nil && p.InRequest, err)
	}
}

// request_mine tells whose the open request is, only to those who may edit,
// and never more than «yours» or «not yours».
func TestGet_RequestMine(t *testing.T) {
	// The mock hands out its own records, which Get fills in: a new one each time.
	repoWith := func(status string, author int) *mockPersonRepo {
		repo := newMockRepo()
		repo.persons[1].Status = status
		repo.inRequest = map[int]bool{1: true}
		repo.requestAuthor = map[int]int{1: author}
		repo.editors[[2]int{1, 3}] = true
		return repo
	}
	cases := []struct {
		name     string
		author   int
		user     int
		role     string
		in, mine bool
	}{
		{"author", 1, 1, "user", true, true},
		{"editor who is the author", 3, 3, "user", true, true},
		{"creator who is not the author", 3, 1, "user", true, false},
		{"staff", 1, 9, "staff", true, false},
	}
	for _, c := range cases {
		p, err := NewPersonService(repoWith("pending", c.author)).Get(1, c.user, c.role)
		if err != nil || p.InRequest != c.in || p.RequestMine != c.mine {
			t.Errorf("%s: in_request %v, request_mine %v (%v); want %v, %v", c.name, p != nil && p.InRequest, p != nil && p.RequestMine, err, c.in, c.mine)
		}
	}
	// A stranger does not see a pending record at all, and learns nothing of a
	// request about a record they see.
	if _, err := NewPersonService(repoWith("pending", 5)).Get(1, 5, "user"); err == nil {
		t.Error("stranger: got a pending record")
	}
	if p, err := NewPersonService(repoWith("published", 5)).Get(1, 5, "user"); err != nil || p.InRequest || p.RequestMine {
		t.Errorf("stranger: in_request %v, request_mine %v (%v)", p != nil && p.InRequest, p != nil && p.RequestMine, err)
	}
}

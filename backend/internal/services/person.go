package services

import (
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"family-tree/internal/models"
	"family-tree/internal/repository"
)

// PersonRepository defines the data-access contract for the Person aggregate.
type PersonRepository interface {
	Create(person *models.Person, v repository.Viewer) error
	GetByID(id int) (*models.Person, error)
	Update(person *models.Person, by repository.Editor) error
	Delete(id int) error
	DeleteUnpublished(id int) error
	WasShown(id int) (bool, error)
	RequestDelete(id, userID int) error
	CancelDelete(id int) error
	HasDeleteRequest(id int) (bool, error)
	InOpenRequest(id int) (bool, error)
	InOwnRequest(id, userID int) (bool, error)
	GetDeletions(limit int) ([]models.DeletionItem, error)
	ApproveDelete(id int, version time.Time, children int) error
	RefuseDelete(id int, version time.Time, note *string) error
	SearchV2(p repository.SearchParams, v repository.Viewer) ([]models.SearchResult, bool, error)
	GetChildren(parentID int) ([]models.Person, error)
	GetChildrenForUser(parentID, userID int) ([]models.Person, error)
	SetChildOrder(parentID int, ordered []int, cleared []int) error
	GetRootsPublic() ([]models.Person, error)
	GetRootsForUser(userID int) ([]models.Person, error)
	GetAllPublic() ([]models.Person, error)
	GetAllForUser(userID int) ([]models.Person, error)
	GetRecent(limit int) ([]models.Person, error)
	GetPending(limit int) ([]models.PendingItem, error)
	GetEdits(limit int) ([]models.EditItem, error)
	GetEditSnapshot(id int) (*models.PersonSnapshot, error)
	GetModerationNote(id int) (*models.ModerationNote, error)
	ModerationCounts() (models.ModerationCounts, error)
	PublicStats() (models.PublicStats, error)
	Publish(id int, version time.Time) error
	Reject(id int, version time.Time, note *string) error
	Ancestries(ids []int) (map[int][]int, error)
	AcceptEdit(id int, version time.Time) error
	RevertEdit(person *models.Person, version time.Time, note *string) error
	IsEditor(personID, userID int) (bool, error)
	CanAccess(personID, userID int) (bool, error)
	Counts(id int, v repository.Viewer) (children, descendants int, err error)
	HasVisibleChildren(id int, v repository.Viewer) (bool, error)
}

// UserRepository defines the data-access contract for the User aggregate.
type UserRepository interface {
	Create(user *models.User) error
	GetByEmail(email string) (*models.User, error)
	GetByID(id int) (*models.User, error)
	Update(user *models.User) error
	Delete(id int) error
}

// PersonService encapsulates business logic for person CRUD with access control.
type PersonService struct {
	repo PersonRepository
}

func NewPersonService(repo PersonRepository) *PersonService {
	return &PersonService{repo: repo}
}

const (
	AccessPublic  = "public"
	AccessPrivate = "private"

	StatusPending   = "pending"
	StatusPublished = "published"
	StatusRejected  = "rejected"

	KindPerson = "person"
	KindWife   = "wife"

	maxAltNameLen = 255

	maxUpdateAttempts = 3
)

// Get retrieves a person, enforcing access control.
func (s *PersonService) Get(id, userID int, role string) (*models.Person, error) {
	person, err := s.repo.GetByID(id)
	if err != nil {
		return nil, errors.New("person not found")
	}

	if !s.sees(person, userID, role) {
		return nil, errors.New("access denied")
	}

	s.applyCounts(person, userID, role)
	if userID > 0 && s.canEdit(person, userID, role) {
		// A failed read only hides the note; the record itself is fine.
		person.ModerationNote, _ = s.repo.GetModerationNote(person.ID)
		person.DeletionRequested, _ = s.repo.HasDeleteRequest(person.ID)
		person.InRequest, _ = s.repo.InOpenRequest(person.ID)
		if person.InRequest {
			person.RequestMine, _ = s.repo.InOwnRequest(person.ID, userID)
		}
		if !isStaff(role) {
			person.DeleteNeedsReview, _ = s.repo.WasShown(person.ID)
		}
	}

	return person, nil
}

// maxAncestors bounds one response of Ancestors, far more generations than a
// shejire has; a longer chain is continued by asking from the last parent. A
// loop in the parent links ends the walk on its own (seen).
const maxAncestors = 1000

// AncestorStop is where a chain of ancestors broke off: the first ancestor the
// caller may not get, with the error Get gave for it.
type AncestorStop struct {
	ID  int
	Err error
}

// Ancestors returns the person and then each parent in turn, as Get gives
// them (the same access rule, the same fields), so a client needs one request
// instead of one per generation. The person itself failing is the error, as
// in Get. An ancestor that fails ends the chain: it is reported in stop and
// nothing above it is returned, as the client would have stopped there too.
func (s *PersonService) Ancestors(id, userID int, role string) (chain []*models.Person, stop *AncestorStop, err error) {
	person, err := s.Get(id, userID, role)
	if err != nil {
		return nil, nil, err
	}
	chain = []*models.Person{person}
	seen := map[int]bool{person.ID: true}
	for parent := person.ParentID; parent != nil && len(chain) < maxAncestors; {
		pid := *parent
		if seen[pid] {
			break
		}
		seen[pid] = true
		p, err := s.Get(pid, userID, role)
		if err != nil {
			return chain, &AncestorStop{ID: pid, Err: err}, nil
		}
		chain = append(chain, p)
		parent = p.ParentID
	}
	return chain, nil, nil
}

// sees: everyone sees a public published person; others only their creator,
// editors and staff.
func (s *PersonService) sees(person *models.Person, userID int, role string) bool {
	if person.Access == AccessPublic && person.Status == StatusPublished {
		return true
	}
	if userID == 0 {
		return false
	}
	if isStaff(role) {
		return true
	}
	canAccess, _ := s.repo.CanAccess(person.ID, userID)
	return canAccess
}

// Create creates a new person owned by the given user.
// Public-intended persons of ordinary users enter moderation (pending); staff do
// not review themselves, so theirs are published at once, as in the family
// panel. Private persons — owner-only regardless — are published immediately
// and never queued. A parent
// whom the caller does not see is one who does not exist (ErrParentNotFound);
// under somebody new of an open request nobody is created (ErrInRequest).
func (s *PersonService) Create(req *models.CreatePersonParams, userID int, role string) (*models.Person, error) {
	// First: the checks of a wife below must tell nothing of a hidden parent.
	if req.ParentID != nil {
		parent, err := s.repo.GetByID(*req.ParentID)
		if err != nil || !s.sees(parent, userID, role) {
			return nil, ErrParentNotFound
		}
	}

	access := AccessPrivate
	if req.Access != "" {
		access = req.Access
	}

	status := StatusPublished
	if access == AccessPublic && !isStaff(role) {
		status = StatusPending
	}

	kind := req.Kind
	if kind == "" {
		kind = KindPerson
	}
	altName, err := normalizeAltName(req.AltName)
	if err != nil {
		return nil, err
	}
	if err := s.validateKind(0, kind, req.ParentID); err != nil {
		return nil, err
	}
	gender, err := resolveGender(kind, req.Gender, "")
	if err != nil {
		return nil, err
	}

	person := &models.Person{
		Name:        req.Name,
		ParentID:    req.ParentID,
		Reference:   req.Reference,
		Designation: req.Designation,
		History:     req.History,
		Access:      access,
		Status:      status,
		Kind:        kind,
		Gender:      gender,
		AltName:     altName,
		CreatedBy:   &userID,
	}

	if err := s.repo.Create(person, repository.ViewerFor(userID, role)); err != nil {
		if errors.Is(err, ErrInRequest) || errors.Is(err, ErrParentNotFound) {
			return nil, err
		}
		return nil, errors.New("failed to create person")
	}

	return person, nil
}

// Update applies a partial update, enforcing ownership/editor checks.
// When a non-admin changes visibility, moderation status is re-derived so
// public content is always (re)reviewed and private content is auto-published.
// A rejected record goes back to the queue when it is saved. An edit of
// a published record is visible at once; the repository keeps the old version
// for the moderators.
func (s *PersonService) Update(id int, req *models.UpdatePersonParams, userID int, role string) (*models.Person, error) {
	for attempt := 1; ; attempt++ {
		person, err := s.updateOnce(id, req, userID, role)
		if !errors.Is(err, ErrPersonChanged) {
			return person, err
		}
		if attempt == maxUpdateAttempts {
			return nil, errors.New("failed to update person")
		}
	}
}

// updateOnce reads the person, applies the request and saves. It returns
// ErrPersonChanged when someone else saved the record in between.
func (s *PersonService) updateOnce(id int, req *models.UpdatePersonParams, userID int, role string) (*models.Person, error) {
	person, err := s.repo.GetByID(id)
	if err != nil {
		return nil, errors.New("person not found")
	}

	if !s.canEdit(person, userID, role) {
		return nil, errors.New("not authorized to edit this person")
	}

	oldAccess := person.Access
	oldParent := person.ParentID
	oldKind := person.Kind

	if req.Name != nil {
		person.Name = *req.Name
	}
	if req.ParentID != nil && !sameParent(oldParent, req.ParentID) {
		// First: the checks below must tell nothing of a hidden new parent.
		parent, err := s.repo.GetByID(*req.ParentID)
		if err != nil || !s.sees(parent, userID, role) {
			return nil, ErrParentNotFound
		}
		person.ParentID = req.ParentID
	}
	if req.Reference != nil {
		person.Reference = req.Reference
	}
	if req.Designation != nil {
		person.Designation = req.Designation
	}
	if req.History != nil {
		person.History = req.History
	}
	if req.Access != nil {
		person.Access = *req.Access
	}

	if req.Kind != nil {
		person.Kind = *req.Kind
	}
	if person.Kind == "" {
		person.Kind = KindPerson
	}
	if req.AltName != nil {
		altName, err := normalizeAltName(req.AltName)
		if err != nil {
			return nil, err
		}
		person.AltName = altName
	}
	if err := s.validateKind(person.ID, person.Kind, person.ParentID); err != nil {
		return nil, err
	}
	explicitGender := ""
	if req.Gender != nil {
		explicitGender = *req.Gender
		if explicitGender == "" {
			return nil, errors.New("invalid gender")
		}
	}
	prevGender := person.Gender
	if oldKind == KindWife && person.Kind != KindWife && explicitGender == "" {
		prevGender = "m" // a former wife is no longer implicitly female
	}
	gender, err := resolveGender(person.Kind, explicitGender, prevGender)
	if err != nil {
		return nil, err
	}
	if gender == "f" && person.Kind != KindWife && (person.Gender != "f" || oldKind == KindWife) {
		has, err := s.hasWives(person.ID)
		if err != nil {
			return nil, errors.New("failed to update person")
		}
		if has {
			return nil, errors.New("husband must be male")
		}
	}
	person.Gender = gender
	if !sameParent(oldParent, person.ParentID) {
		person.SortOrder = nil
	}

	switch {
	case person.Access != AccessPublic:
		person.Status = StatusPublished // only its own people see it: nothing to review
	case person.Status == StatusRejected:
		person.Status = StatusPending // corrected: back to the queue
	case person.Access != oldAccess && !isStaff(role):
		person.Status = StatusPending
	}

	if err := s.repo.Update(person, repository.Editor{UserID: userID, Staff: isStaff(role)}); err != nil {
		if errors.Is(err, ErrPersonChanged) || errors.Is(err, repository.ErrParentCycle) || errors.Is(err, repository.ErrInRequest) ||
			errors.Is(err, ErrParentNotFound) {
			return nil, err
		}
		return nil, errors.New("failed to update person")
	}

	s.applyCounts(person, userID, role)
	return person, nil
}

// applyCounts sets children_count, descendants_count and has_children by the
// caller's visibility. Fails closed: on error the counts stay nil and
// has_children is false.
func (s *PersonService) applyCounts(person *models.Person, userID int, role string) {
	person.HasChildren = false
	person.ChildrenCount = nil
	person.DescendantsCount = nil
	v := repository.ViewerFor(userID, role)
	children, descendants, err := s.repo.Counts(person.ID, v)
	if err != nil {
		return
	}
	has, err := s.repo.HasVisibleChildren(person.ID, v)
	if err != nil {
		return
	}
	person.ChildrenCount = &children
	person.DescendantsCount = &descendants
	person.HasChildren = has
}

func sameParent(a, b *int) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

// normalizeAltName trims, maps empty to nil and enforces the length limit.
func normalizeAltName(v *string) (*string, error) {
	if v == nil {
		return nil, nil
	}
	t := strings.TrimSpace(*v)
	if t == "" {
		return nil, nil
	}
	if utf8.RuneCountInString(t) > maxAltNameLen {
		return nil, errors.New("alt_name too long")
	}
	return &t, nil
}

// resolveGender derives the stored gender. requested is what the client sent
// ("" = not sent); prev is the current value for updates ("" = none).
// Wives are always female; a client asking for a male wife gets an error.
func resolveGender(kind, requested, prev string) (string, error) {
	if requested != "" && requested != "m" && requested != "f" {
		return "", errors.New("invalid gender")
	}
	if kind == KindWife {
		if requested == "m" {
			return "", errors.New("wife must be female")
		}
		return "f", nil
	}
	if requested != "" {
		return requested, nil
	}
	if prev != "" {
		return prev, nil
	}
	return "m", nil
}

// validateKind checks kind/parent consistency. id is 0 for a new person.
func (s *PersonService) validateKind(id int, kind string, parentID *int) error {
	if kind != KindPerson && kind != KindWife {
		return errors.New("invalid kind")
	}
	if kind != KindWife {
		return nil
	}
	if parentID == nil {
		return errors.New("wife must have a parent")
	}
	parent, err := s.repo.GetByID(*parentID)
	if err != nil {
		return errors.New("parent not found")
	}
	if parent.Kind == KindWife {
		return errors.New("parent cannot be a wife")
	}
	if parent.Gender == "f" {
		return errors.New("wife's parent must be male")
	}
	if id != 0 {
		children, err := s.repo.GetChildren(id)
		if err == nil {
			for _, c := range children {
				if c.Kind == KindWife {
					return errors.New("wife cannot have wives")
				}
			}
		}
	}
	return nil
}

// ErrHasWives is returned by Delete when the person still has wife records
// visible to the caller.
var ErrHasWives = repository.ErrHasWives

// Delete removes a person, enforcing ownership check. A husband (kind
// "person") with visible wives cannot be deleted. A record that everyone sees,
// or saw before it was hidden, is not deleted by its author but put before the
// moderators: requested is true then.
func (s *PersonService) Delete(id, userID int, role string) (requested bool, err error) {
	for attempt := 0; attempt < 3; attempt++ {
		requested, err = s.deleteOnce(id, userID, role)
		if !errors.Is(err, ErrPersonChanged) {
			return requested, err
		}
	}
	return false, errors.New("failed to delete person")
}

func (s *PersonService) deleteOnce(id, userID int, role string) (requested bool, err error) {
	person, err := s.ownPerson(id, userID, role)
	if err != nil {
		return false, err
	}

	if person.Kind == KindPerson {
		// Only wives the caller can see block the delete: a wife hidden from
		// them (someone else's private record) must neither block it nor
		// reveal that she exists. She is detached like any other child.
		children, err := s.GetChildren(id, userID, role)
		if err != nil {
			return false, errors.New("failed to delete person")
		}
		for _, c := range children {
			if c.Kind == KindWife {
				return false, ErrHasWives
			}
		}
	}

	if isStaff(role) {
		err = s.repo.Delete(id)
	} else if requested, err = s.repo.WasShown(id); err == nil {
		if requested {
			err = s.repo.RequestDelete(id, userID)
		} else {
			err = s.repo.DeleteUnpublished(id)
		}
	}
	if err != nil {
		if errors.Is(err, ErrPersonChanged) || errors.Is(err, repository.ErrInRequest) {
			return false, err
		}
		return false, errors.New("failed to delete person")
	}
	return requested, nil
}

// ownPerson reads a person that the caller may delete.
func (s *PersonService) ownPerson(id, userID int, role string) (*models.Person, error) {
	person, err := s.repo.GetByID(id)
	if err != nil {
		return nil, errors.New("person not found")
	}
	if person.CreatedBy == nil || (*person.CreatedBy != userID && role != "admin") {
		return nil, errors.New("not authorized to delete this person")
	}
	return person, nil
}

// CancelDelete withdraws the author's own request to delete. A moderator
// answers it instead, so that the author learns of it.
func (s *PersonService) CancelDelete(id, userID int) error {
	if _, err := s.ownPerson(id, userID, ""); err != nil {
		return err
	}
	if err := s.repo.CancelDelete(id); err != nil {
		return errors.New("failed to cancel the request")
	}
	return nil
}

// Search finds persons matching the params, respecting access control. The
// bool reports that the candidate cap was hit (results may be incomplete).
func (s *PersonService) Search(p repository.SearchParams, userID int, role string) ([]models.SearchResult, bool, error) {
	return s.repo.SearchV2(p, repository.ViewerFor(userID, role))
}

// GetChildren returns children of a person, enforcing access control for non-admins.
func (s *PersonService) GetChildren(parentID, userID int, role string) ([]models.Person, error) {
	if role == "admin" || role == "staff" {
		return s.repo.GetChildren(parentID)
	}
	return s.repo.GetChildrenForUser(parentID, userID)
}

// ReorderChildren sets the manual birth order of the children visible to the
// caller. ids must be a duplicate-free subset of those visible children; the
// remaining visible children get their order cleared. Children the caller
// cannot see are never touched, and status is never changed.
func (s *PersonService) ReorderChildren(parentID int, ids []int, userID int, role string) ([]models.Person, error) {
	parent, err := s.repo.GetByID(parentID)
	if err != nil {
		return nil, errors.New("person not found")
	}
	if !s.canEdit(parent, userID, role) {
		return nil, errors.New("not authorized to edit this person")
	}

	visible, err := s.GetChildren(parentID, userID, role)
	if err != nil {
		return nil, err
	}
	visibleSet := make(map[int]bool, len(visible))
	for _, c := range visible {
		visibleSet[c.ID] = true
	}
	seen := make(map[int]bool, len(ids))
	for _, id := range ids {
		if !visibleSet[id] || seen[id] {
			return nil, errors.New("invalid child order")
		}
		seen[id] = true
	}
	cleared := []int{}
	for _, c := range visible {
		if !seen[c.ID] {
			cleared = append(cleared, c.ID)
		}
	}
	if ids == nil {
		ids = []int{}
	}

	if err := s.repo.SetChildOrder(parentID, ids, cleared); err != nil {
		return nil, err
	}
	return s.GetChildren(parentID, userID, role)
}

// GetRecent returns the most recently created persons.
func (s *PersonService) GetRecent(limit int) ([]models.Person, error) {
	if limit <= 0 || limit > 50 {
		limit = 5
	}
	return s.repo.GetRecent(limit)
}

func (s *PersonService) canEdit(person *models.Person, userID int, role string) bool {
	if isStaff(role) {
		return true
	}
	if person.CreatedBy != nil && *person.CreatedBy == userID {
		return true
	}
	isEditor, _ := s.repo.IsEditor(person.ID, userID)
	return isEditor
}

package services

import (
	"errors"
	"strings"
	"unicode/utf8"

	"family-tree/internal/models"
	"family-tree/internal/repository"
)

// FamilyRepository is the data access of the family panel.
type FamilyRepository interface {
	GetFamily(id int, v repository.Viewer) (*models.Family, error)
	SaveFamily(s repository.FamilySave, plan func(*models.Family, map[int]models.FamilyMember) (models.FamilyPlan, error)) (repository.SaveResult, error)
	MyRequests(userID, limit int) ([]models.Request, error)
	MyRequest(id, userID int) (*models.Request, error)
	WithdrawRequest(id, userID int) error
	UnseenRequests(userID int) (int, error)
	MarkRequestsSeen(userID int) error
	GetRequestCards(limit int) ([]models.RequestCard, error)
	DecideRequest(id int, version string, accept []int, note *string, moderator int) (status string, err error)
}

var (
	ErrNotVisible    = repository.ErrNotVisible
	ErrFamilyChanged = repository.ErrFamilyChanged
	ErrNoRequest     = repository.ErrNoRequest
	ErrRequestClosed = repository.ErrRequestClosed
	ErrBadSelection  = repository.ErrBadSelection
)

type HasOthersError = repository.HasOthersError

const (
	maxSourceLen = 500
	// maxFamilyRefs bounds how many people one save can name, and so lock.
	maxFamilyRefs = 1000
	// maxMyRequests is how many of their requests the author is shown.
	maxMyRequests = 100
)

// FamilyService reads and edits a family as one thing.
type FamilyService struct {
	repo FamilyRepository
}

func NewFamilyService(repo FamilyRepository) *FamilyService {
	return &FamilyService{repo: repo}
}

// Get returns the family of the person as the caller sees it, or ErrNotVisible.
func (s *FamilyService) Get(id, userID int, role string) (*models.Family, error) {
	return s.repo.GetFamily(id, familyViewer(userID, role))
}

// Save carries out all the changes of the family of the person or none. base is
// the version of the family that the caller edited: for another one the answer
// is ErrFamilyChanged. A nil source leaves that of the open request as it is.
// A change that is against the rules gives a FamilyError.
func (s *FamilyService) Save(id int, base string, source *string, ops []models.FamilyChange, userID int, role string) (repository.SaveResult, error) {
	if source != nil {
		trimmed := strings.TrimSpace(*source)
		if utf8.RuneCountInString(trimmed) > maxSourceLen {
			return repository.SaveResult{}, &FamilyError{Code: "source_too_long"}
		}
		source = &trimmed
	}
	if len(ops) > maxFamilyChanges || countRefs(ops) > maxFamilyRefs {
		return repository.SaveResult{}, &FamilyError{Code: "too_many"}
	}
	v := familyViewer(userID, role)
	result, err := s.repo.SaveFamily(repository.FamilySave{
		ID: id, Base: base, Source: source, Ops: ops,
		By: repository.Editor{UserID: v.UserID, Staff: v.All},
	}, func(f *models.Family, out map[int]models.FamilyMember) (models.FamilyPlan, error) {
		return PlanFamily(f, out, ops, Actor{UserID: v.UserID, Staff: v.All})
	})
	var step *repository.StepError
	if errors.As(err, &step) {
		switch {
		case errors.Is(err, repository.ErrParentCycle):
			err = &FamilyError{Code: "parent_is_descendant", Ref: step.Ref}
		case errors.Is(err, repository.ErrInRequest):
			err = &FamilyError{Code: "locked", Ref: step.Ref} // whose request it is stays unsaid
		}
	}
	return result, err
}

// MyRequests returns the caller's own requests, newest first.
func (s *FamilyService) MyRequests(userID int) ([]models.Request, error) {
	return s.repo.MyRequests(userID, maxMyRequests)
}

// MyRequest returns a request of the caller, or ErrNoRequest.
func (s *FamilyService) MyRequest(id, userID int) (*models.Request, error) {
	return s.repo.MyRequest(id, userID)
}

// WithdrawRequest takes back an open request of the caller. It gives a
// HasOthersError when other people stand under those it has created.
func (s *FamilyService) WithdrawRequest(id, userID int) error {
	return s.repo.WithdrawRequest(id, userID)
}

// UnseenRequests counts the answers that the caller has not looked at.
func (s *FamilyService) UnseenRequests(userID int) (int, error) {
	return s.repo.UnseenRequests(userID)
}

func (s *FamilyService) MarkRequestsSeen(userID int) error {
	return s.repo.MarkRequestsSeen(userID)
}

// OpenRequests returns the requests that wait for a moderator. For staff only.
func (s *FamilyService) OpenRequests() ([]models.RequestCard, error) {
	return s.repo.GetRequestCards(moderationLimit)
}

// DecideRequest accepts the listed items of an open request and declines the
// others. version is that of the card the moderator saw: if anything on it has
// changed since, or the request is decided or withdrawn already, the answer is
// ErrFamilyChanged. The note is for the author.
func (s *FamilyService) DecideRequest(id int, version string, accept []int, note *string, moderator int) (status string, err error) {
	n, err := normalizeNote(note)
	if err != nil {
		return "", err
	}
	return s.repo.DecideRequest(id, version, accept, n, moderator)
}

// countRefs counts the mentions of people, repeated ones included.
func countRefs(ops []models.FamilyChange) int {
	n := 0
	for _, op := range ops {
		if op.ID != 0 {
			n++
		}
		if op.Parent != nil {
			n++
		}
		n += len(op.Children)
	}
	return n
}

// familyViewer also names the staff member: the family tells them which people
// are their own.
func familyViewer(userID int, role string) repository.Viewer {
	v := repository.ViewerFor(userID, role)
	v.UserID = userID
	return v
}

package services

import (
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"family-tree/internal/models"
	"family-tree/internal/repository"
)

const (
	maxModerationNote = 500
	// moderationLimit is how many cards one load of the queue brings.
	moderationLimit = 100
)

// Why an old version cannot be restored.
const (
	RevertParentDeleted = "parent_deleted"
	RevertCycle         = "cycle"
	RevertInvalid       = "invalid"
)

var (
	ErrNoteTooLong    = errors.New("note too long")
	ErrPersonChanged  = repository.ErrPersonChanged
	ErrInRequest      = repository.ErrInRequest
	ErrParentNotFound = repository.ErrParentNotFound
)

// CannotRevertError carries one of the Revert* reasons.
type CannotRevertError struct{ Reason string }

func (e *CannotRevertError) Error() string { return "cannot revert" }

func isStaff(role string) bool { return role == "admin" || role == "staff" }

func normalizeNote(note *string) (*string, error) {
	if note == nil {
		return nil, nil
	}
	s := strings.TrimSpace(*note)
	if s == "" {
		return nil, nil
	}
	if utf8.RuneCountInString(s) > maxModerationNote {
		return nil, ErrNoteTooLong
	}
	return &s, nil
}

// ModerationCounts returns how many new records and edits wait for a moderator.
func (s *PersonService) ModerationCounts() (models.ModerationCounts, error) {
	return s.repo.ModerationCounts()
}

// GetPending returns new records awaiting moderation.
func (s *PersonService) GetPending() ([]models.PendingItem, error) {
	return s.repo.GetPending(moderationLimit)
}

// GetEdits returns unreviewed edits of published records.
func (s *PersonService) GetEdits() ([]models.EditItem, error) {
	items, err := s.repo.GetEdits(moderationLimit)
	if err != nil {
		return nil, err
	}
	parents := []int{}
	for i := range items {
		if id := items[i].Before.ParentID; id != nil {
			parents = append(parents, *id)
		}
	}
	lines, err := s.repo.Ancestries(parents)
	if err != nil {
		return nil, err
	}
	for i := range items {
		old := items[i].Person
		items[i].Before.ApplyTo(&old)
		items[i].RevertBlocked = s.revertBlocker(&items[i].Person, &old, lines)
	}
	return items, nil
}

// GetDeletions returns the requests to delete records that everyone sees.
func (s *PersonService) GetDeletions() ([]models.DeletionItem, error) {
	return s.repo.GetDeletions(moderationLimit)
}

// ApproveDelete deletes a person as its author asked. children is how many the
// moderator saw: each of them loses the parent.
func (s *PersonService) ApproveDelete(id int, version time.Time, children int) error {
	return s.repo.ApproveDelete(id, version, children)
}

// RefuseDelete keeps the person and tells its author why.
func (s *PersonService) RefuseDelete(id int, version time.Time, note *string) error {
	n, err := normalizeNote(note)
	if err != nil {
		return err
	}
	return s.repo.RefuseDelete(id, version, n)
}

// Publish shows a pending record to everyone. version is the updated_at the
// moderator saw: if the record moved on, ErrPersonChanged is returned.
func (s *PersonService) Publish(id int, version time.Time) error {
	return s.repo.Publish(id, version)
}

// Reject declines a pending person, marking it rejected (not publicly visible).
func (s *PersonService) Reject(id int, version time.Time, note *string) error {
	n, err := normalizeNote(note)
	if err != nil {
		return err
	}
	return s.repo.Reject(id, version, n)
}

// AcceptEdit closes the review and leaves the record as edited.
func (s *PersonService) AcceptEdit(id int, version time.Time) error {
	return s.repo.AcceptEdit(id, version)
}

// RevertEdit puts back what the record was before its unreviewed edits.
func (s *PersonService) RevertEdit(id int, version time.Time, note *string) error {
	n, err := normalizeNote(note)
	if err != nil {
		return err
	}
	person, err := s.repo.GetByID(id)
	if err != nil {
		return ErrPersonChanged // deleted meanwhile
	}
	before, err := s.repo.GetEditSnapshot(id)
	if err != nil {
		return err
	}
	if before == nil {
		return ErrPersonChanged // decided meanwhile
	}
	old := *person
	before.ApplyTo(&old)
	lines := map[int][]int{}
	if old.ParentID != nil {
		if lines, err = s.repo.Ancestries([]int{*old.ParentID}); err != nil {
			return err
		}
	}
	if reason := s.revertBlocker(person, &old, lines); reason != "" {
		return &CannotRevertError{Reason: reason}
	}
	err = s.repo.RevertEdit(&old, version, n)
	if errors.Is(err, repository.ErrParentCycle) {
		return &CannotRevertError{Reason: RevertCycle}
	}
	return err
}

// revertBlocker says why old cannot replace now, or "". lines holds the line
// of ancestors of the old parent (Ancestries).
func (s *PersonService) revertBlocker(now, old *models.Person, lines map[int][]int) string {
	if !sameParent(now.ParentID, old.ParentID) && old.ParentID != nil {
		line, found := lines[*old.ParentID]
		if !found {
			return RevertParentDeleted
		}
		for _, id := range line {
			if id == old.ID {
				return RevertCycle
			}
		}
	}
	if err := s.validateKind(old.ID, old.Kind, old.ParentID); err != nil {
		return RevertInvalid
	}
	if old.Gender == "f" && old.Kind != KindWife && now.Gender != "f" {
		if has, err := s.hasWives(old.ID); err != nil || has {
			return RevertInvalid
		}
	}
	return ""
}

// hasWives is a write-side integrity check: unfiltered on purpose, callers
// only reveal that wives exist.
func (s *PersonService) hasWives(id int) (bool, error) {
	kids, err := s.repo.GetChildren(id)
	if err != nil {
		return false, err
	}
	for _, k := range kids {
		if k.Kind == KindWife {
			return true, nil
		}
	}
	return false, nil
}

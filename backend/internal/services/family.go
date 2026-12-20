package services

import (
	"family-tree/internal/models"
	"family-tree/internal/repository"
)

// FamilyRepository is the data access of the family panel.
type FamilyRepository interface {
	GetFamily(id int, v repository.Viewer) (*models.Family, error)
}

var ErrNotVisible = repository.ErrNotVisible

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

// familyViewer also names the staff member: the family tells them which people
// are their own.
func familyViewer(userID int, role string) repository.Viewer {
	v := repository.ViewerFor(userID, role)
	v.UserID = userID
	return v
}

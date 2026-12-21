package handlers

import (
	"time"

	"family-tree/internal/models"
)

// Request/response DTOs for the HTTP transport layer.
// These carry Gin binding tags and should NOT live in the domain models package.

type CreatePersonRequest struct {
	Name        string  `json:"name" binding:"required"`
	ParentID    *int    `json:"parent_id"`
	Reference   *string `json:"reference"`
	Designation *string `json:"designation"`
	History     *string `json:"history"`
	Access      string  `json:"access"`
	Kind        string  `json:"kind"`
	Gender      string  `json:"gender"`
	AltName     *string `json:"alt_name"`
}

type UpdatePersonRequest struct {
	Name        *string `json:"name"`
	ParentID    *int    `json:"parent_id"`
	Reference   *string `json:"reference"`
	Designation *string `json:"designation"`
	History     *string `json:"history"`
	Access      *string `json:"access"`
	Kind        *string `json:"kind"`
	Gender      *string `json:"gender"`
	AltName     *string `json:"alt_name"`
}

type RegisterRequest struct {
	Email     string `json:"email" binding:"required,email"`
	Password  string `json:"password" binding:"required,min=6"`
	FirstName string `json:"first_name"`
	LastName  string `json:"last_name"`
}

type LoginRequest struct {
	Email    string `json:"email" binding:"required,email"`
	Password string `json:"password" binding:"required"`
}

type UpdateProfileRequest struct {
	FirstName       *string `json:"first_name"`
	FatherName      *string `json:"father_name"`
	GrandfatherName *string `json:"grandfather_name"`
	LastName        *string `json:"last_name"`
	BirthDate       *string `json:"birth_date"`
	BirthPlace      *string `json:"birth_place"`
}

type RefreshRequest struct {
	RefreshToken string `json:"refresh_token" binding:"required"`
}

// DecisionRequest is a moderator's decision. Version is the updated_at of the
// record they were looking at; Note is the reason shown to the author.
type DecisionRequest struct {
	Version *time.Time `json:"version"`
	Note    *string    `json:"note"`
	// Children is how many the moderator saw; for approving a deletion.
	Children *int `json:"children"`
}

// SaveFamilyRequest carries all the changes of a family. Base is the version of
// the family they were made to.
type SaveFamilyRequest struct {
	Base   string  `json:"base" binding:"required"`
	Source *string `json:"source"`
	// Changes replace the open ones: an empty list withdraws them all, so a
	// missing one is an error.
	Changes []models.FamilyChange `json:"changes" binding:"required"`
}

// DecideRequestRequest is a moderator's decision of a whole change request.
type DecideRequestRequest struct {
	Version string `json:"version" binding:"required"`
	// Accept lists the accepted items. An empty list declines everything, so a
	// missing one is an error.
	Accept []int   `json:"accept" binding:"required"`
	Note   *string `json:"note"`
}

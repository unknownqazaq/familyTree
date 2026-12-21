package models

import "time"

type Person struct {
	ID          int       `json:"id" db:"id"`
	Name        string    `json:"name" db:"name"`
	ParentID    *int      `json:"parent_id" db:"parent_id"`
	Reference   *string   `json:"reference" db:"reference"`
	Designation *string   `json:"designation" db:"designation"`
	History     *string   `json:"history" db:"history"`
	Access      string    `json:"access" db:"access"`
	Status      string    `json:"status" db:"status"`
	Kind        string    `json:"kind" db:"kind"`
	Gender      string    `json:"gender" db:"gender"`
	SortOrder   *int      `json:"sort_order" db:"sort_order"`
	AltName     *string   `json:"alt_name" db:"alt_name"`
	CreatedBy   *int      `json:"created_by" db:"created_by"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`
	UpdatedAt   time.Time `json:"updated_at" db:"updated_at"`
	// Computed field — not stored in DB; set by specific repo queries.
	HasChildren      bool `json:"has_children" db:"-"`
	ChildrenCount    *int `json:"children_count,omitempty" db:"-"`
	DescendantsCount *int `json:"descendants_count,omitempty" db:"-"`
	// ModerationNote is set only for a caller who may edit the record.
	ModerationNote *ModerationNote `json:"moderation_note,omitempty" db:"-"`
	// DeletionRequested, for the same callers: a moderator is to decide.
	DeletionRequested bool `json:"deletion_requested,omitempty" db:"-"`
	// InRequest, for the same callers: an unpublished person of an open change
	// request. Outside its family panel it cannot be moved, hidden or deleted,
	// and nobody can be put under it. Absent for anyone else, so it does not mean
	// «not locked».
	InRequest bool `json:"in_request,omitempty" db:"-"`
	// RequestMine: that request is the caller's own; nothing else is said of it.
	RequestMine bool `json:"request_mine,omitempty" db:"-"`
	// DeleteNeedsReview: the caller can only ask a moderator to delete it.
	DeleteNeedsReview bool `json:"delete_needs_review,omitempty" db:"-"`
}

// CreatePersonParams holds the data needed to create a person (transport-agnostic).
type CreatePersonParams struct {
	Name        string
	ParentID    *int
	Reference   *string
	Designation *string
	History     *string
	Access      string
	Kind        string
	Gender      string
	AltName     *string
}

// UpdatePersonParams holds the data for a partial person update (transport-agnostic).
type UpdatePersonParams struct {
	Name        *string
	ParentID    *int
	Reference   *string
	Designation *string
	History     *string
	Access      *string
	Kind        *string
	Gender      *string
	AltName     *string
}

type TreeNode struct {
	ID       int         `json:"id"`
	Name     string      `json:"name"`
	ParentID *int        `json:"parent_id"`
	Children []*TreeNode `json:"children"`
}

// PersonRef is a minimal reference to a (visible) person.
type PersonRef struct {
	ID      int     `json:"id"`
	Name    string  `json:"name"`
	AltName *string `json:"alt_name"`
}

// SearchResult is a search hit with its father, generation (колено) and the
// visible ancestor path. Generation is nil when the chain to the root is
// broken by a record the caller cannot see.
type SearchResult struct {
	Person
	Father     *PersonRef  `json:"father"`
	Generation *int        `json:"generation"`
	Path       []PersonRef `json:"path"`
}

type PathNode struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

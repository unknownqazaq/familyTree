package models

import "time"

// RequestRef points at the caller's own open change request.
type RequestRef struct {
	ID int `json:"id" db:"id"`
	// FamilyID is nil when the caller can no longer open that family.
	FamilyID   *int    `json:"family_id" db:"family_id"`
	FamilyName string  `json:"family_name" db:"family_name"`
	Source     *string `json:"source" db:"source"`
}

// ItemState is one side (before, after, now) of a requested change. It is also
// what change_items keeps in its before and after columns.
type ItemState struct {
	Name     string `json:"name"`
	Gender   string `json:"gender"`
	Kind     string `json:"kind"`
	ParentID *int   `json:"parent_id"`
	// ParentName keeps the parent readable after that record is gone.
	ParentName *string `json:"parent_name"`
	SortOrder  *int    `json:"sort_order"`
	// Status and Note are set only in the before of a 'readd'.
	Status string  `json:"status"`
	Note   *string `json:"note"`
	// Order is set only for an 'order' item.
	Order []PersonRef `json:"order,omitempty"`
}

// RequestItem is one change of a request. Names are the texts of the moment it
// was sent; an id is nil when the caller cannot open that record (any more).
type RequestItem struct {
	ID         int        `json:"id" db:"id"`
	RequestID  int        `json:"-" db:"request_id"`
	Action     string     `json:"action" db:"action"` // add | readd | change | delete | order
	FamilyID   *int       `json:"family_id" db:"family_id"`
	FamilyName string     `json:"family_name" db:"family_name"`
	PersonID   *int       `json:"person_id" db:"person_id"` // 'order': whose children
	Before     *ItemState `json:"before" db:"-"`
	After      *ItemState `json:"after" db:"-"`
	Result     *string    `json:"result" db:"result"` // accepted | declined
}

// Request is the caller's own change request with the moderators' answer.
type Request struct {
	ID int `json:"id" db:"id"`
	// FamilyID is nil when the caller can no longer open that family.
	FamilyID   *int       `json:"family_id" db:"family_id"`
	FamilyName string     `json:"family_name" db:"family_name"`
	Source     *string    `json:"source" db:"source"`
	Status     string     `json:"status" db:"status"` // open | accepted | partial | declined | withdrawn
	Note       *string    `json:"note" db:"note"`
	CreatedAt  time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt  time.Time  `json:"updated_at" db:"updated_at"`
	DecidedAt  *time.Time `json:"decided_at" db:"decided_at"`
	// Seen is false only while there is an answer that the author has not looked at.
	Seen  bool          `json:"seen" db:"seen"`
	Items []RequestItem `json:"items" db:"-"` // in the order they were asked for
}

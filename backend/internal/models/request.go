package models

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
	Action     string     `json:"action" db:"action"` // add | readd | change | delete | order
	FamilyID   *int       `json:"family_id" db:"family_id"`
	FamilyName string     `json:"family_name" db:"family_name"`
	PersonID   *int       `json:"person_id" db:"person_id"` // 'order': whose children
	Before     *ItemState `json:"before" db:"-"`
	After      *ItemState `json:"after" db:"-"`
	Result     *string    `json:"result" db:"result"` // accepted | declined
}

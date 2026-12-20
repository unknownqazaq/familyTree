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
	// ParentKind (person | wife) and ParentGender tell a father from a mother.
	// They go with ParentName: empty when it is nil, or when not known.
	ParentKind   string `json:"parent_kind,omitempty"`
	ParentGender string `json:"parent_gender,omitempty"`
	SortOrder    *int   `json:"sort_order"`
	// Status and Note are set only in the before of a 'readd'.
	Status string  `json:"status"`
	Note   *string `json:"note"`
	// Order is set only for an 'order' item.
	Order []PersonRef `json:"order,omitempty"`
}

// DescribeParent takes nil for nobody and for one whom the reader must not see.
func (s *ItemState) DescribeParent(p *Person) {
	if p == nil {
		s.ParentName, s.ParentKind, s.ParentGender = nil, "", ""
		return
	}
	name := p.Name
	s.ParentName, s.ParentKind, s.ParentGender = &name, p.Kind, p.Gender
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

// RequestCard is an open request as the moderators decide it. Unlike the
// author they see every record that it points at.
type RequestCard struct {
	Request
	Author *UserRef `json:"author"`
	// Generation and Path are those of the family, as in SearchResult.
	Generation *int        `json:"generation"`
	Path       []PersonRef `json:"path"`
	// Version changes with anything on the card: a decision is about what was shown.
	Version string     `json:"version"`
	Items   []CardItem `json:"items"`
}

type CardItem struct {
	RequestItem
	// Now is set when what the change is about is no longer as it was when the
	// request was sent: for a new person as in After, else as in Before.
	Now *ItemState `json:"now"`
	// Texts of a new person that are not empty: alt_name, designation, reference, history.
	Texts    map[string]string `json:"texts"`
	Warnings []string          `json:"warnings"` // namesake | children_stay | hidden_father | changed
	// ChildrenCount is as in the other queues: hidden children too, without wives.
	ChildrenCount int `json:"children_count"`
	// Blocked says why the change cannot be accepted:
	// "" | gone | parent_gone | cycle | has_children | invalid | needs
	Blocked string `json:"blocked"`
	Needs   []int  `json:"needs"` // items that must be accepted with this one
}

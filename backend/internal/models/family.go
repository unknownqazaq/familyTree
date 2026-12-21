package models

// Family is a person with their wives and children as one caller sees it.
// Members, changes and the version do not depend on records hidden from them;
// Generation is nil when one breaks the line, as in SearchResult.
type Family struct {
	Head  FamilyMember   `json:"head"`
	Wives []FamilyMember `json:"wives"`
	// Children of the head and of the visible wives; ParentID tells the mother.
	Children []FamilyMember `json:"children"`
	// Generation and Path are those of the head, as in SearchResult.
	Generation  *int        `json:"generation"`
	Path        []PersonRef `json:"path"`
	OnlyPrivate bool        `json:"only_private"` // the head is private
	CanEditHead bool        `json:"can_edit_head"`
	// Request is the caller's open request that their changes will join.
	Request *RequestRef `json:"request"`
	// Changes are the caller's own open 'change', 'delete' and 'order' items
	// about this family.
	Changes []RequestItem `json:"changes"`
	Version string        `json:"version"`
}

type FamilyMember struct {
	ID      int     `json:"id" db:"id"`
	Name    string  `json:"name" db:"name"`
	AltName *string `json:"alt_name" db:"alt_name"`
	// ParentID is nil also when the caller cannot see the parent.
	ParentID *int   `json:"parent_id" db:"parent_id"`
	Kind     string `json:"kind" db:"kind"`
	Gender   string `json:"gender" db:"gender"`
	// SortOrder is the place among the siblings the caller sees, not the stored
	// number: a gap in those would tell of a hidden one.
	SortOrder *int   `json:"sort_order" db:"sort_order"`
	Access    string `json:"access" db:"access"`
	Status    string `json:"status" db:"status"`
	// ChildrenCount counts the direct visible children, wives included.
	ChildrenCount int  `json:"children_count" db:"children_count"`
	Mine          bool `json:"mine" db:"mine"`   // creator or editor
	Owner         bool `json:"owner" db:"owner"` // creator
	Locked        bool `json:"locked" db:"-"`    // read only for the caller
	// InRequest: unpublished and part of an open request; for anyone but staff,
	// of their own.
	InRequest bool `json:"in_request" db:"in_request"`
	// WasPublic: everyone saw it once. Set only for Mine and for staff.
	WasPublic bool `json:"was_public" db:"was_public"`
	// Note is the reason of a rejection. Set only for Mine.
	Note *string `json:"note" db:"note"`
}

// Ref names a person of a save: an existing one by ID, a new one by the Key
// that their 'add' gives them.
type Ref struct {
	ID  int    `json:"id,omitempty"`
	Key string `json:"key,omitempty"`
}

// FamilyChange is one change of a family that the caller asks to save.
type FamilyChange struct {
	Op  string `json:"op"`  // add | change | delete | order
	ID  int    `json:"id"`  // change, delete
	Key string `json:"key"` // add
	// Parent: the father or the mother for 'add', the new one for 'change' (nil:
	// not moved), whose children they are for 'order'.
	Parent  *Ref    `json:"parent"`
	Name    *string `json:"name"`
	Gender  *string `json:"gender"`
	Kind    string  `json:"kind"`    // add
	Private bool    `json:"private"` // add
	// Children: 'order', all the visible children of the parent, wives first.
	Children []Ref `json:"children"`
}

// How a step of a plan is carried out.
const (
	ModeDirect  = "direct"  // applied at once
	ModeRequest = "request" // waits for a moderator; an 'add' is created as pending
	ModeReadd   = "readd"   // applied at once, the record is submitted (again) with the request
)

// FamilyPlan is what a save does, in the order to do it.
type FamilyPlan struct {
	Steps []PlanStep
}

type PlanStep struct {
	// Change is normalized: the name is trimmed, an 'add' has a kind and
	// a gender, a 'change' has a parent only when it moves the person, and
	// fields of other operations are empty.
	Change FamilyChange
	Mode   string
	// Access and Status of the new record, for 'add'.
	Access, Status string
}

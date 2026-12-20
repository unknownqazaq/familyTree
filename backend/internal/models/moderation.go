package models

import "time"

// ModerationNote is the moderator's answer to the author of a record. It is
// shown only to people who may edit the record.
type ModerationNote struct {
	Action    string    `json:"action" db:"action"` // rejected | reverted | kept
	Note      *string   `json:"note" db:"note"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
}

// PersonSnapshot is the moderated content of a person at one moment.
type PersonSnapshot struct {
	Name        string  `json:"name"`
	AltName     *string `json:"alt_name"`
	ParentID    *int    `json:"parent_id"`
	Kind        string  `json:"kind"`
	Gender      string  `json:"gender"`
	Reference   *string `json:"reference"`
	Designation *string `json:"designation"`
	History     *string `json:"history"`
	// SortOrder is restored together with the parent; it is not compared.
	SortOrder *int `json:"sort_order"`
	// ParentName keeps the parent readable after that record is deleted.
	ParentName *string `json:"parent_name"`
}

func SnapshotOf(p *Person) PersonSnapshot {
	return PersonSnapshot{
		Name: p.Name, AltName: p.AltName, ParentID: p.ParentID, Kind: p.Kind, Gender: p.Gender,
		Reference: p.Reference, Designation: p.Designation, History: p.History, SortOrder: p.SortOrder,
	}
}

func sameText(a, b *string) bool {
	var x, y string
	if a != nil {
		x = *a
	}
	if b != nil {
		y = *b
	}
	return x == y
}

func sameID(a, b *int) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

// Changed lists the fields (JSON names) in which p differs from the snapshot.
// An absent text and an empty one are the same.
func (s PersonSnapshot) Changed(p *Person) []string {
	out := []string{}
	add := func(same bool, field string) {
		if !same {
			out = append(out, field)
		}
	}
	add(s.Name == p.Name, "name")
	add(sameText(s.AltName, p.AltName), "alt_name")
	add(sameID(s.ParentID, p.ParentID), "parent_id")
	add(s.Kind == p.Kind, "kind")
	add(s.Gender == p.Gender, "gender")
	add(sameText(s.Designation, p.Designation), "designation")
	add(sameText(s.Reference, p.Reference), "reference")
	add(sameText(s.History, p.History), "history")
	return out
}

// Rebase takes over what a moderator changed between old and now: their own
// changes are not part of the edit under review and survive a revert.
func (s *PersonSnapshot) Rebase(old, now *Person, parentName *string) {
	s.Take(now, SnapshotOf(old).Changed(now), parentName)
}

// Take copies the fields (JSON names) from the record as it is now.
func (s *PersonSnapshot) Take(now *Person, fields []string, parentName *string) {
	for _, field := range fields {
		switch field {
		case "name":
			s.Name = now.Name
		case "alt_name":
			s.AltName = now.AltName
		case "parent_id":
			s.ParentID, s.SortOrder, s.ParentName = now.ParentID, now.SortOrder, parentName
		case "kind":
			s.Kind = now.Kind
		case "gender":
			s.Gender = now.Gender
		case "designation":
			s.Designation = now.Designation
		case "reference":
			s.Reference = now.Reference
		case "history":
			s.History = now.History
		}
	}
}

// ApplyTo puts the snapshot's content back into p.
func (s PersonSnapshot) ApplyTo(p *Person) {
	if !sameID(s.ParentID, p.ParentID) {
		p.ParentID = s.ParentID
		p.SortOrder = s.SortOrder
	}
	p.Name, p.AltName = s.Name, s.AltName
	p.Kind, p.Gender = s.Kind, s.Gender
	p.Reference, p.Designation, p.History = s.Reference, s.Designation, s.History
}

// UserRef names a user to moderators. Name may be empty.
type UserRef struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

// HiddenRef is an ancestor that is not visible to everyone.
type HiddenRef struct {
	PersonRef
	Kind   string `json:"kind"`
	Access string `json:"access"`
	Status string `json:"status"`
}

// PendingItem is a new record in the moderation queue.
type PendingItem struct {
	SearchResult
	// HiddenAncestor is the nearest one: while it is hidden the record stays
	// out of the public tree even when published.
	HiddenAncestor *HiddenRef `json:"hidden_ancestor"`
	// Mother is set when the record hangs under a wife.
	Mother    *PersonRef  `json:"mother"`
	Namesakes []PersonRef `json:"namesakes"`
	Creator   *UserRef    `json:"creator"`
}

// EditItem is an unreviewed edit: the record as it is now plus what it was.
type EditItem struct {
	SearchResult
	Before       PersonSnapshot `json:"before"`
	BeforeParent *PersonRef     `json:"before_parent"`
	Parent       *PersonRef     `json:"parent"`
	Mother       *PersonRef     `json:"mother"`
	Changed      []string       `json:"changed"`
	Editor       *UserRef       `json:"editor"`
	EditedAt     time.Time      `json:"edited_at"`
	// RevertBlocked says why the old version cannot come back ("" = it can).
	RevertBlocked string `json:"revert_blocked"`
}

// DeletionItem is a request to delete a record that everyone sees or once saw.
type DeletionItem struct {
	SearchResult
	Mother      *PersonRef `json:"mother"`
	HasWives    bool       `json:"has_wives"` // they block the deletion
	Requester   *UserRef   `json:"requester"`
	RequestedAt time.Time  `json:"requested_at"`
}

type ModerationCounts struct {
	Pending   int `json:"pending" db:"pending"`
	Edits     int `json:"edits" db:"edits"`
	Deletions int `json:"deletions" db:"deletions"`
	Requests  int `json:"requests" db:"requests"`
}

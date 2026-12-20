package models

// Branch is a child of the first root (a zhuz) with the number of descendants
// everyone can see.
type Branch struct {
	PersonRef
	Descendants int `json:"descendants"`
}

// PublicStats describes the part of the tree that everyone can see.
type PublicStats struct {
	People      int      `json:"people"`
	Generations int      `json:"generations"`
	Branches    []Branch `json:"branches"`
}

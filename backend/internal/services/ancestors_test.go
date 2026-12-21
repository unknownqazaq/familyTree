package services

import (
	"testing"

	"family-tree/internal/models"
)

// chainRepo: 5 → 4 → 3 → 2 → 1 (root), all public and published unless changed.
func chainRepo() *mockPersonRepo {
	m := newMockRepo()
	m.persons = map[int]*models.Person{}
	for id := 1; id <= 5; id++ {
		p := &models.Person{ID: id, Name: "P", Access: AccessPublic, Status: StatusPublished}
		if id > 1 {
			parent := id - 1
			p.ParentID = &parent
		}
		m.persons[id] = p
	}
	return m
}

func chainIDs(chain []*models.Person) []int {
	ids := make([]int, len(chain))
	for i, p := range chain {
		ids[i] = p.ID
	}
	return ids
}

func sameIDs(a, b []int) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestAncestors_PersonThenEachParentToTheRoot(t *testing.T) {
	chain, stop, err := NewPersonService(chainRepo()).Ancestors(5, 0, "")
	if err != nil || stop != nil {
		t.Fatalf("err %v, stop %+v", err, stop)
	}
	if got := chainIDs(chain); !sameIDs(got, []int{5, 4, 3, 2, 1}) {
		t.Fatalf("chain %v", got)
	}
}

// The access rule of Get, per ancestor: an anonymous caller stops before a
// private one and gets nothing above it, even what everyone could see.
func TestAncestors_StopsBeforeAnAncestorTheCallerMayNotSee(t *testing.T) {
	m := chainRepo()
	m.persons[3].Access = AccessPrivate
	chain, stop, err := NewPersonService(m).Ancestors(5, 0, "")
	if err != nil {
		t.Fatal(err)
	}
	if got := chainIDs(chain); !sameIDs(got, []int{5, 4}) {
		t.Fatalf("chain %v", got)
	}
	if stop == nil || stop.ID != 3 || stop.Err.Error() != "access denied" {
		t.Fatalf("stop %+v", stop)
	}
}

func TestAncestors_PendingAncestorVisibleToItsCreator(t *testing.T) {
	m := chainRepo()
	creator := 7
	m.persons[3].Status = StatusPending
	m.persons[3].CreatedBy = &creator
	if _, stop, _ := NewPersonService(m).Ancestors(5, 0, ""); stop == nil || stop.ID != 3 {
		t.Fatalf("anonymous: stop %+v", stop)
	}
	chain, stop, err := NewPersonService(m).Ancestors(5, creator, "user")
	if err != nil || stop != nil || len(chain) != 5 {
		t.Fatalf("creator: chain %v stop %+v err %v", chainIDs(chain), stop, err)
	}
	chain, stop, _ = NewPersonService(m).Ancestors(5, 99, "staff")
	if stop != nil || len(chain) != 5 {
		t.Fatalf("staff: chain %v stop %+v", chainIDs(chain), stop)
	}
}

func TestAncestors_MissingParentEndsTheChainAsNotFound(t *testing.T) {
	m := chainRepo()
	delete(m.persons, 2)
	chain, stop, err := NewPersonService(m).Ancestors(5, 0, "")
	if err != nil || !sameIDs(chainIDs(chain), []int{5, 4, 3}) {
		t.Fatalf("chain %v err %v", chainIDs(chain), err)
	}
	if stop == nil || stop.ID != 2 || stop.Err.Error() != "person not found" {
		t.Fatalf("stop %+v", stop)
	}
}

func TestAncestors_PersonItselfFailsAsInGet(t *testing.T) {
	m := chainRepo()
	m.persons[5].Access = AccessPrivate
	if _, _, err := NewPersonService(m).Ancestors(5, 0, ""); err == nil || err.Error() != "access denied" {
		t.Fatalf("hidden person: %v", err)
	}
	if _, _, err := NewPersonService(m).Ancestors(42, 0, ""); err == nil || err.Error() != "person not found" {
		t.Fatalf("missing person: %v", err)
	}
}

func TestAncestors_ParentLoopDoesNotHang(t *testing.T) {
	m := chainRepo()
	five := 5
	m.persons[1].ParentID = &five
	chain, _, err := NewPersonService(m).Ancestors(5, 0, "")
	if err != nil || !sameIDs(chainIDs(chain), []int{5, 4, 3, 2, 1}) {
		t.Fatalf("chain %v err %v", chainIDs(chain), err)
	}
}

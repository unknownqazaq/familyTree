package repository

import (
	"slices"
	"sync"
	"testing"

	"family-tree/internal/models"
)

// Two concurrent reorders of the same parent in opposite orders used to take
// row locks in caller order and deadlock.
func TestSetChildOrder_ConcurrentNoDeadlock(t *testing.T) {
	db := openTestDB(t)
	r := NewPersonRepository(db)
	root := &models.Person{Name: "Root", Access: "public", Status: "published", Kind: "person"}
	if err := r.Create(root, AllViewer()); err != nil {
		t.Fatal(err)
	}
	const n = 40
	ids := make([]int, n)
	rev := make([]int, n)
	for i := 0; i < n; i++ {
		c := &models.Person{Name: "Kid", ParentID: &root.ID, Access: "public", Status: "published", Kind: "person"}
		if err := r.Create(c, AllViewer()); err != nil {
			t.Fatal(err)
		}
		ids[i] = c.ID
		rev[n-1-i] = c.ID
	}
	for round := 0; round < 20; round++ {
		var wg sync.WaitGroup
		errs := make(chan error, 2)
		for _, order := range [][]int{ids, rev} {
			wg.Add(1)
			go func(o []int) {
				defer wg.Done()
				errs <- r.SetChildOrder(root.ID, o, nil)
			}(order)
		}
		wg.Wait()
		close(errs)
		for err := range errs {
			if err != nil {
				t.Fatalf("round %d: %v", round, err)
			}
		}
		var got []int
		if err := db.Select(&got, "SELECT id FROM persons WHERE parent_id=$1 ORDER BY sort_order NULLS LAST, id", root.ID); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(got, ids) && !slices.Equal(got, rev) {
			t.Fatalf("round %d: order %v is neither ids nor rev", round, got)
		}
	}
}

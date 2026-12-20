package repository

import (
	"strings"
	"testing"
)

func TestChildrenSQL_OrderBySortOrder(t *testing.T) {
	for name, q := range map[string]string{"public": childrenSQL, "forUser": childrenForUserSQL} {
		if !strings.Contains(q, "ORDER BY sort_order NULLS LAST, name") {
			t.Fatalf("%s: missing sort order", name)
		}
	}
	if !strings.Contains(childrenForUserSQL, "access = 'public' AND status = 'published'") {
		t.Fatal("children forUser lost visibility predicate")
	}
}

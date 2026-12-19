package repository

import (
	"strings"
	"testing"
)

const altNameCond = "(LOWER(name) LIKE LOWER($1) OR LOWER(COALESCE(alt_name, '')) LIKE LOWER($1))"

func TestSearchSQL_MatchesAltNameThenVisibility(t *testing.T) {
	for name, q := range map[string]string{"public": searchPublicSQL, "forUser": searchForUserSQL} {
		i := strings.Index(q, altNameCond)
		if i < 0 {
			t.Fatalf("%s: alt_name condition missing", name)
		}
		rest := q[i+len(altNameCond):]
		if !strings.Contains(rest, "access = 'public' AND status = 'published'") {
			t.Fatalf("%s: visibility predicate must follow the name condition", name)
		}
	}
	if !strings.Contains(searchForUserSQL, "person_editors") || !strings.Contains(searchForUserSQL, "created_by = $2") {
		t.Fatal("forUser search lost owner/editor visibility")
	}
}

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

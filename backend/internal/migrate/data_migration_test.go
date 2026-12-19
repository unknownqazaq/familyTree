package migrate

import (
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"testing"
)

// Pins the content of the owner-approved data migration 004.
func TestSplitAltNamesMigration(t *testing.T) {
	raw, err := os.ReadFile("../../migrations/004_split_alt_names.sql")
	if err != nil {
		t.Fatal(err)
	}
	sql := string(raw)

	if strings.Contains(sql, "sort_order") {
		t.Error("migration must not set sort_order (owner orders wives manually)")
	}

	want := []int{103, 107, 108, 109, 100, 123, 126, 127, 250, 300, 304, 544, 607, 622, 696, 1012, 1232, 1286, 1292, 1309, 1322, 1353, 1370, 1389, 1656, 1957, 1974, 1986, 2102, 2183, 2246, 2287, 2300, 2348, 2377, 2386, 2387, 2608, 2635, 2637, 2688, 2690}
	excluded := map[int]bool{102: true, 915: true, 1951: true, 1996: true, 2044: true, 1473: true, 1329: true, 1323: true, 1256: true}

	if n := strings.Count(sql, "UPDATE persons SET"); n != 42 {
		t.Fatalf("UPDATE statements = %d, want 42", n)
	}

	stmt := regexp.MustCompile(`(?m)^UPDATE persons SET name = '[^']+', alt_name = ('[^']+'|NULL) WHERE id = (\d+) AND name = '[^']+';$`)
	matches := stmt.FindAllStringSubmatch(sql, -1)
	if len(matches) != 42 {
		t.Fatalf("well-formed statements = %d, want 42", len(matches))
	}

	var got []int
	for _, m := range matches {
		id, _ := strconv.Atoi(m[2])
		if excluded[id] {
			t.Errorf("excluded id %d must not be updated", id)
		}
		got = append(got, id)
	}
	sort.Ints(got)
	sort.Ints(want)
	if len(got) != len(want) {
		t.Fatalf("ids = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("ids = %v, want %v", got, want)
		}
	}
}

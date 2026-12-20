package repository

import (
	"encoding/json"
	"strings"
	"testing"

	"family-tree/internal/models"
)

type searchFx struct {
	r                                       *PersonRepository
	alash, orta, kerey, senge, kun, saqaba  int
	qus1, qus2, qus3, burkit, nayman, shany int
}

// Алаш(1) › Орта жүз(2) › Керей(3) › Сеңге(4) › жена Күн › Сақаба(5) › Құсайын
// Сақаба › второй Құсайын; Орта жүз › Найман(3) › Бүркіт(4) › третий Құсайын.
func newSearchFx(t *testing.T) *searchFx {
	t.Helper()
	db := openTestDB(t)
	if _, err := db.Exec("INSERT INTO users (id, email, password_hash) VALUES (9, 'n@t.io', 'x')"); err != nil {
		t.Fatal(err)
	}
	r := NewPersonRepository(db)
	mk := func(name string, parent *int, kind string) int {
		p := &models.Person{Name: name, ParentID: parent, Access: "public", Status: "published", Kind: kind}
		if err := r.Create(p, AllViewer()); err != nil {
			t.Fatal(err)
		}
		return p.ID
	}
	f := &searchFx{r: r}
	f.alash = mk("Алаш", nil, "person")
	f.orta = mk("Орта жүз", &f.alash, "person")
	f.kerey = mk("Керей", &f.orta, "person")
	f.senge = mk("Сеңге", &f.kerey, "person")
	f.kun = mk("Күн", &f.senge, "wife")
	f.saqaba = mk("Сақаба", &f.kun, "person")
	f.qus1 = mk("Құсайын", &f.saqaba, "person")
	f.qus2 = mk("Құсайын", &f.saqaba, "person")
	f.nayman = mk("Найман", &f.orta, "person")
	f.burkit = mk("Бүркіт", &f.nayman, "person")
	f.qus3 = mk("Құсайын", &f.burkit, "person")
	f.shany = mk("Шаңырақ", &f.senge, "person")
	if _, err := db.Exec("UPDATE persons SET alt_name='Шаңия' WHERE id=$1", f.shany); err != nil {
		t.Fatal(err)
	}
	return f
}

func names(refs []models.PersonRef) []string {
	out := []string{}
	for _, p := range refs {
		out = append(out, p.Name)
	}
	return out
}

func eq(a, b []string) bool { return strings.Join(a, "|") == strings.Join(b, "|") }

func TestSearch_FatherSkipsWife(t *testing.T) {
	f := newSearchFx(t)
	res, _, err := f.r.SearchV2(SearchParams{Q: "Сақаба", Limit: 20}, PublicViewer())
	if err != nil || len(res) != 1 {
		t.Fatalf("res=%d err=%v", len(res), err)
	}
	x := res[0]
	if x.Father == nil || x.Father.Name != "Сеңге" {
		t.Fatalf("father = %+v", x.Father)
	}
	if x.Generation == nil || *x.Generation != 5 {
		t.Fatalf("generation = %v", x.Generation)
	}
	if want := []string{"Орта жүз", "Керей", "Сеңге"}; !eq(names(x.Path), want) {
		t.Fatalf("path = %v, want %v", names(x.Path), want)
	}
	if x.ChildrenCount == nil || *x.ChildrenCount != 2 {
		t.Fatalf("children_count = %v", x.ChildrenCount)
	}
}

func TestSearch_WifeResultFatherIsHusband(t *testing.T) {
	f := newSearchFx(t)
	res, _, _ := f.r.SearchV2(SearchParams{Q: "Күн", Limit: 20}, PublicViewer())
	if len(res) != 1 || res[0].Father == nil || res[0].Father.ID != f.senge {
		t.Fatalf("res = %+v", res)
	}
	if res[0].Generation != nil {
		t.Fatalf("wife generation = %d, want nil", *res[0].Generation)
	}
}

func TestSearch_ByFather(t *testing.T) {
	f := newSearchFx(t)
	res, _, err := f.r.SearchV2(SearchParams{Q: "құсайын", Father: "сақаба", Limit: 20}, PublicViewer())
	if err != nil || len(res) != 2 {
		t.Fatalf("res=%d err=%v", len(res), err)
	}
	for _, x := range res {
		if x.Father == nil || x.Father.ID != f.saqaba {
			t.Fatalf("father = %+v", x.Father)
		}
	}
}

func TestSearch_FatherOnly(t *testing.T) {
	f := newSearchFx(t)
	res, _, err := f.r.SearchV2(SearchParams{Father: "бүркіт", Limit: 20}, PublicViewer())
	if err != nil || len(res) != 1 || res[0].ID != f.qus3 {
		t.Fatalf("res=%+v err=%v", res, err)
	}
}

func TestSearch_RuFilter(t *testing.T) {
	f := newSearchFx(t)
	ru := f.kerey
	res, _, err := f.r.SearchV2(SearchParams{Q: "құсайын", RuID: &ru, Limit: 20}, PublicViewer())
	if err != nil || len(res) != 2 {
		t.Fatalf("res=%d err=%v", len(res), err)
	}
	zhuz := f.orta
	res, _, _ = f.r.SearchV2(SearchParams{Q: "құсайын", ZhuzID: &zhuz, Limit: 20}, PublicViewer())
	if len(res) != 3 {
		t.Fatalf("zhuz filter: %d", len(res))
	}
}

func TestSearch_HiddenAncestor(t *testing.T) {
	f := newSearchFx(t)
	if _, err := f.r.db.Exec("UPDATE persons SET access='private', created_by=9 WHERE id=$1", f.kerey); err != nil {
		t.Fatal(err)
	}
	res, _, err := f.r.SearchV2(SearchParams{Q: "Сақаба", Limit: 20}, PublicViewer())
	if err != nil || len(res) != 1 {
		t.Fatalf("res=%d err=%v", len(res), err)
	}
	if res[0].Generation != nil {
		t.Fatalf("generation = %d, want nil", *res[0].Generation)
	}
	if want := []string{"Сеңге"}; !eq(names(res[0].Path), want) {
		t.Fatalf("path = %v", names(res[0].Path))
	}
	b, _ := json.Marshal(res)
	if strings.Contains(string(b), "Керей") {
		t.Fatalf("hidden name leaked: %s", b)
	}
	// the owner of the hidden record sees the full chain
	res, _, _ = f.r.SearchV2(SearchParams{Q: "Сақаба", Limit: 20}, UserViewer(9))
	if res[0].Generation == nil || *res[0].Generation != 5 {
		t.Fatalf("owner generation = %v", res[0].Generation)
	}
	// a father filter by a hidden name must not match
	res, _, _ = f.r.SearchV2(SearchParams{Father: "Керей", Limit: 20}, PublicViewer())
	if len(res) != 0 {
		t.Fatalf("father filter matched hidden: %d", len(res))
	}
}

func TestSearch_FilterByHiddenRu(t *testing.T) {
	f := newSearchFx(t)
	if _, err := f.r.db.Exec("UPDATE persons SET access='private', created_by=9 WHERE id=$1", f.kerey); err != nil {
		t.Fatal(err)
	}
	ru := f.kerey
	res, _, err := f.r.SearchV2(SearchParams{Q: "құсайын", RuID: &ru, Limit: 20}, PublicViewer())
	if err != nil || len(res) != 0 {
		t.Fatalf("res=%d err=%v", len(res), err)
	}
}

func TestSearch_AltName(t *testing.T) {
	f := newSearchFx(t)
	res, _, err := f.r.SearchV2(SearchParams{Q: "шаң", Limit: 20}, PublicViewer())
	if err != nil || len(res) != 1 || res[0].ID != f.shany {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	res, _, _ = f.r.SearchV2(SearchParams{Q: "шаңия", Limit: 20}, PublicViewer())
	if len(res) != 1 {
		t.Fatalf("alt only: %d", len(res))
	}
}

func TestSearch_OrderAndLimit(t *testing.T) {
	f := newSearchFx(t)
	res, _, err := f.r.SearchV2(SearchParams{Q: "құсайын", Limit: 20}, PublicViewer())
	if err != nil || len(res) != 3 {
		t.Fatalf("res=%d err=%v", len(res), err)
	}
	// under Бүркіт = колено 5, under Сақаба = колено 6
	if res[0].ID != f.qus3 || *res[0].Generation != 5 || *res[1].Generation != 6 || *res[2].Generation != 6 {
		t.Fatalf("order/generations wrong: %d %d %d", *res[0].Generation, *res[1].Generation, *res[2].Generation)
	}
	one, _, _ := f.r.SearchV2(SearchParams{Q: "құсайын", Limit: 1}, PublicViewer())
	if len(one) != 1 || one[0].ID != f.qus3 {
		t.Fatalf("limit: %+v", one)
	}
}

func TestSearch_NullGenerationSortsLast(t *testing.T) {
	f := newSearchFx(t)
	if _, err := f.r.db.Exec("UPDATE persons SET access='private', created_by=9 WHERE id=$1", f.kerey); err != nil {
		t.Fatal(err)
	}
	res, _, _ := f.r.SearchV2(SearchParams{Q: "құсайын", Limit: 20}, PublicViewer())
	if len(res) != 3 || res[0].ID != f.qus3 || res[1].Generation != nil || res[2].Generation != nil {
		t.Fatalf("unexpected: %+v", res)
	}
}

func TestSearch_LikeWildcardsEscaped(t *testing.T) {
	f := newSearchFx(t)
	for _, q := range []string{"_", "%", `\`, "Қ_сайын"} {
		res, _, err := f.r.SearchV2(SearchParams{Q: q, Limit: 20}, PublicViewer())
		if err != nil || len(res) != 0 {
			t.Fatalf("q=%q res=%d err=%v", q, len(res), err)
		}
	}
	res, _, _ := f.r.SearchV2(SearchParams{Father: "_", Limit: 20}, PublicViewer())
	if len(res) != 0 {
		t.Fatalf("father wildcard matched %d", len(res))
	}
	// a literal underscore is still findable
	if _, err := f.r.db.Exec("UPDATE persons SET name='A_b' WHERE id=$1", f.burkit); err != nil {
		t.Fatal(err)
	}
	res, _, _ = f.r.SearchV2(SearchParams{Q: "a_b", Limit: 20}, PublicViewer())
	if len(res) != 1 || res[0].ID != f.burkit {
		t.Fatalf("literal underscore: %+v", res)
	}
}

func TestSearch_FatherThroughWifeInAnchor(t *testing.T) {
	f := newSearchFx(t)
	res, _, _ := f.r.SearchV2(SearchParams{Father: "сеңге", Limit: 20}, PublicViewer())
	// Сеңге's direct non-wife child Шаңырақ, wife Күн, and Сақаба (via wife)
	got := map[int]bool{}
	for _, x := range res {
		got[x.ID] = true
	}
	if len(res) != 3 || !got[f.shany] || !got[f.kun] || !got[f.saqaba] {
		t.Fatalf("res = %+v", got)
	}
}

func TestSearch_HiddenFatherIsNil(t *testing.T) {
	f := newSearchFx(t)
	if _, err := f.r.db.Exec("UPDATE persons SET access='private', created_by=9 WHERE id=$1", f.saqaba); err != nil {
		t.Fatal(err)
	}
	res, _, err := f.r.SearchV2(SearchParams{Q: "Құсайын", Limit: 20}, PublicViewer())
	if err != nil {
		t.Fatal(err)
	}
	for _, x := range res {
		if x.ID == f.qus3 {
			continue
		}
		if x.Father != nil || x.Generation != nil {
			t.Fatalf("hidden father leaked: %+v gen=%v", x.Father, x.Generation)
		}
	}
	b, _ := json.Marshal(res)
	if strings.Contains(string(b), "Сақаба") {
		t.Fatalf("hidden name leaked: %s", b)
	}
}

func TestSearch_HiddenRecordNeverReturned(t *testing.T) {
	f := newSearchFx(t)
	if _, err := f.r.db.Exec("UPDATE persons SET access='private', created_by=9 WHERE id=$1", f.kerey); err != nil {
		t.Fatal(err)
	}
	res, _, err := f.r.SearchV2(SearchParams{Q: "Керей", Limit: 20}, PublicViewer())
	if err != nil || len(res) != 0 {
		t.Fatalf("res=%d err=%v", len(res), err)
	}
	res, _, _ = f.r.SearchV2(SearchParams{Q: "Керей", Limit: 20}, UserViewer(9))
	if len(res) != 1 {
		t.Fatalf("owner: %d", len(res))
	}
}

func TestSearch_ReportsCandidateCap(t *testing.T) {
	f := newSearchFx(t)
	res, capped, err := f.r.SearchV2(SearchParams{Q: "құсайын", Limit: 20}, PublicViewer())
	if err != nil || capped || len(res) != 3 {
		t.Fatalf("small search: capped=%v n=%d err=%v", capped, len(res), err)
	}
	for i := 0; i < maxSearchCandidates+1; i++ {
		p := &models.Person{Name: "Зеддер", ParentID: &f.kerey, Access: "public", Status: "published", Kind: "person"}
		if err := f.r.Create(p, AllViewer()); err != nil {
			t.Fatal(err)
		}
	}
	_, capped, err = f.r.SearchV2(SearchParams{Q: "зеддер", Limit: 20}, PublicViewer())
	if err != nil || !capped {
		t.Fatalf("over-cap search: capped=%v err=%v", capped, err)
	}
	// exactly at the cap is not capped
	if _, err := f.r.db.Exec("DELETE FROM persons WHERE name='Зеддер' AND id = (SELECT MAX(id) FROM persons WHERE name='Зеддер')"); err != nil {
		t.Fatal(err)
	}
	_, capped, err = f.r.SearchV2(SearchParams{Q: "зеддер", Limit: 20}, PublicViewer())
	if err != nil || capped {
		t.Fatalf("at-cap search: capped=%v err=%v", capped, err)
	}
}

// A father-only search sends likeContains("") as $1; the candidate SQL must
// recognise exactly that value to skip the name LIKE (regressed once when the
// literal lost its second % in a Sprintf).
func TestSearchCandidatesSQL_FatherOnlyShortcut(t *testing.T) {
	empty := likeContains("")
	sql := searchCandidatesSQL(PublicViewer(), 3, 10)
	want := "$1::text = '" + empty + "'"
	if !strings.Contains(sql, want) {
		t.Fatalf("candidate SQL does not compare $1 with %q:\n%s", empty, sql)
	}
	// a one-character term is a different pattern, so it never takes the shortcut
	if likeContains("a") == empty {
		t.Fatal("a real term must not equal the empty pattern")
	}
}

// Filters apply before the 200-candidate cap: >200 same-name people outside the
// zhuz must not crowd out the few inside it.
func TestSearch_FilterBeforeCap(t *testing.T) {
	f := newSearchFx(t)
	// Same-name decoys under Алаш, outside Орта жүз. They have lower ids, so the
	// ORDER BY m.name, m.id tie-break puts them first and would cut the 200-candidate
	// window before the targets if filters ran after the cap.
	for i := 0; i < maxSearchCandidates+20; i++ {
		p := &models.Person{Name: "Бекзат", ParentID: &f.alash, Access: "public", Status: "published", Kind: "person"}
		if err := f.r.Create(p, AllViewer()); err != nil {
			t.Fatal(err)
		}
	}
	var inside [3]int
	for i := range inside {
		p := &models.Person{Name: "Бекзат", ParentID: &f.nayman, Access: "public", Status: "published", Kind: "person"}
		if err := f.r.Create(p, AllViewer()); err != nil {
			t.Fatal(err)
		}
		inside[i] = p.ID
	}
	zhuz := f.orta
	res, capped, err := f.r.SearchV2(SearchParams{Q: "бекзат", ZhuzID: &zhuz, Limit: 20}, PublicViewer())
	if err != nil || capped || len(res) != 3 {
		t.Fatalf("zhuz filter: n=%d capped=%v err=%v", len(res), capped, err)
	}
	for i, p := range res {
		if p.ID != inside[i] {
			t.Fatalf("zhuz filter: result %d is %d, want %d", i, p.ID, inside[i])
		}
	}
	// ru filter likewise, for an authenticated viewer (placeholder numbering)
	ru := f.nayman
	for _, v := range []Viewer{UserViewer(9), AllViewer()} {
		res, capped, err = f.r.SearchV2(SearchParams{Q: "бекзат", RuID: &ru, Limit: 20}, v)
		if err != nil || capped || len(res) != 3 {
			t.Fatalf("ru filter %+v: n=%d capped=%v err=%v", v, len(res), capped, err)
		}
	}
	// no filter: capped
	_, capped, _ = f.r.SearchV2(SearchParams{Q: "бекзат", Limit: 20}, PublicViewer())
	if !capped {
		t.Fatal("unfiltered search should be capped")
	}
	// a hidden zhuz yields nothing for the public
	if _, err := f.r.db.Exec("UPDATE persons SET access='private', created_by=9 WHERE id=$1", f.orta); err != nil {
		t.Fatal(err)
	}
	res, _, err = f.r.SearchV2(SearchParams{Q: "бекзат", ZhuzID: &zhuz, Limit: 20}, PublicViewer())
	if err != nil || len(res) != 0 {
		t.Fatalf("hidden zhuz: n=%d err=%v", len(res), err)
	}
}

func TestSearch_FilterHiddenIntermediateAncestor(t *testing.T) {
	f := newSearchFx(t)
	if _, err := f.r.db.Exec("UPDATE persons SET access='private', created_by=9 WHERE id=$1", f.burkit); err != nil {
		t.Fatal(err)
	}
	zhuz := f.orta
	res, _, err := f.r.SearchV2(SearchParams{Q: "құсайын", ZhuzID: &zhuz, Limit: 20}, PublicViewer())
	if err != nil || len(res) != 2 {
		t.Fatalf("public: n=%d err=%v", len(res), err)
	}
	res, _, _ = f.r.SearchV2(SearchParams{Q: "құсайын", ZhuzID: &zhuz, Limit: 20}, UserViewer(9))
	if len(res) != 3 {
		t.Fatalf("owner: n=%d", len(res))
	}
}

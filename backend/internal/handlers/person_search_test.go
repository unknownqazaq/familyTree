package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"family-tree/internal/models"
	"family-tree/internal/repository"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

// searchRepo implements only SearchV2; embedding the interface leaves the
// rest nil (any other call would panic, which these tests must never reach).
type searchRepo struct {
	services.PersonRepository
	got    repository.SearchParams
	calls  int
	n      int // how many results to return (0 = none)
	capped bool
}

func (m *searchRepo) SearchV2(p repository.SearchParams, v repository.Viewer) ([]models.SearchResult, bool, error) {
	m.got = p
	m.calls++
	if m.n == 0 {
		return nil, m.capped, nil
	}
	out := make([]models.SearchResult, m.n)
	for i := range out {
		out[i].ID = i + 1
	}
	return out, m.capped, nil
}

func doSearch(t *testing.T, query string) (*httptest.ResponseRecorder, *searchRepo) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	repo := &searchRepo{}
	h := NewPersonHandler(services.NewPersonService(repo))
	r := gin.New()
	r.GET("/search", h.SearchPersons)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/search"+query, nil))
	return w, repo
}

func TestSearchPersons_RequiresQueryOrFather(t *testing.T) {
	w, repo := doSearch(t, "?q=&father=")
	if w.Code != 400 || !strings.Contains(w.Body.String(), "search query required") || repo.calls != 0 {
		t.Fatalf("code=%d body=%s calls=%d", w.Code, w.Body, repo.calls)
	}
}

func TestSearchPersons_InvalidFilter(t *testing.T) {
	for _, q := range []string{"?q=ab&zhuz_id=x", "?q=ab&ru_id=1.5", "?q=ab&zhuz_id=2147483648", "?q=ab&ru_id=0", "?q=ab&ru_id=-3"} {
		w, repo := doSearch(t, q)
		if w.Code != 400 || !strings.Contains(w.Body.String(), "invalid filter") || repo.calls != 0 {
			t.Fatalf("%s: code=%d body=%s", q, w.Code, w.Body)
		}
	}
}

func TestSearchPersons_PassesParams(t *testing.T) {
	w, repo := doSearch(t, "?father=abc&zhuz_id=3&ru_id=4")
	if w.Code != 200 || strings.TrimSpace(w.Body.String()) != "[]" {
		t.Fatalf("code=%d body=%s", w.Code, w.Body)
	}
	g := repo.got
	if g.Father != "abc" || g.Q != "" || g.Limit != 21 || g.ZhuzID == nil || *g.ZhuzID != 3 || g.RuID == nil || *g.RuID != 4 {
		t.Fatalf("params = %+v", g)
	}
}

func TestSearchPersons_TooShort(t *testing.T) {
	for _, q := range []string{"?q=a", "?q=%20a%20", "?q=ab&father=x", "?father=%D2%A3"} {
		w, repo := doSearch(t, q)
		if w.Code != 400 || !strings.Contains(w.Body.String(), "query too short") || repo.calls != 0 {
			t.Fatalf("%s: code=%d body=%s", q, w.Code, w.Body)
		}
	}
	if w, _ := doSearch(t, "?q=%D2%B1%D2%B1"); w.Code != 200 { // 2 runes, 4 bytes
		t.Fatalf("two runes rejected: %d", w.Code)
	}
}

func searchWith(t *testing.T, n int) (*httptest.ResponseRecorder, *searchRepo) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	repo := &searchRepo{n: n}
	h := NewPersonHandler(services.NewPersonService(repo))
	r := gin.New()
	r.GET("/search", h.SearchPersons)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/search?q=ab", nil))
	return w, repo
}

func TestSearchPersons_TruncatesToLimitAndFlags(t *testing.T) {
	w, repo := searchWith(t, 21)
	if repo.got.Limit != 21 {
		t.Fatalf("repo asked for %d, want 21 (limit+1)", repo.got.Limit)
	}
	var got []models.SearchResult
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil || len(got) != 20 {
		t.Fatalf("len=%d err=%v", len(got), err)
	}
	if w.Header().Get("X-Search-Truncated") != "true" {
		t.Fatalf("header = %q", w.Header().Get("X-Search-Truncated"))
	}
}

func TestSearchPersons_NotTruncatedAtLimit(t *testing.T) {
	w, _ := searchWith(t, 20)
	var got []models.SearchResult
	_ = json.Unmarshal(w.Body.Bytes(), &got)
	if len(got) != 20 || w.Header().Get("X-Search-Truncated") != "" {
		t.Fatalf("len=%d header=%q", len(got), w.Header().Get("X-Search-Truncated"))
	}
}

func TestSearchPersons_FlagsCandidateCap(t *testing.T) {
	gin.SetMode(gin.TestMode)
	repo := &searchRepo{n: 2, capped: true}
	h := NewPersonHandler(services.NewPersonService(repo))
	r := gin.New()
	r.GET("/search", h.SearchPersons)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/search?q=ab", nil))
	if w.Code != 200 || w.Header().Get("X-Search-Truncated") != "true" {
		t.Fatalf("code=%d header=%q", w.Code, w.Header().Get("X-Search-Truncated"))
	}
}

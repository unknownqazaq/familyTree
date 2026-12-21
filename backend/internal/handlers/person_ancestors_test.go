package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"family-tree/internal/models"
	"family-tree/internal/repository"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

// chainRepo: 3 → 2 → 1, with 2 private (an anonymous caller may not see it).
type chainRepo struct {
	services.PersonRepository
	persons map[int]models.Person
}

func (m *chainRepo) GetByID(id int) (*models.Person, error) {
	p, ok := m.persons[id]
	if !ok {
		return nil, errors.New("not found")
	}
	return &p, nil
}
func (m *chainRepo) CanAccess(int, int) (bool, error)                        { return false, nil }
func (m *chainRepo) Counts(int, repository.Viewer) (int, int, error)         { return 0, 0, nil }
func (m *chainRepo) HasVisibleChildren(int, repository.Viewer) (bool, error) { return false, nil }

func getAncestors(t *testing.T, repo *chainRepo, id string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/persons/:id/ancestors", NewPersonHandler(services.NewPersonService(repo)).GetAncestors)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/persons/"+id+"/ancestors", nil))
	return w
}

func newChainRepo() *chainRepo {
	one, two := 1, 2
	return &chainRepo{persons: map[int]models.Person{
		1: {ID: 1, Access: "public", Status: "published"},
		2: {ID: 2, ParentID: &one, Access: "private", Status: "published"},
		3: {ID: 3, ParentID: &two, Access: "public", Status: "published"},
	}}
}

func TestGetAncestors_EndsWithTheStatusGetPersonWouldGive(t *testing.T) {
	w := getAncestors(t, newChainRepo(), "3")
	var body struct {
		Persons []models.Person `json:"persons"`
		Stop    *struct {
			ID     int `json:"id"`
			Status int `json:"status"`
		} `json:"stop"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil {
		t.Fatalf("code=%d body=%s", w.Code, w.Body)
	}
	if len(body.Persons) != 1 || body.Persons[0].ID != 3 {
		t.Fatalf("persons %+v", body.Persons)
	}
	if body.Stop == nil || body.Stop.ID != 2 || body.Stop.Status != http.StatusForbidden {
		t.Fatalf("stop %+v", body.Stop)
	}
}

func TestGetAncestors_WholeChainHasNullStop(t *testing.T) {
	repo := newChainRepo()
	p := repo.persons[2]
	p.Access = "public"
	repo.persons[2] = p
	w := getAncestors(t, repo, "3")
	var body map[string]json.RawMessage
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || string(body["stop"]) != "null" {
		t.Fatalf("code=%d body=%s", w.Code, w.Body)
	}
	var chain []models.Person
	if err := json.Unmarshal(body["persons"], &chain); err != nil || len(chain) != 3 ||
		chain[0].ID != 3 || chain[1].ID != 2 || chain[2].ID != 1 {
		t.Fatalf("persons %s", body["persons"])
	}
}

func TestGetAncestors_PersonItselfAnswersAsGetPerson(t *testing.T) {
	for id, want := range map[string]int{"2": http.StatusForbidden, "9": http.StatusNotFound, "x": http.StatusBadRequest} {
		if w := getAncestors(t, newChainRepo(), id); w.Code != want {
			t.Fatalf("id %s: code=%d want %d body=%s", id, w.Code, want, w.Body)
		}
	}
}

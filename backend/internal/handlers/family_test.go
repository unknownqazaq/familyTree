package handlers

import (
	"database/sql"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"family-tree/internal/models"
	"family-tree/internal/repository"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

type familyRepo struct {
	err    error
	viewer repository.Viewer
}

func (m *familyRepo) GetFamily(id int, v repository.Viewer) (*models.Family, error) {
	m.viewer = v
	if m.err != nil {
		return nil, m.err
	}
	return &models.Family{Head: models.FamilyMember{ID: id}}, nil
}

// hiddenPersonRepo holds one person whom the caller cannot see.
type hiddenPersonRepo struct{ services.PersonRepository }

func (hiddenPersonRepo) GetByID(id int) (*models.Person, error) {
	return &models.Person{ID: id, Access: "private", Status: "published"}, nil
}
func (hiddenPersonRepo) CanAccess(int, int) (bool, error) { return false, nil }

func getAs(role, path string, h gin.HandlerFunc) *httptest.ResponseRecorder {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/x/:id", func(c *gin.Context) {
		c.Set("user_id", 8)
		c.Set("role", role)
		h(c)
	})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	return w
}

func getFamily(repo *familyRepo, role, path string) *httptest.ResponseRecorder {
	return getAs(role, path, NewFamilyHandler(services.NewFamilyService(repo)).GetFamily)
}

// The repository answers ErrNotVisible for a hidden and for a missing person
// (TestFamily_HiddenPeople); the page of a hidden person sets the wording.
func TestGetFamily_HiddenLooksLikeMissing(t *testing.T) {
	page := getAs("user", "/x/5", NewPersonHandler(services.NewPersonService(hiddenPersonRepo{})).GetPerson)
	w := getFamily(&familyRepo{err: repository.ErrNotVisible}, "user", "/x/5")
	if w.Code != page.Code || w.Body.String() != page.Body.String() {
		t.Fatalf("family: %d %s, person: %d %s", w.Code, w.Body, page.Code, page.Body)
	}
	if w.Code != http.StatusForbidden {
		t.Fatalf("code = %d", w.Code)
	}
}

func TestGetFamily_Statuses(t *testing.T) {
	if w := getFamily(&familyRepo{}, "user", "/x/5"); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"head":{"id":5`) {
		t.Errorf("ok: %d %s", w.Code, w.Body)
	}
	for _, id := range []string{"abc", "99999999999"} {
		if w := getFamily(&familyRepo{}, "user", "/x/"+id); w.Code != http.StatusBadRequest {
			t.Errorf("id %s: %d %s", id, w.Code, w.Body)
		}
	}
	for _, err := range []error{errors.New("pq: secret detail"), sql.ErrNoRows} {
		w := getFamily(&familyRepo{err: err}, "user", "/x/5")
		if w.Code != http.StatusInternalServerError || strings.Contains(w.Body.String(), err.Error()) {
			t.Errorf("%v: %d %s", err, w.Code, w.Body)
		}
	}
}

func TestGetFamily_Viewer(t *testing.T) {
	for role, all := range map[string]bool{"user": false, "staff": true, "admin": true} {
		repo := &familyRepo{}
		getFamily(repo, role, "/x/5")
		if want := (repository.Viewer{UserID: 8, All: all}); repo.viewer != want {
			t.Errorf("%s: viewer = %+v, want %+v", role, repo.viewer, want)
		}
	}
}

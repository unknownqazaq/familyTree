package handlers

import (
	"database/sql"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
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
	save   repository.FamilySave
}

func (m *familyRepo) GetFamily(id int, v repository.Viewer) (*models.Family, error) {
	m.viewer = v
	if m.err != nil {
		return nil, m.err
	}
	return &models.Family{Head: models.FamilyMember{ID: id}}, nil
}

// SaveFamily plans for a family of nobody but the head.
func (m *familyRepo) SaveFamily(s repository.FamilySave, plan func(*models.Family, map[int]models.FamilyMember) (models.FamilyPlan, error)) (repository.SaveResult, error) {
	m.save = s
	if m.err != nil {
		return repository.SaveResult{}, m.err
	}
	_, err := plan(&models.Family{Head: models.FamilyMember{ID: s.ID, Access: "public", Status: "published"}}, nil)
	request := 3
	return repository.SaveResult{RequestID: &request, Created: map[string]int{"n1": 6}}, err
}

// hiddenPersonRepo holds one person whom the caller cannot see.
type hiddenPersonRepo struct{ services.PersonRepository }

func (hiddenPersonRepo) GetByID(id int) (*models.Person, error) {
	return &models.Person{ID: id, Access: "private", Status: "published"}, nil
}
func (hiddenPersonRepo) CanAccess(int, int) (bool, error) { return false, nil }

func getAs(role, path string, h gin.HandlerFunc) *httptest.ResponseRecorder {
	return sendAs(role, http.MethodGet, path, "", h)
}

func sendAs(role, method, path, body string, h gin.HandlerFunc) *httptest.ResponseRecorder {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Handle(method, "/x/:id", func(c *gin.Context) {
		c.Set("user_id", 8)
		c.Set("role", role)
		h(c)
	})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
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

func TestSaveFamily_Statuses(t *testing.T) {
	put := func(repo *familyRepo, role, path, body string) *httptest.ResponseRecorder {
		return sendAs(role, http.MethodPut, path, body, NewFamilyHandler(services.NewFamilyService(repo)).SaveFamily)
	}
	const ok = `{"base":"v","source":" Book ","changes":[{"op":"add","key":"n1","parent":{"id":5},"name":"New"}]}`
	for _, tc := range []struct {
		name, path, body string
		err              error
		code             int
		want             string
	}{
		{"saved", "/x/5", ok, nil, 200, `{"request_id":3,"created":{"n1":6}}`},
		{"refused, existing", "/x/5", `{"changes":[{"op":"change","id":77,"name":"X"}]}`, nil, 400, `{"error":"bad_ref","ref":{"id":77}}`},
		{"refused, new", "/x/5", `{"changes":[{"op":"add","key":"n1","parent":{"id":5},"name":" "}]}`, nil, 400, `{"error":"name_required","ref":{"key":"n1"}}`},
		{"long source", "/x/5", `{"source":"` + strings.Repeat("a", 501) + `"}`, nil, 400, `{"error":"source_too_long","ref":{}}`},
		{"cycle found by the database", "/x/5", ok, &repository.StepError{Ref: models.Ref{ID: 5}, Err: repository.ErrParentCycle}, 400, `{"error":"parent_is_descendant","ref":{"id":5}}`},
		{"in another's request", "/x/5", ok, &repository.StepError{Ref: models.Ref{ID: 5}, Err: repository.ErrInRequest}, 400, `{"error":"locked","ref":{"id":5}}`},
		{"not visible", "/x/5", ok, repository.ErrNotVisible, 403, `{"error":"access denied"}`},
		{"changed", "/x/5", ok, repository.ErrFamilyChanged, 409, `{"error":"family changed"}`},
		{"failure", "/x/5", ok, errors.New("pq: secret detail"), 500, `{"error":"failed to save family"}`},
		{"bad id", "/x/99999999999", ok, nil, 400, `{"error":"invalid id"}`},
		{"no body", "/x/5", "", nil, 400, ""},
		{"huge body", "/x/5", `{"base":"` + strings.Repeat("a", 1<<20) + `"}`, nil, 413, `{"error":"request too large"}`},
	} {
		w := put(&familyRepo{err: tc.err}, "user", tc.path, tc.body)
		if w.Code != tc.code || tc.want != "" && w.Body.String() != tc.want {
			t.Errorf("%s: %d %s, want %d %s", tc.name, w.Code, w.Body, tc.code, tc.want)
		}
	}

	refs := func(n int) string {
		return `{"changes":[{"op":"order","parent":{"id":5},"children":[` + strings.TrimSuffix(strings.Repeat(`{"key":"k"},`, n-1), ",") + `]}]}`
	}
	for n, reached := range map[int]bool{1000: true, 1001: false} {
		repo := &familyRepo{}
		w := put(repo, "user", "/x/5", refs(n))
		if w.Code != 400 || strings.Contains(w.Body.String(), "too_many") == reached || (repo.save.ID != 0) != reached {
			t.Errorf("%d references: %d %s, reached the repository: %v", n, w.Code, w.Body, repo.save.ID != 0)
		}
	}

	var logged strings.Builder
	log.SetOutput(&logged)
	defer log.SetOutput(os.Stderr)
	put(&familyRepo{err: errors.New("put cause")}, "user", "/x/5", ok)
	getFamily(&familyRepo{err: errors.New("get cause")}, "user", "/x/5")
	if !strings.Contains(logged.String(), "put cause") || !strings.Contains(logged.String(), "get cause") {
		t.Errorf("logged %q", logged.String())
	}

	for role, staff := range map[string]bool{"user": false, "staff": true, "admin": true} {
		repo := &familyRepo{}
		put(repo, role, "/x/5", ok)
		if s := repo.save; s.By != (repository.Editor{UserID: 8, Staff: staff}) || s.ID != 5 || s.Base != "v" || s.Source == nil || *s.Source != "Book" {
			t.Errorf("%s: %+v", role, s)
		}
	}
}

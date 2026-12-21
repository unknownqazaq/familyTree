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

	"family-tree/internal/middleware"
	"family-tree/internal/models"
	"family-tree/internal/repository"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

type familyRepo struct {
	err    error
	viewer repository.Viewer
	save   repository.FamilySave
	limit  int
	decided
}

type decided struct {
	request, moderator int
	version            string
	accept             []int
	note               *string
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

func (m *familyRepo) MyRequests(userID, limit int) ([]models.Request, error) {
	m.viewer.UserID, m.limit = userID, limit
	return []models.Request{}, m.err
}

func (m *familyRepo) MyRequest(id, userID int) (*models.Request, error) {
	m.viewer.UserID = userID
	if m.err != nil {
		return nil, m.err
	}
	return &models.Request{ID: id, Status: "open", Seen: true, Items: []models.RequestItem{{ID: 2, RequestID: id, Action: "delete"}}}, nil
}

func (m *familyRepo) WithdrawRequest(_, userID int) error {
	m.viewer.UserID = userID
	return m.err
}

func (m *familyRepo) UnseenRequests(userID int) (int, error) {
	m.viewer.UserID = userID
	return 4, m.err
}

func (m *familyRepo) MarkRequestsSeen(userID int) error {
	m.viewer.UserID = userID
	return m.err
}

func (m *familyRepo) GetRequestCards(limit int) ([]models.RequestCard, error) {
	m.limit = limit
	return []models.RequestCard{{
		Request: models.Request{ID: 5, Status: "open", Seen: true}, Path: []models.PersonRef{}, Version: "v",
		Items: []models.CardItem{{RequestItem: models.RequestItem{ID: 2, Action: "delete"}, Texts: map[string]string{}, Warnings: []string{}, Blocked: "gone", Needs: []int{}}},
	}}, m.err
}

func (m *familyRepo) DecideRequest(id int, version string, accept []int, note *string, moderator int) (string, error) {
	m.decided = decided{id, moderator, version, accept, note}
	return "partial", m.err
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
		{"refused, existing", "/x/5", `{"base":"v","changes":[{"op":"change","id":77,"name":"X"}]}`, nil, 400, `{"error":"bad_ref","ref":{"id":77}}`},
		{"refused, new", "/x/5", `{"base":"v","changes":[{"op":"add","key":"n1","parent":{"id":5},"name":" "}]}`, nil, 400, `{"error":"name_required","ref":{"key":"n1"}}`},
		{"long source", "/x/5", `{"base":"v","changes":[],"source":"` + strings.Repeat("a", 501) + `"}`, nil, 400, `{"error":"source_too_long","ref":{}}`},
		{"cycle found by the database", "/x/5", ok, &repository.StepError{Ref: models.Ref{ID: 5}, Err: repository.ErrParentCycle}, 400, `{"error":"parent_is_descendant","ref":{"id":5}}`},
		{"in another's request", "/x/5", ok, &repository.StepError{Ref: models.Ref{ID: 5}, Err: repository.ErrInRequest}, 400, `{"error":"locked","ref":{"id":5}}`},
		{"not visible", "/x/5", ok, repository.ErrNotVisible, 403, `{"error":"access denied"}`},
		{"changed", "/x/5", ok, repository.ErrFamilyChanged, 409, `{"error":"family changed"}`},
		{"failure", "/x/5", ok, errors.New("pq: secret detail"), 500, `{"error":"failed to save family"}`},
		{"bad id", "/x/99999999999", ok, nil, 400, `{"error":"invalid id"}`},
		{"no body", "/x/5", "", nil, 400, ""},
		{"no base", "/x/5", `{"changes":[]}`, nil, 400, ""},
		{"no changes: a draft is never dropped by a field left out", "/x/5", `{"base":"v"}`, nil, 400, ""},
		{"changes null", "/x/5", `{"base":"v","changes":null}`, nil, 400, ""},
		{"empty changes withdraw", "/x/5", `{"base":"v","changes":[]}`, nil, 200, ""},
		{"huge body", "/x/5", `{"base":"` + strings.Repeat("a", 1<<20) + `"}`, nil, 413, `{"error":"request too large"}`},
	} {
		w := put(&familyRepo{err: tc.err}, "user", tc.path, tc.body)
		if w.Code != tc.code || tc.want != "" && w.Body.String() != tc.want {
			t.Errorf("%s: %d %s, want %d %s", tc.name, w.Code, w.Body, tc.code, tc.want)
		}
	}

	refs := func(n int) string {
		return `{"base":"v","changes":[{"op":"order","parent":{"id":5},"children":[` + strings.TrimSuffix(strings.Repeat(`{"key":"k"},`, n-1), ",") + `]}]}`
	}
	// An empty list reaches the repository as a save with no changes: the withdrawal.
	withdraw := &familyRepo{}
	if w := put(withdraw, "user", "/x/5", `{"base":"v","changes":[]}`); w.Code != 200 || withdraw.save.ID != 5 || len(withdraw.save.Ops) != 0 {
		t.Errorf("withdraw: %d %s, saved %+v", w.Code, w.Body, withdraw.save)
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

func TestRequests_Statuses(t *testing.T) {
	const (
		list     = "failed to get requests"
		one      = "failed to get request"
		withdraw = "failed to withdraw request"
		unseen   = "failed to count requests"
		seen     = "failed to mark requests seen"
	)
	handlers := map[string]func(*FamilyHandler) gin.HandlerFunc{
		list:     func(h *FamilyHandler) gin.HandlerFunc { return h.MyRequests },
		one:      func(h *FamilyHandler) gin.HandlerFunc { return h.MyRequest },
		withdraw: func(h *FamilyHandler) gin.HandlerFunc { return h.WithdrawRequest },
		unseen:   func(h *FamilyHandler) gin.HandlerFunc { return h.UnseenRequests },
		seen:     func(h *FamilyHandler) gin.HandlerFunc { return h.MarkRequestsSeen },
	}
	send := func(repo *familyRepo, which, path string) *httptest.ResponseRecorder {
		return getAs("user", path, handlers[which](NewFamilyHandler(services.NewFamilyService(repo))))
	}
	for _, tc := range []struct {
		which, path string
		err         error
		code        int
		want        string
	}{
		{list, "/x/5", nil, 200, `[]`},
		{one, "/x/5", nil, 200, `{"id":5,"family_id":null,"family_name":"","source":null,"status":"open","note":null,` +
			`"created_at":"0001-01-01T00:00:00Z","updated_at":"0001-01-01T00:00:00Z","decided_at":null,"seen":true,"items":[` +
			`{"id":2,"action":"delete","family_id":null,"family_name":"","person_id":null,"before":null,"after":null,"result":null}]}`},
		{one, "/x/5", repository.ErrNoRequest, 404, `{"error":"request not found"}`},
		{one, "/x/99999999999", nil, 400, `{"error":"invalid id"}`},
		{withdraw, "/x/5", nil, 200, `{"message":"request withdrawn"}`},
		{withdraw, "/x/5", repository.ErrNoRequest, 404, `{"error":"request not found"}`},
		{withdraw, "/x/5", repository.ErrRequestClosed, 409, `{"error":"request closed"}`},
		{withdraw, "/x/5", repository.ErrFamilyChanged, 409, `{"error":"family changed"}`},
		{withdraw, "/x/5", &repository.HasOthersError{Names: []string{"Айдос"}}, 409, `{"error":"has others","names":["Айдос"]}`},
		{withdraw, "/x/abc", nil, 400, `{"error":"invalid id"}`},
		{unseen, "/x/5", nil, 200, `{"count":4}`},
		{seen, "/x/5", nil, 200, `{"message":"requests seen"}`},
	} {
		repo := &familyRepo{err: tc.err}
		w := send(repo, tc.which, tc.path)
		if w.Code != tc.code || w.Body.String() != tc.want {
			t.Errorf("%s, %v: %d %s, want %d %s", tc.which, tc.err, w.Code, w.Body, tc.code, tc.want)
		}
		if tc.code != 400 && repo.viewer.UserID != 8 {
			t.Errorf("%s: asked as %d", tc.which, repo.viewer.UserID)
		}
		if tc.which == list && repo.limit != 100 {
			t.Errorf("limit %d", repo.limit)
		}
	}

	var logged strings.Builder
	log.SetOutput(&logged)
	defer log.SetOutput(os.Stderr)
	for which := range handlers {
		logged.Reset()
		w := send(&familyRepo{err: errors.New("pq: secret detail")}, which, "/x/5")
		if w.Code != 500 || w.Body.String() != `{"error":"`+which+`"}` || !strings.Contains(logged.String(), "secret detail") {
			t.Errorf("%s: %d %s, logged %q", which, w.Code, w.Body, logged.String())
		}
	}
}

func TestDecideRequest_Statuses(t *testing.T) {
	put := func(repo *familyRepo, path, body string) *httptest.ResponseRecorder {
		return sendAs("staff", http.MethodPut, path, body, NewFamilyHandler(services.NewFamilyService(repo)).DecideRequest)
	}
	const ok = `{"version":"v","accept":[3,2],"note":" Why? "}`
	for _, tc := range []struct {
		name, path, body string
		err              error
		code             int
		want             string
	}{
		{"decided", "/x/5", ok, nil, 200, `{"status":"partial"}`},
		{"changed", "/x/5", ok, repository.ErrFamilyChanged, 409, `{"error":"request changed"}`},
		{"missing", "/x/5", ok, repository.ErrNoRequest, 404, `{"error":"request not found"}`},
		{"bad selection", "/x/5", ok, repository.ErrBadSelection, 400, `{"error":"bad selection"}`},
		{"long note", "/x/5", `{"version":"v","accept":[],"note":"` + strings.Repeat("ә", 501) + `"}`, nil, 400, `{"error":"note too long"}`},
		{"failure", "/x/5", ok, errors.New("pq: secret detail"), 500, `{"error":"failed to decide request"}`},
		{"bad id", "/x/99999999999", ok, nil, 400, `{"error":"invalid id"}`},
		{"nothing said of what to accept", "/x/5", `{"version":"v"}`, nil, 400, ""},
		{"no version", "/x/5", `{"accept":[]}`, nil, 400, ""},
		{"no body", "/x/5", "", nil, 400, ""},
		{"huge body", "/x/5", `{"version":"` + strings.Repeat("a", 1<<20) + `"}`, nil, 413, `{"error":"request too large"}`},
	} {
		w := put(&familyRepo{err: tc.err}, tc.path, tc.body)
		if w.Code != tc.code || tc.want != "" && w.Body.String() != tc.want {
			t.Errorf("%s: %d %s, want %d %s", tc.name, w.Code, w.Body, tc.code, tc.want)
		}
	}
	repo := &familyRepo{}
	put(repo, "/x/5", ok)
	if d := repo.decided; d.request != 5 || d.moderator != 8 || d.version != "v" || len(d.accept) != 2 || d.note == nil || *d.note != "Why?" {
		t.Errorf("decided %+v", d)
	}
	repo = &familyRepo{}
	if w := put(repo, "/x/5", `{"version":"v","accept":[],"note":"  "}`); w.Code != 200 || repo.decided.note != nil || repo.request != 5 {
		t.Errorf("decline everything: %d, %+v", w.Code, repo.decided)
	}

	var logged strings.Builder
	log.SetOutput(&logged)
	defer log.SetOutput(os.Stderr)
	put(&familyRepo{err: errors.New("put cause")}, "/x/5", ok)
	getAs("staff", "/x/5", NewFamilyHandler(services.NewFamilyService(&familyRepo{err: errors.New("get cause")})).OpenRequests)
	if !strings.Contains(logged.String(), "put cause") || !strings.Contains(logged.String(), "get cause") {
		t.Errorf("logged %q", logged.String())
	}
}

func TestOpenRequests_Shape(t *testing.T) {
	repo := &familyRepo{}
	w := getAs("staff", "/x/5", NewFamilyHandler(services.NewFamilyService(repo)).OpenRequests)
	want := `[{"id":5,"family_id":null,"family_name":"","source":null,"status":"open","note":null,` +
		`"created_at":"0001-01-01T00:00:00Z","updated_at":"0001-01-01T00:00:00Z","decided_at":null,"seen":true,` +
		`"author":null,"generation":null,"path":[],"version":"v","items":[` +
		`{"id":2,"action":"delete","family_id":null,"family_name":"","person_id":null,"before":null,"after":null,"result":null,` +
		`"now":null,"texts":{},"warnings":[],"children_count":0,"blocked":"gone","needs":[]}]}]`
	if w.Code != 200 || w.Body.String() != want || repo.limit != 100 {
		t.Errorf("%d %s, limit %d", w.Code, w.Body, repo.limit)
	}
}

// The same guards as around the /admin routes in cmd/server.
func TestModerationOfRequests_StaffOnly(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for role, code := range map[string]int{"user": 403, "staff": 200, "admin": 200} {
		repo := &familyRepo{}
		h := NewFamilyHandler(services.NewFamilyService(repo))
		r := gin.New()
		admin := r.Group("/api/admin", func(c *gin.Context) { c.Set("user_id", 8); c.Set("role", role) }, middleware.RoleMiddleware("admin", "staff"))
		admin.GET("/requests", h.OpenRequests)
		admin.PUT("/requests/:id", h.DecideRequest)
		for _, req := range []*http.Request{
			httptest.NewRequest(http.MethodGet, "/api/admin/requests", nil),
			httptest.NewRequest(http.MethodPut, "/api/admin/requests/5", strings.NewReader(`{"version":"v","accept":[]}`)),
		} {
			w := httptest.NewRecorder()
			r.ServeHTTP(w, req)
			if w.Code != code {
				t.Errorf("%s, %s: %d, want %d", role, req.Method, w.Code, code)
			}
		}
		if reached := repo.limit != 0 || repo.request != 0; reached != (code == 200) {
			t.Errorf("%s: reached the repository: %v", role, reached)
		}
	}
}

package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"family-tree/internal/models"
	"family-tree/internal/repository"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

// lockedRepo answers every write of a person with the lock of an open request.
type lockedRepo struct {
	services.PersonRepository
}

// Person 7 is somebody else's private record.
func (lockedRepo) GetByID(id int) (*models.Person, error) {
	uid := 1
	if id == 7 {
		uid = 9
	}
	return &models.Person{ID: id, Kind: "person", Gender: "m", Access: "private", Status: "published", CreatedBy: &uid}, nil
}
func (lockedRepo) GetChildren(int) ([]models.Person, error)             { return nil, nil }
func (lockedRepo) GetChildrenForUser(int, int) ([]models.Person, error) { return nil, nil }
func (lockedRepo) WasShown(int) (bool, error)                           { return false, nil }
func (lockedRepo) Create(*models.Person, repository.Viewer) error       { return repository.ErrInRequest }
func (lockedRepo) Update(*models.Person, repository.Editor) error       { return repository.ErrInRequest }
func (lockedRepo) DeleteUnpublished(int) error                          { return repository.ErrInRequest }
func (lockedRepo) Delete(int) error                                     { return repository.ErrInRequest }
func (lockedRepo) CanAccess(id, userID int) (bool, error)               { return userID == 1 && id != 7, nil }

func serveLocked(t *testing.T, role, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	return serveLockedAs(t, 1, role, method, path, body)
}

func serveLockedAs(t *testing.T, userID int, role, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	h := NewPersonHandler(services.NewPersonService(lockedRepo{}))
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("user_id", userID)
		c.Set("role", role)
	})
	r.POST("/persons", h.CreatePerson)
	r.PUT("/persons/:id", h.UpdatePerson)
	r.DELETE("/persons/:id", h.DeletePerson)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
	return w
}

// Creating under, moving and deleting a person of an open request: 409, staff
// included, with the reason the pages explain.
func TestPersonInRequest_IsAConflict(t *testing.T) {
	for _, role := range []string{"user", "admin"} {
		for _, c := range []struct{ method, path, body string }{
			{http.MethodPost, "/persons", `{"name":"Grandson","parent_id":5}`},
			{http.MethodPut, "/persons/5", `{"parent_id":3}`},
			{http.MethodDelete, "/persons/5", ""},
		} {
			w := serveLocked(t, role, c.method, c.path, c.body)
			if w.Code != http.StatusConflict || strings.TrimSpace(w.Body.String()) != `{"error":"person in request"}` {
				t.Errorf("%s %s %s: code=%d body=%s", role, c.method, c.path, w.Code, w.Body)
			}
		}
	}
}

// Whoever does not see the parent is not told of his request.
func TestCreate_UnderAHiddenParentIsNotFound(t *testing.T) {
	w := serveLockedAs(t, 2, "user", http.MethodPost, "/persons", `{"name":"Grandson","parent_id":5}`)
	if w.Code != http.StatusBadRequest || strings.TrimSpace(w.Body.String()) != `{"error":"parent not found"}` {
		t.Fatalf("code=%d body=%s", w.Code, w.Body)
	}
}

// Moving under a new parent whom the editor does not see: as in create.
func TestUpdate_UnderAHiddenParentIsNotFound(t *testing.T) {
	w := serveLocked(t, "user", http.MethodPut, "/persons/5", `{"parent_id":7}`)
	if w.Code != http.StatusBadRequest || strings.TrimSpace(w.Body.String()) != `{"error":"parent not found"}` {
		t.Fatalf("code=%d body=%s", w.Code, w.Body)
	}
}

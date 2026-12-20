package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"family-tree/internal/models"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

type deleteRepo struct {
	services.PersonRepository
	children []models.Person
	deleted  bool
}

func (m *deleteRepo) GetByID(id int) (*models.Person, error) {
	uid := 1
	return &models.Person{ID: id, Kind: "person", CreatedBy: &uid}, nil
}
func (m *deleteRepo) GetChildren(int) ([]models.Person, error) { return m.children, nil }

// The test user created every child, so all of them are visible to them.
func (m *deleteRepo) GetChildrenForUser(int, int) ([]models.Person, error) {
	return m.children, nil
}
func (m *deleteRepo) Delete(int) error                         { m.deleted = true; return nil }

func doDelete(t *testing.T, repo *deleteRepo) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	h := NewPersonHandler(services.NewPersonService(repo))
	r := gin.New()
	r.DELETE("/persons/:id", func(c *gin.Context) {
		c.Set("user_id", 1)
		c.Set("role", "user")
		h.DeletePerson(c)
	})
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, "/persons/5", nil))
	return w
}

func TestDeletePerson_WithWivesConflict(t *testing.T) {
	repo := &deleteRepo{children: []models.Person{{ID: 9, Kind: "wife"}}}
	w := doDelete(t, repo)
	if w.Code != http.StatusConflict {
		t.Fatalf("code=%d body=%s", w.Code, w.Body)
	}
	if got := strings.TrimSpace(w.Body.String()); got != `{"error":"person has wives"}` {
		t.Fatalf("body=%s", got)
	}
	if repo.deleted {
		t.Fatal("must not delete")
	}
}

func TestDeletePerson_NoWivesOK(t *testing.T) {
	repo := &deleteRepo{}
	if w := doDelete(t, repo); w.Code != http.StatusOK || !repo.deleted {
		t.Fatalf("code=%d deleted=%v", w.Code, repo.deleted)
	}
}

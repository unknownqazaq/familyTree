package handlers

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"family-tree/internal/config"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

func TestHoldDuringRestore(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := NewAdminHandler(nil, services.NewBackupService(&config.Config{}, ""))
	release, held := h.backupService.HoldWrites()
	if !held {
		t.Fatal("not held")
	}
	r := gin.New()
	api := r.Group("/api")
	api.Use(h.HoldDuringRestore)
	ok := func(c *gin.Context) { c.Status(http.StatusOK) }
	api.GET("/persons/:id", ok)
	api.PUT("/persons/:id", ok)
	api.POST("/auth/login", ok)
	api.POST("/admin/restore/:name", ok)
	code := func(method, path string) int {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, path, nil))
		return w.Code
	}
	if c := code("PUT", "/api/persons/1"); c != http.StatusServiceUnavailable {
		t.Errorf("write during a restore: %d", c)
	}
	for _, x := range [][2]string{{"GET", "/api/persons/1"}, {"POST", "/api/auth/login"}, {"POST", "/api/admin/restore/a.sql"}} {
		if c := code(x[0], x[1]); c != http.StatusOK {
			t.Errorf("%v: %d", x, c)
		}
	}
	release()
	if c := code("PUT", "/api/persons/1"); c != http.StatusOK {
		t.Errorf("write afterwards: %d", c)
	}
}

package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"family-tree/internal/middleware"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

type FamilyHandler struct {
	familyService *services.FamilyService
}

func NewFamilyHandler(familyService *services.FamilyService) *FamilyHandler {
	return &FamilyHandler{familyService: familyService}
}

func (h *FamilyHandler) GetFamily(c *gin.Context) {
	// Ids are 32-bit in the database: a larger one would be a server error there.
	id, err := strconv.ParseInt(c.Param("id"), 10, 32)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	family, err := h.familyService.Get(int(id), middleware.GetUserID(c), middleware.GetRole(c))
	if errors.Is(err, services.ErrNotVisible) {
		c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get family"})
		return
	}
	c.JSON(http.StatusOK, family)
}

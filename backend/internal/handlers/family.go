package handlers

import (
	"errors"
	"log"
	"net/http"
	"strconv"

	"family-tree/internal/middleware"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

// maxFamilyBody is far above 300 changes with the longest names.
const maxFamilyBody = 1 << 20

type FamilyHandler struct {
	familyService *services.FamilyService
}

func NewFamilyHandler(familyService *services.FamilyService) *FamilyHandler {
	return &FamilyHandler{familyService: familyService}
}

func (h *FamilyHandler) GetFamily(c *gin.Context) {
	id, ok := familyID(c)
	if !ok {
		return
	}
	family, err := h.familyService.Get(id, middleware.GetUserID(c), middleware.GetRole(c))
	if errors.Is(err, services.ErrNotVisible) {
		c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
		return
	}
	if err != nil {
		log.Printf("get family %d: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get family"})
		return
	}
	c.JSON(http.StatusOK, family)
}

// familyID answers for itself when the id is no number.
func familyID(c *gin.Context) (int, bool) {
	// Ids are 32-bit in the database: a larger one would be a server error there.
	id, err := strconv.ParseInt(c.Param("id"), 10, 32)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
	}
	return int(id), err == nil
}

func (h *FamilyHandler) SaveFamily(c *gin.Context) {
	id, ok := familyID(c)
	if !ok {
		return
	}
	var req SaveFamilyRequest
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxFamilyBody)
	if err := c.ShouldBindJSON(&req); err != nil {
		var large *http.MaxBytesError
		if errors.As(err, &large) {
			c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "request too large"})
			return
		}
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	result, err := h.familyService.Save(id, req.Base, req.Source, req.Changes, middleware.GetUserID(c), middleware.GetRole(c))
	var refused *services.FamilyError
	switch {
	case err == nil:
		c.JSON(http.StatusOK, result)
	case errors.As(err, &refused):
		c.JSON(http.StatusBadRequest, gin.H{"error": refused.Code, "ref": refused.Ref})
	case errors.Is(err, services.ErrNotVisible):
		c.JSON(http.StatusForbidden, gin.H{"error": err.Error()})
	case errors.Is(err, services.ErrFamilyChanged):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
	default:
		log.Printf("save family %d: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to save family"})
	}
}

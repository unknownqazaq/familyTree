package handlers

import (
	"net/http"
	"strconv"

	"family-tree/internal/middleware"
	"family-tree/internal/models"
	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

type PersonHandler struct {
	personService *services.PersonService
}

func NewPersonHandler(personService *services.PersonService) *PersonHandler {
	return &PersonHandler{personService: personService}
}

func (h *PersonHandler) GetPerson(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	person, err := h.personService.Get(id, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		status := http.StatusNotFound
		if err.Error() == "access denied" {
			status = http.StatusForbidden
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, person)
}

// personErrStatus maps validation errors from the person service to 400,
// anything else to 500.
func personErrStatus(err error) int {
	switch err.Error() {
	case "wife must have a parent", "parent cannot be a wife", "wife cannot have wives",
		"invalid kind", "alt_name too long", "parent not found":
		return http.StatusBadRequest
	}
	return http.StatusInternalServerError
}

func (h *PersonHandler) CreatePerson(c *gin.Context) {
	var req CreatePersonRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	person, err := h.personService.Create(&models.CreatePersonParams{
		Name:        req.Name,
		ParentID:    req.ParentID,
		Reference:   req.Reference,
		Designation: req.Designation,
		History:     req.History,
		Access:      req.Access,
		Kind:        req.Kind,
		AltName:     req.AltName,
	}, middleware.GetUserID(c))

	if err != nil {
		c.JSON(personErrStatus(err), gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, person)
}

func (h *PersonHandler) UpdatePerson(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	var req UpdatePersonRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	person, err := h.personService.Update(id, &models.UpdatePersonParams{
		Name:        req.Name,
		ParentID:    req.ParentID,
		Reference:   req.Reference,
		Designation: req.Designation,
		History:     req.History,
		Access:      req.Access,
		Kind:        req.Kind,
		AltName:     req.AltName,
	}, middleware.GetUserID(c), middleware.GetRole(c))

	if err != nil {
		status := personErrStatus(err)
		switch err.Error() {
		case "person not found":
			status = http.StatusNotFound
		case "not authorized to edit this person":
			status = http.StatusForbidden
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, person)
}

func (h *PersonHandler) DeletePerson(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	if err := h.personService.Delete(id, middleware.GetUserID(c), middleware.GetRole(c)); err != nil {
		status := http.StatusInternalServerError
		switch err.Error() {
		case "person not found":
			status = http.StatusNotFound
		case "not authorized to delete this person":
			status = http.StatusForbidden
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "person deleted"})
}

func (h *PersonHandler) SearchPersons(c *gin.Context) {
	query := c.Query("q")
	if query == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "search query required"})
		return
	}

	persons, err := h.personService.Search(query, middleware.GetUserID(c), 10)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "search failed"})
		return
	}

	c.JSON(http.StatusOK, persons)
}

func (h *PersonHandler) GetChildren(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}

	children, err := h.personService.GetChildren(id, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get children"})
		return
	}

	c.JSON(http.StatusOK, children)
}

type reorderChildrenRequest struct {
	IDs []int `json:"ids"`
}

func (h *PersonHandler) ReorderChildren(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}
	var req reorderChildrenRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	children, err := h.personService.ReorderChildren(id, req.IDs, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		status := http.StatusInternalServerError
		switch err.Error() {
		case "person not found":
			status = http.StatusNotFound
		case "not authorized to edit this person":
			status = http.StatusForbidden
		case "invalid child order":
			status = http.StatusBadRequest
		}
		c.JSON(status, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, children)
}

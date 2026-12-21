package handlers

import (
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"family-tree/internal/middleware"
	"family-tree/internal/models"
	"family-tree/internal/repository"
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
		c.JSON(getErrStatus(err), gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, person)
}

// getErrStatus is how GetPerson answers a failed Get: 403 for a record the
// caller may not see, 404 otherwise.
func getErrStatus(err error) int {
	if err.Error() == "access denied" {
		return http.StatusForbidden
	}
	return http.StatusNotFound
}

// GetAncestors answers GET /persons/:id/ancestors: the person, then each
// parent up to the root, in one response. When an ancestor may not be read,
// the chain ends before it and `stop` names it with the status GetPerson would
// give: 403 (not for this caller) or 404 (gone); the client takes both as
// hidden. A chain longer than one response (maxAncestors) ends with
// `stop: null` and a last record whose parent is not in it: the client asks
// again from that parent.
func (h *PersonHandler) GetAncestors(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}
	chain, stop, err := h.personService.Ancestors(id, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		c.JSON(getErrStatus(err), gin.H{"error": err.Error()})
		return
	}
	resp := gin.H{"persons": chain, "stop": nil}
	if stop != nil {
		resp["stop"] = gin.H{"id": stop.ID, "status": getErrStatus(stop.Err)}
	}
	c.JSON(http.StatusOK, resp)
}

// personErrStatus maps validation errors from the person service to 400,
// anything else to 500.
func personErrStatus(err error) int {
	if errors.Is(err, services.ErrInRequest) {
		return http.StatusConflict
	}
	switch err.Error() {
	case "wife must have a parent", "parent cannot be a wife", "wife cannot have wives",
		"invalid kind", "invalid gender", "wife must be female", "husband must be male", "wife's parent must be male", "alt_name too long", "parent not found",
		"parent is a descendant":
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
		Gender:      req.Gender,
		AltName:     req.AltName,
	}, middleware.GetUserID(c), middleware.GetRole(c))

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
		Gender:      req.Gender,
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

	requested, err := h.personService.Delete(id, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		answerDeleteError(c, err)
		return
	}
	if requested {
		c.JSON(http.StatusAccepted, gin.H{"message": "deletion requested"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "person deleted"})
}

func answerDeleteError(c *gin.Context, err error) {
	status := http.StatusInternalServerError
	if errors.Is(err, services.ErrInRequest) {
		status = http.StatusConflict
	}
	switch err.Error() {
	case services.ErrHasWives.Error():
		status = http.StatusConflict
	case "person not found":
		status = http.StatusNotFound
	case "not authorized to delete this person":
		status = http.StatusForbidden
	}
	c.JSON(status, gin.H{"error": err.Error()})
}

func (h *PersonHandler) CancelDelete(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return
	}
	if err := h.personService.CancelDelete(id, middleware.GetUserID(c)); err != nil {
		answerDeleteError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "request withdrawn"})
}

// searchLimit is how many results a search returns; the body stays a bare
// array, and X-Search-Truncated: true says more matches existed.
const searchLimit = 20

func (h *PersonHandler) SearchPersons(c *gin.Context) {
	params := repository.SearchParams{
		Q:      strings.TrimSpace(c.Query("q")),
		Father: strings.TrimSpace(c.Query("father")),
		Limit:  searchLimit + 1, // one extra row tells whether more matched
	}
	if params.Q == "" && params.Father == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "search query required"})
		return
	}
	for _, term := range []string{params.Q, params.Father} {
		if term != "" && utf8.RuneCountInString(term) < 2 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "query too short"})
			return
		}
	}
	for key, dst := range map[string]**int{"zhuz_id": &params.ZhuzID, "ru_id": &params.RuID} {
		raw := c.Query(key)
		if raw == "" {
			continue
		}
		n64, err := strconv.ParseInt(raw, 10, 32)
		if err != nil || n64 < 1 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid filter"})
			return
		}
		n := int(n64)
		*dst = &n
	}

	results, capped, err := h.personService.Search(params, middleware.GetUserID(c), middleware.GetRole(c))
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "search failed"})
		return
	}
	if results == nil {
		results = []models.SearchResult{}
	}

	if len(results) > searchLimit {
		results = results[:searchLimit]
		capped = true
	}
	if capped {
		c.Header("X-Search-Truncated", "true")
	}

	c.JSON(http.StatusOK, results)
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

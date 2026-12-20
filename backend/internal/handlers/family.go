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
	id, ok := idParam(c)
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

// idParam answers for itself when the id is no number.
func idParam(c *gin.Context) (int, bool) {
	// Ids are 32-bit in the database: a larger one would be a server error there.
	id, err := strconv.ParseInt(c.Param("id"), 10, 32)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
	}
	return int(id), err == nil
}

// bindLimited answers for itself when the body is bad or too large.
func bindLimited(c *gin.Context, to any) bool {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxFamilyBody)
	err := c.ShouldBindJSON(to)
	var large *http.MaxBytesError
	switch {
	case errors.As(err, &large):
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{"error": "request too large"})
	case err != nil:
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	}
	return err == nil
}

func (h *FamilyHandler) SaveFamily(c *gin.Context) {
	id, ok := idParam(c)
	if !ok {
		return
	}
	var req SaveFamilyRequest
	if !bindLimited(c, &req) {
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

func (h *FamilyHandler) MyRequests(c *gin.Context) {
	user := middleware.GetUserID(c)
	requests, err := h.familyService.MyRequests(user)
	if err != nil {
		log.Printf("get requests of user %d: %v", user, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get requests"})
		return
	}
	c.JSON(http.StatusOK, requests)
}

func (h *FamilyHandler) MyRequest(c *gin.Context) {
	id, ok := idParam(c)
	if !ok {
		return
	}
	request, err := h.familyService.MyRequest(id, middleware.GetUserID(c))
	if errors.Is(err, services.ErrNoRequest) {
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
		return
	}
	if err != nil {
		log.Printf("get request %d: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get request"})
		return
	}
	c.JSON(http.StatusOK, request)
}

func (h *FamilyHandler) WithdrawRequest(c *gin.Context) {
	id, ok := idParam(c)
	if !ok {
		return
	}
	err := h.familyService.WithdrawRequest(id, middleware.GetUserID(c))
	var others *services.HasOthersError
	switch {
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"message": "request withdrawn"})
	case errors.Is(err, services.ErrNoRequest):
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
	case errors.As(err, &others):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "names": others.Names})
	case errors.Is(err, services.ErrRequestClosed), errors.Is(err, services.ErrFamilyChanged):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
	default:
		log.Printf("withdraw request %d: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to withdraw request"})
	}
}

func (h *FamilyHandler) UnseenRequests(c *gin.Context) {
	user := middleware.GetUserID(c)
	n, err := h.familyService.UnseenRequests(user)
	if err != nil {
		log.Printf("count unseen requests of user %d: %v", user, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to count requests"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"count": n})
}

func (h *FamilyHandler) MarkRequestsSeen(c *gin.Context) {
	user := middleware.GetUserID(c)
	if err := h.familyService.MarkRequestsSeen(user); err != nil {
		log.Printf("mark requests of user %d seen: %v", user, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to mark requests seen"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"message": "requests seen"})
}

// OpenRequests and DecideRequest are for staff: the route guards them.
func (h *FamilyHandler) OpenRequests(c *gin.Context) {
	cards, err := h.familyService.OpenRequests()
	if err != nil {
		log.Printf("get open requests: %v", err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get open requests"})
		return
	}
	c.JSON(http.StatusOK, cards)
}

func (h *FamilyHandler) DecideRequest(c *gin.Context) {
	id, ok := idParam(c)
	if !ok {
		return
	}
	var req DecideRequestRequest
	if !bindLimited(c, &req) {
		return
	}
	status, err := h.familyService.DecideRequest(id, req.Version, req.Accept, req.Note, middleware.GetUserID(c))
	switch {
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"status": status})
	case errors.Is(err, services.ErrNoteTooLong), errors.Is(err, services.ErrBadSelection):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	case errors.Is(err, services.ErrNoRequest):
		c.JSON(http.StatusNotFound, gin.H{"error": err.Error()})
	case errors.Is(err, services.ErrFamilyChanged):
		c.JSON(http.StatusConflict, gin.H{"error": "request changed"})
	default:
		log.Printf("decide request %d: %v", id, err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to decide request"})
	}
}

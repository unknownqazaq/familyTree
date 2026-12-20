package handlers

import (
	"errors"
	"io"
	"net/http"
	"strconv"

	"family-tree/internal/services"

	"github.com/gin-gonic/gin"
)

type AdminHandler struct {
	personService *services.PersonService
	backupService *services.BackupService
}

func NewAdminHandler(personService *services.PersonService, backupService *services.BackupService) *AdminHandler {
	return &AdminHandler{
		personService: personService,
		backupService: backupService,
	}
}

func (h *AdminHandler) GetModerationCounts(c *gin.Context) {
	counts, err := h.personService.ModerationCounts()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to count"})
		return
	}
	c.JSON(http.StatusOK, counts)
}

func (h *AdminHandler) GetPending(c *gin.Context) {
	persons, err := h.personService.GetPending()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get pending persons"})
		return
	}

	c.JSON(http.StatusOK, persons)
}

func (h *AdminHandler) GetEdits(c *gin.Context) {
	edits, err := h.personService.GetEdits()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get edits"})
		return
	}
	c.JSON(http.StatusOK, edits)
}

// bindDecision reads the person id and the body of a decision. On failure it
// has already answered.
func bindDecision(c *gin.Context) (id int, req DecisionRequest, ok bool) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid id"})
		return 0, req, false
	}
	if err := c.ShouldBindJSON(&req); err != nil && !errors.Is(err, io.EOF) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return 0, req, false
	}
	if req.Version == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "version required"})
		return 0, req, false
	}
	return id, req, true
}

func answerDecision(c *gin.Context, err error, message, failure string) {
	var blocked *services.CannotRevertError
	switch {
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"message": message})
	case errors.Is(err, services.ErrPersonChanged):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
	case errors.As(err, &blocked):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "reason": blocked.Reason})
	case errors.Is(err, services.ErrHasWives):
		c.JSON(http.StatusConflict, gin.H{"error": err.Error(), "reason": "has_wives"})
	case errors.Is(err, services.ErrNoteTooLong):
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": failure})
	}
}

func (h *AdminHandler) Publish(c *gin.Context) {
	id, req, ok := bindDecision(c)
	if !ok {
		return
	}
	answerDecision(c, h.personService.Publish(id, *req.Version), "person published", "failed to publish person")
}

func (h *AdminHandler) Reject(c *gin.Context) {
	id, req, ok := bindDecision(c)
	if !ok {
		return
	}
	answerDecision(c, h.personService.Reject(id, *req.Version, req.Note), "person rejected", "failed to reject person")
}

func (h *AdminHandler) AcceptEdit(c *gin.Context) {
	id, req, ok := bindDecision(c)
	if !ok {
		return
	}
	answerDecision(c, h.personService.AcceptEdit(id, *req.Version), "edit accepted", "failed to accept edit")
}

func (h *AdminHandler) RevertEdit(c *gin.Context) {
	id, req, ok := bindDecision(c)
	if !ok {
		return
	}
	answerDecision(c, h.personService.RevertEdit(id, *req.Version, req.Note), "edit reverted", "failed to revert edit")
}

func (h *AdminHandler) GetDeletions(c *gin.Context) {
	items, err := h.personService.GetDeletions()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get deletion requests"})
		return
	}
	c.JSON(http.StatusOK, items)
}

func (h *AdminHandler) ApproveDelete(c *gin.Context) {
	id, req, ok := bindDecision(c)
	if !ok {
		return
	}
	answerDecision(c, h.personService.ApproveDelete(id, *req.Version), "person deleted", "failed to delete person")
}

func (h *AdminHandler) RefuseDelete(c *gin.Context) {
	id, req, ok := bindDecision(c)
	if !ok {
		return
	}
	answerDecision(c, h.personService.RefuseDelete(id, *req.Version, req.Note), "person kept", "failed to keep person")
}

func (h *AdminHandler) CreateBackup(c *gin.Context) {
	backup, err := h.backupService.CreateBackup()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, backup)
}

func (h *AdminHandler) ListBackups(c *gin.Context) {
	backups, err := h.backupService.ListBackups()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, backups)
}

func (h *AdminHandler) Restore(c *gin.Context) {
	filename := c.Param("name")
	if filename == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "backup name required"})
		return
	}

	if err := h.backupService.Restore(filename); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "database restored from backup"})
}

func (h *AdminHandler) GetRecentPersons(c *gin.Context) {
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "5"))

	persons, err := h.personService.GetRecent(limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to get recent persons"})
		return
	}

	c.JSON(http.StatusOK, persons)
}

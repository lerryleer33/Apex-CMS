package handlers

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/store"
)

// SubmitForm mirrors POST /api/forms/:form — the public endpoint a website
// form posts to. No login: the form name in the URL is the inbox it lands
// in, the JSON body is the fields. Tenants name their workspace with
// ?workspace=ws_<id>, the same convention as the tenant sitemap; without
// it the submission lands in the operator workspace.
//
// Spam posture is layered and quiet: per-IP throttling on the route, a
// honeypot field (_gotcha or website) that silently swallows bots, a
// bounded body, and a field count cap. A honeypot hit answers success so
// the bot learns nothing.
func (d *Deps) SubmitForm(c *gin.Context) {
	form := slugify(c.Param("form"))
	if form == "" {
		fail(c, http.StatusBadRequest, "form name is required")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10)
	var fields map[string]json.RawMessage
	if err := c.ShouldBindJSON(&fields); err != nil || len(fields) == 0 {
		fail(c, http.StatusBadRequest, "a JSON object of form fields is required")
		return
	}
	if len(fields) > 50 {
		fail(c, http.StatusBadRequest, "too many fields")
		return
	}
	for _, honeypot := range []string{"_gotcha", "website"} {
		if raw, present := fields[honeypot]; present {
			var v string
			if json.Unmarshal(raw, &v) == nil && strings.TrimSpace(v) != "" {
				ok(c, gin.H{"received": true}, nil)
				return
			}
			delete(fields, honeypot)
		}
	}

	ctx := c.Request.Context()
	if ws := strings.TrimSpace(c.Query("workspace")); ws != "" {
		exists, err := d.Queries.WorkspaceExists(ctx, ws)
		if err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		if !exists {
			fail(c, http.StatusNotFound, "workspace not found")
			return
		}
		ctx = auth.WithWorkspace(ctx, ws)
	}

	sub := store.FormSubmission{
		ID:        "form_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5(),
		Form:      form,
		Data:      fields,
		Status:    "new",
		SourceIP:  c.ClientIP(),
		UserAgent: c.GetHeader("User-Agent"),
		CreatedAt: time.Now().UTC(),
	}
	if err := d.Queries.InsertFormSubmission(ctx, sub); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if d.Dispatcher != nil {
		go d.Dispatcher.Dispatch(ctx, store.EventFormSubmit, form, sub)
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": gin.H{"id": sub.ID, "received": true}})
}

// ListFormSubmissions mirrors GET /api/form-submissions (Editor/Admin).
func (d *Deps) ListFormSubmissions(c *gin.Context) {
	limit, _ := strconv.Atoi(c.Query("limit"))
	offset, _ := strconv.Atoi(c.Query("offset"))
	subs, total, err := d.Queries.ListFormSubmissions(c.Request.Context(),
		strings.TrimSpace(c.Query("status")), slugify(c.Query("form")), limit, offset)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, subs, gin.H{"meta": gin.H{"total": total}})
}

// UpdateFormSubmission mirrors PUT /api/form-submissions/:id {status}.
func (d *Deps) UpdateFormSubmission(c *gin.Context) {
	var body struct {
		Status string `json:"status"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	switch body.Status {
	case "new", "read", "archived":
	default:
		fail(c, http.StatusBadRequest, "status must be new, read or archived")
		return
	}
	updated, err := d.Queries.UpdateFormSubmissionStatus(c.Request.Context(), c.Param("id"), body.Status)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !updated {
		fail(c, http.StatusNotFound, "submission not found")
		return
	}
	ok(c, gin.H{"id": c.Param("id"), "status": body.Status}, nil)
}

// DeleteFormSubmission mirrors DELETE /api/form-submissions/:id.
func (d *Deps) DeleteFormSubmission(c *gin.Context) {
	deleted, err := d.Queries.DeleteFormSubmission(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !deleted {
		fail(c, http.StatusNotFound, "submission not found")
		return
	}
	ok(c, gin.H{"id": c.Param("id"), "deleted": true}, nil)
}

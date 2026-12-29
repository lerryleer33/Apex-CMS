package handlers

import (
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/store"
)

// Comments are moderated by default: a public submission lands as pending
// and only appears after an editor approves it in the studio. That is the
// whole anti-spam strategy that matters; honeypot, throttling and a link
// cap keep the pending queue readable.

type commentBody struct {
	Name     string `json:"name"`
	Email    string `json:"email"`
	Body     string `json:"body"`
	ParentID string `json:"parentId"`
	Gotcha   string `json:"_gotcha"`
	Website  string `json:"website"`
}

// SubmitComment mirrors POST /api/comments/:collection/:slug (public).
func (d *Deps) SubmitComment(c *gin.Context) {
	collection := slugify(c.Param("collection"))
	itemSlug := slugify(c.Param("slug"))
	if collection == "" || itemSlug == "" {
		fail(c, http.StatusBadRequest, "collection and slug are required")
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	var body commentBody
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "a JSON body with name and body is required")
		return
	}
	if strings.TrimSpace(body.Gotcha) != "" || strings.TrimSpace(body.Website) != "" {
		c.JSON(http.StatusCreated, gin.H{"success": true, "data": gin.H{"received": true, "status": "pending"}})
		return
	}
	name := strings.TrimSpace(body.Name)
	text := strings.TrimSpace(body.Body)
	if name == "" || utf8.RuneCountInString(name) > 80 {
		fail(c, http.StatusBadRequest, "name is required (max 80 characters)")
		return
	}
	if text == "" || utf8.RuneCountInString(text) > 4000 {
		fail(c, http.StatusBadRequest, "body is required (max 4000 characters)")
		return
	}
	if email := strings.TrimSpace(body.Email); email != "" && !strings.Contains(email, "@") {
		fail(c, http.StatusBadRequest, "email does not look like an email address")
		return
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
	// The item must exist and be published: comments on drafts or
	// invented slugs are spam by definition.
	item, err := d.Queries.GetContent(ctx, collection, itemSlug)
	if err != nil || item == nil || item.Status != store.StatusPublished {
		fail(c, http.StatusNotFound, "content not found")
		return
	}

	if parentID := strings.TrimSpace(body.ParentID); parentID != "" {
		parent, err := d.Queries.GetComment(ctx, parentID)
		if err != nil || parent == nil || parent.CollectionSlug != collection || parent.ItemSlug != item.Slug || parent.Status == "spam" {
			fail(c, http.StatusBadRequest, "parentId does not belong to this item")
			return
		}
	}

	status := "pending"
	if strings.Count(strings.ToLower(text), "http") > 3 {
		status = "spam"
	}
	cm := store.Comment{
		ID:             "comment_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5(),
		CollectionSlug: collection,
		ItemSlug:       item.Slug,
		ParentID:       strings.TrimSpace(body.ParentID),
		AuthorName:     name,
		AuthorEmail:    strings.TrimSpace(body.Email),
		Body:           text,
		Status:         status,
		SourceIP:       c.ClientIP(),
		CreatedAt:      time.Now().UTC(),
	}
	if err := d.Queries.InsertComment(ctx, cm); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if d.Dispatcher != nil && status == "pending" {
		go d.Dispatcher.Dispatch(ctx, store.EventCommentCreate, collection, cm)
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": gin.H{"id": cm.ID, "received": true, "status": "pending"}})
}

// ListPublicComments mirrors GET /api/comments/:collection/:slug —
// approved comments only, without author email or IP.
func (d *Deps) ListPublicComments(c *gin.Context) {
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
	collection, slug := slugify(c.Param("collection")), slugify(c.Param("slug"))
	item, err := d.Queries.GetContent(ctx, collection, slug)
	if err != nil || item == nil || item.Status != store.StatusPublished {
		ok(c, []store.Comment{}, gin.H{"meta": gin.H{"total": 0}})
		return
	}
	limit, _ := strconv.Atoi(c.Query("limit"))
	comments, total, err := d.Queries.ListComments(ctx,
		collection, item.Slug, "approved", limit, 0, true)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, comments, gin.H{"meta": gin.H{"total": total}})
}

// ListComments mirrors GET /api/comments (Editor/Admin moderation queue).
func (d *Deps) ListComments(c *gin.Context) {
	limit, _ := strconv.Atoi(c.Query("limit"))
	offset, _ := strconv.Atoi(c.Query("offset"))
	comments, total, err := d.Queries.ListComments(c.Request.Context(),
		slugify(c.Query("collection")), slugify(c.Query("slug")),
		strings.TrimSpace(c.Query("status")), limit, offset, false)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, comments, gin.H{"meta": gin.H{"total": total}})
}

// UpdateComment mirrors PUT /api/comments/:id {status}.
func (d *Deps) UpdateComment(c *gin.Context) {
	var body struct {
		Status string `json:"status"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	switch body.Status {
	case "pending", "approved", "spam":
	default:
		fail(c, http.StatusBadRequest, "status must be pending, approved or spam")
		return
	}
	updated, err := d.Queries.UpdateCommentStatus(c.Request.Context(), c.Param("id"), body.Status)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !updated {
		fail(c, http.StatusNotFound, "comment not found")
		return
	}
	ok(c, gin.H{"id": c.Param("id"), "status": body.Status}, nil)
}

// DeleteComment mirrors DELETE /api/comments/:id.
func (d *Deps) DeleteComment(c *gin.Context) {
	deleted, err := d.Queries.DeleteComment(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !deleted {
		fail(c, http.StatusNotFound, "comment not found")
		return
	}
	ok(c, gin.H{"id": c.Param("id"), "deleted": true}, nil)
}

package handlers

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// audit records an action; failures never block the operation itself.
func (d *Deps) audit(c *gin.Context, action, collection, slug, detail string) {
	_ = d.Queries.InsertAudit(c.Request.Context(), store.AuditEntry{
		Actor: middleware.UserName(c), Role: string(middleware.GetRequestRole(c)),
		Action: action, CollectionSlug: collection, ItemSlug: slug, Detail: detail,
	})
}

// ListAudit mirrors GET /api/audit-log (Admin only).
func (d *Deps) ListAudit(c *gin.Context) {
	limit, _ := strconv.Atoi(c.Query("limit"))
	offset, _ := strconv.Atoi(c.Query("offset"))
	entries, total, err := d.Queries.ListAudit(c.Request.Context(), c.Query("action"), c.Query("collection"), limit, offset)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, entries, gin.H{"meta": gin.H{"total": total}})
}

// ReviewContent mirrors POST /api/content/:collection/:id/review
// {decision:"approve"|"reject"} (Admin only). Approve publishes the
// item; reject keeps it a draft marked rejected.
func (d *Deps) ReviewContent(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")
	var body struct {
		Decision string `json:"decision"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || (body.Decision != "approve" && body.Decision != "reject") {
		fail(c, http.StatusBadRequest, "decision must be approve or reject")
		return
	}
	item, err := d.Queries.GetContent(c.Request.Context(), collection, id)
	if err != nil || item == nil {
		fail(c, http.StatusNotFound, "Item not found")
		return
	}
	by := middleware.UserName(c)
	if body.Decision == "approve" {
		published := string(store.StatusPublished)
		updated, err := d.Queries.UpdateContent(c.Request.Context(), item.ID, &published, nil, nil, nil, nowPtr(), nil)
		if err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		_ = d.Queries.SetReviewStatus(c.Request.Context(), item.ID, "approved", by)
		updated.ReviewStatus = "approved"
		updated.ReviewedBy = by
		d.audit(c, "content.approve", collection, item.Slug, "")
		go d.Dispatcher.Dispatch(c.Request.Context(), store.EventUpdate, collection, *updated)
		ok(c, updated, nil)
		return
	}
	_ = d.Queries.SetReviewStatus(c.Request.Context(), item.ID, "rejected", by)
	item.ReviewStatus = "rejected"
	item.ReviewedBy = by
	d.audit(c, "content.reject", collection, item.Slug, "")
	ok(c, item, nil)
}

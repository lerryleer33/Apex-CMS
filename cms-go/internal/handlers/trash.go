package handlers

import (
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/store"
)

// TrashRetention is how long trashed items survive before automatic purge.
// Override with TRASH_RETENTION_DAYS (minimum 1 day).
func TrashRetention() time.Duration {
	days := 30
	if v := os.Getenv("TRASH_RETENTION_DAYS"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			days = n
		}
	}
	return time.Duration(days) * 24 * time.Hour
}

// TrashRetentionDays returns the retention window in whole days.
func TrashRetentionDays() int {
	return int(TrashRetention() / (24 * time.Hour))
}

// ListTrash mirrors GET /api/trash — trashed items across all collections,
// newest deletion first. Readable by any signed-in user.
func (d *Deps) ListTrash(c *gin.Context) {
	items, err := d.Queries.ListTrash(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if items == nil {
		items = []store.ContentItem{}
	}
	ok(c, items, gin.H{"meta": gin.H{
		"total":         len(items),
		"retentionDays": TrashRetentionDays(),
	}})
}

// RestoreFromTrash mirrors POST /api/trash/:id/restore (Editor/Admin).
// Restores the item and dispatches content.update so downstream frontends
// re-index the revived document.
func (d *Deps) RestoreFromTrash(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	item, err := d.Queries.RestoreFromTrash(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, http.StatusNotFound, "Trashed item not found")
		return
	}
	go d.Dispatcher.Dispatch(c.Request.Context(), store.EventUpdate, item.CollectionSlug, *item)
	ok(c, item, gin.H{"message": "Item restored from trash"})
}

// PurgeTrashItem mirrors DELETE /api/trash/:id — permanent deletion of a
// single trashed item (delete forever). Revisions cascade via FK.
func (d *Deps) PurgeTrashItem(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	item, err := d.Queries.PurgeTrashItem(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, http.StatusNotFound, "Trashed item not found")
		return
	}
	go d.Dispatcher.Dispatch(c.Request.Context(), store.EventDelete, item.CollectionSlug, *item)
	ok(c, nil, gin.H{"message": "Item permanently deleted"})
}

// EmptyTrash mirrors POST /api/trash/empty — permanently deletes ALL trashed
// items regardless of age (Admin only — this is the irreversible bulk action).
func (d *Deps) EmptyTrash(c *gin.Context) {
	purged, err := d.Queries.PurgeTrashItemsInWorkspace(c.Request.Context(), 0)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	for _, p := range purged {
		go d.Dispatcher.Dispatch(c.Request.Context(), store.EventDelete, p.CollectionSlug, store.ContentItem{
			ID: p.ID, CollectionSlug: p.CollectionSlug, Slug: p.Slug,
			Status: store.ContentStatus(p.Status),
		})
	}
	ok(c, nil, gin.H{
		"purgedCount": len(purged),
		"message":     "Trash emptied",
	})
}

// PurgeExpiredTrash deletes trashed items whose retention window has passed.
// Invoked by the scheduler each tick; also exposed as GET /api/trash/purge
// (Admin only) for manual runs and e2e.
func (d *Deps) PurgeExpiredTrash(c *gin.Context) {
	purged, err := d.Queries.PurgeTrashItemsInWorkspace(c.Request.Context(), TrashRetention())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	for _, p := range purged {
		go d.Dispatcher.Dispatch(c.Request.Context(), store.EventDelete, p.CollectionSlug, store.ContentItem{
			ID: p.ID, CollectionSlug: p.CollectionSlug, Slug: p.Slug,
			Status: store.ContentStatus(p.Status),
		})
	}
	ok(c, nil, gin.H{"purgedCount": len(purged)})
}

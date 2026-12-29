package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/pluginhooks"
	"moderncms/internal/store"
)

// workspaceBackup is the portable snapshot of one workspace: schema,
// content and media metadata as one JSON document. Media files themselves
// stay where storage put them; their URLs travel with the metadata, which
// is what a restore into the same or a migrated deployment needs first.
// Secrets never travel: no users, API keys, webhook secrets or AI keys.
type workspaceBackup struct {
	Version     int                      `json:"version"`
	ExportedAt  time.Time                `json:"exportedAt"`
	Collections []store.CollectionSchema `json:"collections"`
	Content     []store.ContentItem      `json:"content"`
	Media       []store.MediaAsset       `json:"media"`
}

const backupVersion = 1

// ExportBackup mirrors GET /api/backup/export (Admin). The studio saves
// the response as a .json file; the same document feeds ImportBackup.
func (d *Deps) ExportBackup(c *gin.Context) {
	ctx := c.Request.Context()
	collections, err := d.Queries.ListCollections(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	content, err := d.Queries.ListAllContent(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	media, err := d.Queries.ListMedia(ctx)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if collections == nil {
		collections = []store.CollectionSchema{}
	}
	if content == nil {
		content = []store.ContentItem{}
	}
	if media == nil {
		media = []store.MediaAsset{}
	}
	c.Header("Content-Disposition", fmt.Sprintf("attachment; filename=\"apex-backup-%s.json\"", time.Now().UTC().Format("20060102-150405")))
	ok(c, workspaceBackup{
		Version:     backupVersion,
		ExportedAt:  time.Now().UTC(),
		Collections: collections,
		Content:     content,
		Media:       media,
	}, gin.H{"counts": gin.H{
		"collections": len(collections),
		"content":     len(content),
		"media":       len(media),
	}})
}

// ImportBackup mirrors POST /api/backup/import (Admin). Merge semantics,
// never destructive: collections upsert by slug, content upserts by
// collection+slug, media rows insert only when their id is new. Nothing
// is deleted, so importing the same backup twice is safe and importing
// into a live workspace cannot wipe what is already there.
func (d *Deps) ImportBackup(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 64<<20)
	var body struct {
		Backup workspaceBackup `json:"backup"`
	}
	// Accept both the export envelope ({data:{...}}) unwrapped by the
	// studio and a bare backup document from a file or an agent.
	var raw json.RawMessage
	if err := c.ShouldBindJSON(&raw); err != nil {
		fail(c, http.StatusBadRequest, "backup JSON is required")
		return
	}
	var envelope struct {
		Data *workspaceBackup `json:"data"`
	}
	backup := workspaceBackup{}
	if err := json.Unmarshal(raw, &envelope); err == nil && envelope.Data != nil {
		backup = *envelope.Data
	} else if err := json.Unmarshal(raw, &body); err == nil && body.Backup.Version != 0 {
		backup = body.Backup
	} else if err := json.Unmarshal(raw, &backup); err != nil {
		fail(c, http.StatusBadRequest, "backup JSON does not match the export shape")
		return
	}
	if backup.Version != backupVersion {
		fail(c, http.StatusBadRequest, fmt.Sprintf("unsupported backup version %d (this CMS reads version %d)", backup.Version, backupVersion))
		return
	}

	ctx := c.Request.Context()
	counts := gin.H{"collections": 0, "contentCreated": 0, "contentUpdated": 0, "media": 0, "skipped": 0}

	// Preload existence indexes once; the loops below write per row
	// (merge semantics) but must not read per row.
	existingCols, _ := d.Queries.ListCollections(ctx)
	colBySlug := map[string]*store.CollectionSchema{}
	for i := range existingCols {
		colBySlug[existingCols[i].Slug] = &existingCols[i]
	}
	existingContent, _ := d.Queries.ListAllContent(ctx)
	contentByKey := map[string]*store.ContentItem{}
	for i := range existingContent {
		contentByKey[existingContent[i].CollectionSlug+"/"+existingContent[i].Slug] = &existingContent[i]
	}
	existingMedia, _ := d.Queries.ListMediaIDs(ctx)

	for _, col := range backup.Collections {
		col.Slug = slugify(col.Slug)
		if col.Slug == "" {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		if col.ID == "" {
			col.ID = "col_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5()
		}
		if col.CreatedAt.IsZero() {
			col.CreatedAt = time.Now().UTC()
		}
		col.UpdatedAt = time.Now().UTC()
		if existing := colBySlug[col.Slug]; existing != nil {
			col.ID = existing.ID
			if err := d.Queries.UpsertCollection(ctx, col, col.Slug); err != nil {
				fail(c, http.StatusInternalServerError, "collection "+col.Slug+": "+err.Error())
				return
			}
		} else if err := d.Queries.InsertCollection(ctx, col); err != nil {
			col.ID = "col_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5()
			if err := d.Queries.InsertCollection(ctx, col); err != nil {
				fail(c, http.StatusInternalServerError, "collection "+col.Slug+": "+err.Error())
				return
			}
		}
		stored := col
		colBySlug[col.Slug] = &stored
		counts["collections"] = counts["collections"].(int) + 1
	}

	for _, item := range backup.Content {
		item.CollectionSlug = slugify(item.CollectionSlug)
		if item.CollectionSlug == "" || item.Slug == "" {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		switch item.Status {
		case store.StatusDraft, store.StatusPublished, store.StatusArchived:
		default:
			item.Status = store.StatusDraft
		}
		// Same rules as the normal write path: the collection must exist
		// and the data must satisfy its schema, or the row is skipped
		// and counted instead of landing as an orphan or corrupt item.
		col := colBySlug[item.CollectionSlug]
		if col == nil {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		item.CollectionSlug = col.Slug
		if err := validateContentData(col, item.Data, item.Status == store.StatusPublished); err != nil {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		if item.PublishAt != nil && item.Status != store.StatusDraft {
			item.PublishAt = nil
		}
		existing := contentByKey[item.CollectionSlug+"/"+item.Slug]
		hookEvent := store.HookBeforeCreate
		if existing != nil {
			hookEvent = store.HookBeforeUpdate
		}
		hooked, herr := pluginhooks.Run(ctx, d.Queries, hookEvent, item.CollectionSlug, item.Slug, string(item.Status), item.Data)
		if herr != nil {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		item.Data = hooked
		if err := validateContentData(col, item.Data, item.Status == store.StatusPublished); err != nil {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		if existing != nil {
			dataPatch, _ := json.Marshal(item.Data)
			seoPatch, _ := json.Marshal(item.SEO)
			status := string(item.Status)
			if _, err := d.Queries.UpdateContent(ctx, existing.ID, &status, nil, dataPatch, seoPatch, item.PublishedAt, item.PublishAt); err != nil {
				fail(c, http.StatusInternalServerError, "content "+item.CollectionSlug+"/"+item.Slug+": "+err.Error())
				return
			}
			counts["contentUpdated"] = counts["contentUpdated"].(int) + 1
			continue
		}
		if item.ID == "" {
			item.ID = "item_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5()
		}
		if item.CreatedAt.IsZero() {
			item.CreatedAt = time.Now().UTC()
		}
		if item.UpdatedAt.IsZero() {
			item.UpdatedAt = item.CreatedAt
		}
		item.DeletedAt = nil
		item.DeletedBy = ""
		if err := d.Queries.InsertContent(ctx, item); err != nil {
			// An id collision with another workspace's item must not abort
			// the whole restore: retry once under a fresh id.
			item.ID = "item_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5()
			if err := d.Queries.InsertContent(ctx, item); err != nil {
				fail(c, http.StatusInternalServerError, "content "+item.CollectionSlug+"/"+item.Slug+": "+err.Error())
				return
			}
		}
		counts["contentCreated"] = counts["contentCreated"].(int) + 1
	}

	for _, asset := range backup.Media {
		// A local /uploads URL in a backup could claim another tenant's
		// file (deleting the row deletes the file), the exact hole
		// CreateMedia closes. Only absolute http(s) media travels.
		if asset.ID == "" || asset.URL == "" ||
			!(strings.HasPrefix(asset.URL, "https://") || strings.HasPrefix(asset.URL, "http://")) {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		if existingMedia[asset.ID] {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		if err := d.Queries.InsertMedia(ctx, asset); err != nil {
			counts["skipped"] = counts["skipped"].(int) + 1
			continue
		}
		existingMedia[asset.ID] = true
		counts["media"] = counts["media"].(int) + 1
	}

	ok(c, gin.H{"imported": counts}, nil)
}

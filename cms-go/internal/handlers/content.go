package handlers

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/pluginhooks"
	"moderncms/internal/store"
)

// ListContent mirrors GET /api/content/:collection.
func (d *Deps) ListContent(c *gin.Context) {
	collection := c.Param("collection")
	if d.denyUnless(c, collection, "read") {
		return
	}

	// API-key rate limiting and collection scope are enforced by
	// middleware.APIKeyAuth, which runs before every handler — a key cannot
	// reach one endpoint under weaker rules than another, and the request is
	// charged to its quota exactly once.
	status := c.Query("status")
	// Public readers (anonymous, Viewer keys) only ever see published
	// content. The status filter is theirs to narrow, never to widen:
	// asking for drafts must not return drafts.
	if !middleware.CanReadUnpublished(c) {
		status = string(store.StatusPublished)
	}
	search := strings.TrimSpace(c.Query("search"))
	sortField, sortDesc := "", false
	if expr := c.Query("sort"); expr != "" {
		parts := strings.Split(expr, ":")
		sortField = parts[0]
		sortDesc = len(parts) > 1 && parts[1] == "desc"
	}
	// Page bounds are clamped, not trusted: limit used to be uncapped
	// (and negative values sliced into a panic-shaped corner).
	limit := atoiDefault(c.Query("limit"), 50)
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	page := atoiDefault(c.Query("page"), 1)
	if page < 1 {
		page = 1
	}
	fieldsParam := c.Query("fields")

	paginated, total, err := d.Queries.ListContentPage(c.Request.Context(), collection, status, search, sortField, sortDesc, limit, (page-1)*limit)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if paginated == nil {
		paginated = []store.ContentItem{}
	}
	d.filterFields(c, collection, paginated)
	applyLocale(paginated, c.Query("locale"))
	if c.Query("populate") != "" {
		if col, err := d.Queries.GetCollectionBySlugOrID(c.Request.Context(), collection); err == nil {
			d.populateRelations(c, col, paginated)
		}
	}

	var data interface{} = paginated
	if fieldsParam != "" {
		fieldList := strings.Split(fieldsParam, ",")
		projection := make([]map[string]interface{}, 0, len(paginated))
		for _, item := range paginated {
			projection = append(projection, fieldProjection(item, fieldList))
		}
		data = projection
	}

	pageCount := int(math.Ceil(float64(total) / float64(limit)))
	ok(c, data, gin.H{"meta": gin.H{
		"collection": collection, "total": total,
		"page": page, "limit": limit, "pageCount": pageCount,
	}})
}

// GetContent mirrors GET /api/content/:collection/:idOrSlug.
func (d *Deps) GetContent(c *gin.Context) {
	collection, idOrSlug := c.Param("collection"), c.Param("idOrSlug")
	if d.denyUnless(c, collection, "read") {
		return
	}
	item, err := d.Queries.GetContent(c.Request.Context(), collection, idOrSlug)
	// A draft is indistinguishable from a missing item to public readers:
	// confirming it exists would leak the slug they are guessing at.
	if err != nil || (item.Status != store.StatusPublished && !middleware.CanReadUnpublished(c)) {
		fail(c, http.StatusNotFound, "Content item not found")
		return
	}
	{
		items := []store.ContentItem{*item}
		d.filterFields(c, collection, items)
		applyLocale(items, c.Query("locale"))
		item = &items[0]
	}
	if c.Query("populate") != "" {
		if col, err := d.Queries.GetCollectionBySlugOrID(c.Request.Context(), collection); err == nil {
			items := []store.ContentItem{*item}
			d.populateRelations(c, col, items)
			item = &items[0]
		}
	}
	ok(c, item, nil)
}

// CreateContent mirrors POST /api/content/:collection.
func (d *Deps) CreateContent(c *gin.Context) {
	collection := c.Param("collection")
	var body struct {
		Data      map[string]json.RawMessage `json:"data"`
		SEO       *store.SeoMetadata         `json:"seo"`
		Status    store.ContentStatus        `json:"status"`
		Slug      string                     `json:"slug"`
		PublishAt *time.Time                 `json:"publishAt"`
		Translations map[string]map[string]json.RawMessage `json:"translations"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if body.Status == "" {
		body.Status = store.StatusDraft
	}

	if body.Status == store.StatusPublished && body.PublishAt != nil && !body.PublishAt.IsZero() {
		fail(c, http.StatusBadRequest, "publishAt cannot be combined with an immediate publish")
		return
	}

	if !validStatus(body.Status) {
		fail(c, http.StatusBadRequest, "status must be draft, published, or archived")
		return
	}
	ctx := c.Request.Context()
	col, err := d.Queries.GetCollectionBySlugOrID(ctx, collection)
	if err != nil {
		fail(c, http.StatusNotFound, "Collection does not exist")
		return
	}
	// The route accepts a collection id or slug; items always store the
	// slug. Storing the id orphaned the item from its collection.
	collection = col.Slug
	if d.denyUnless(c, collection, "create") || d.checkWriteFields(c, collection, body.Data) {
		return
	}
	if err := validateContentData(col, body.Data, body.Status == store.StatusPublished); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if err := d.checkRelations(c, col, body.Data); err != nil {
		fail(c, http.StatusUnprocessableEntity, err.Error())
		return
	}
	if c.GetHeader("X-CMS-Hook-Depth") == "" {
		if body.Data == nil {
			body.Data = map[string]json.RawMessage{}
		}
		hooked, herr := pluginhooks.Run(ctx, d.Queries, store.HookBeforeCreate, collection, body.Slug, string(body.Status), body.Data)
		if herr != nil {
			fail(c, http.StatusUnprocessableEntity, herr.Error())
			return
		}
		body.Data = hooked
		if err := d.checkRelations(c, col, body.Data); err != nil {
			fail(c, http.StatusUnprocessableEntity, "hook output failed validation: "+err.Error())
			return
		}
		if err := validateContentData(col, body.Data, body.Status == store.StatusPublished); err != nil {
			fail(c, http.StatusUnprocessableEntity, "hook output failed validation: "+err.Error())
			return
		}
	}

	titleVal := rawFieldText(body.Data["title"])
	if titleVal == "" {
		titleVal = rawFieldText(body.Data["name"])
	}
	if titleVal == "" {
		titleVal = "Untitled"
	}
	computedSlug := body.Slug
	if computedSlug == "" {
		computedSlug = slugify(titleVal)
		if computedSlug == "" {
			computedSlug = "item-" + itoa(time.Now().UnixMilli())
		}
	}
	seo := body.SEO
	if seo == nil {
		excerpt := rawFieldText(body.Data["excerpt"])
		if excerpt == "" {
			excerpt = rawFieldText(body.Data["summary"])
		}
		seo = &store.SeoMetadata{MetaTitle: titleVal, MetaDescription: excerpt}
	}

	now := time.Now().UTC()
	item := store.ContentItem{
		ID:             fmt.Sprintf("item_%d_%s", now.UnixMilli(), randomHex5()),
		CollectionSlug: collection,
		Status:         body.Status,
		Slug:           computedSlug,
		Data:           body.Data,
		SEO:            *seo,
		CreatedAt:      now,
		UpdatedAt:      now,
		Translations:   cleanTranslations(body.Translations),
	}
	if body.Status == store.StatusPublished {
		item.PublishedAt = nowPtr()
	}
	// Schedule: drafts only, strictly in the future.
	if body.PublishAt != nil && !body.PublishAt.IsZero() {
		if body.Status != store.StatusDraft {
			fail(c, http.StatusBadRequest, "publishAt requires draft status")
			return
		}
		if body.PublishAt.Before(time.Now().UTC()) {
			fail(c, http.StatusBadRequest, "publishAt must be in the future")
			return
		}
		item.PublishAt = body.PublishAt
	}
	pendingReview := col.RequireApproval && body.Status == store.StatusPublished &&
		middleware.GetRequestRole(c) != middleware.RoleAdmin
	if pendingReview {
		item.Status = store.StatusDraft
		item.PublishedAt = nil
		item.ReviewStatus = "pending"
	}
	if err := d.Queries.InsertContent(ctx, item); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	// Revision 1: the initial snapshot.
	if data, err := json.Marshal(item.Data); err == nil {
		if seo, err := json.Marshal(item.SEO); err == nil {
			if err := d.Queries.InsertRevision(ctx, item.ID, item.Slug, string(item.Status), middleware.UserName(c), data, seo); err != nil {
				log.Printf("[revisions] create snapshot failed for %s: %v", item.ID, err)
			}
		}
	}

	if pendingReview {
		_ = d.Queries.SetReviewStatus(ctx, item.ID, "pending", "")
	}
	d.audit(c, "content.create", collection, item.Slug, string(item.Status))
	go d.Dispatcher.Dispatch(c.Request.Context(), store.EventCreate, collection, item)
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": item})
}

// UpdateContent mirrors PUT /api/content/:collection/:id.
func (d *Deps) UpdateContent(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")
	if d.denyUnless(c, collection, "update") {
		return
	}

	var patch struct {
		Data      map[string]json.RawMessage `json:"data"`
		SEO       map[string]interface{}     `json:"seo"`
		Status    store.ContentStatus        `json:"status"`
		Slug      string                     `json:"slug"`
		PublishAt *time.Time                 `json:"publishAt"`
		Translations map[string]map[string]json.RawMessage `json:"translations"`
	}
	// Read the body once, then unmarshal it twice: once into the typed patch
	// and once as a raw field map — so "publishAt": null can be distinguished
	// from an omitted publishAt (Go collapses both to a nil pointer).
	rawBody, bodyErr := io.ReadAll(c.Request.Body)
	if bodyErr != nil {
		fail(c, http.StatusBadRequest, "could not read request body")
		return
	}
	if err := json.Unmarshal(rawBody, &patch); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	var rawFields map[string]json.RawMessage
	_ = json.Unmarshal(rawBody, &rawFields)
	_, publishAtProvided := rawFields["publishAt"]
	if d.checkWriteFields(c, collection, patch.Data) {
		return
	}

	if patch.Status != "" && !validStatus(patch.Status) {
		fail(c, http.StatusBadRequest, "status must be draft, published, or archived")
		return
	}
	// Verify the item exists in this collection.
	cur, err := d.Queries.GetContent(c.Request.Context(), collection, id)
	if err != nil {
		fail(c, http.StatusNotFound, "Item not found")
		return
	}
	// Validate the merged result, not just the patch: publishing an item
	// whose stored data violates the schema must fail here, and a patch
	// cannot smuggle a wrong-typed value past a partial check.
	if col, cerr := d.Queries.GetCollectionBySlugOrID(c.Request.Context(), cur.CollectionSlug); cerr == nil {
		merged := make(map[string]json.RawMessage, len(cur.Data))
		for k, v := range cur.Data {
			merged[k] = v
		}
		for k, v := range patch.Data {
			merged[k] = v
		}
		effectiveStatus := cur.Status
		if patch.Status != "" {
			effectiveStatus = patch.Status
		}
		if err := validateContentData(col, merged, effectiveStatus == store.StatusPublished); err != nil {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		if err := d.checkRelations(c, col, merged); err != nil {
			fail(c, http.StatusUnprocessableEntity, err.Error())
			return
		}
	}

	if c.GetHeader("X-CMS-Hook-Depth") == "" {
		merged := make(map[string]json.RawMessage, len(cur.Data))
		for k, v := range cur.Data {
			merged[k] = v
		}
		for k, v := range patch.Data {
			merged[k] = v
		}
		effectiveStatus := cur.Status
		if patch.Status != "" {
			effectiveStatus = patch.Status
		}
		hooked, herr := pluginhooks.Run(c.Request.Context(), d.Queries, store.HookBeforeUpdate, cur.CollectionSlug, cur.Slug, string(effectiveStatus), merged)
		if herr != nil {
			fail(c, http.StatusUnprocessableEntity, herr.Error())
			return
		}
		if col, cerr := d.Queries.GetCollectionBySlugOrID(c.Request.Context(), cur.CollectionSlug); cerr == nil {
			if err := d.checkRelations(c, col, hooked); err != nil {
				fail(c, http.StatusUnprocessableEntity, "hook output failed validation: "+err.Error())
				return
			}
			if err := validateContentData(col, hooked, effectiveStatus == store.StatusPublished); err != nil {
				fail(c, http.StatusUnprocessableEntity, "hook output failed validation: "+err.Error())
				return
			}
		}
		// Only fields the hook actually changed become the patch, so a
		// concurrent edit to another field is not overwritten by the
		// snapshot the hook saw.
		changed := map[string]json.RawMessage{}
		for k, v := range hooked {
			if old, present := merged[k]; !present || string(old) != string(v) {
				changed[k] = v
			}
		}
		if patch.Data == nil && len(changed) == 0 {
			// status-only update, hook approved unchanged
		} else {
			if patch.Data == nil {
				patch.Data = map[string]json.RawMessage{}
			}
			for k, v := range changed {
				patch.Data[k] = v
			}
		}
	}

	var statusPtr, slugPtr *string
	if patch.Status != "" {
		s := string(patch.Status)
		statusPtr = &s
	}
	if patch.Slug != "" {
		s := patch.Slug
		slugPtr = &s
	}
	var dataPatch, seoPatch []byte
	if patch.Data != nil {
		dataPatch, _ = json.Marshal(patch.Data)
	}
	if patch.SEO != nil {
		seoPatch, _ = json.Marshal(patch.SEO)
	}
	var publishedAt *time.Time
	if statusPtr != nil && *statusPtr == string(store.StatusPublished) && cur.Status != store.StatusPublished {
		publishedAt = nowPtr()
	}

	// Scheduling rules: only drafts may carry a schedule; publishing clears it.
	// publishAtProvided distinguishes an explicit "publishAt: null" (cancel the
	// schedule) from an omitted field (leave the schedule untouched).
	var publishAt *time.Time
	if publishAtProvided {
		if patch.PublishAt != nil && !patch.PublishAt.IsZero() {
			if statusPtr != nil && *statusPtr == string(store.StatusPublished) {
				fail(c, http.StatusBadRequest, "publishAt cannot be combined with an immediate publish")
				return
			}
			if cur.Status == store.StatusPublished {
				fail(c, http.StatusBadRequest, "cannot schedule an already-published item")
				return
			}
			if patch.PublishAt.Before(time.Now().UTC()) {
				fail(c, http.StatusBadRequest, "publishAt must be in the future")
				return
			}
			publishAt = patch.PublishAt
		} else {
			publishAt = nil // explicit null/zero = cancel the schedule
		}
	} else {
		publishAt = cur.PublishAt // omitted — untouched
	}
	if statusPtr != nil && *statusPtr == string(store.StatusPublished) {
		publishAt = nil // published items are never scheduled
	}

	pendingReview := false
	if statusPtr != nil && *statusPtr == string(store.StatusPublished) && cur.Status != store.StatusPublished &&
		middleware.GetRequestRole(c) != middleware.RoleAdmin && cur.ReviewStatus != "approved" {
		if col, cerr := d.Queries.GetCollectionBySlugOrID(c.Request.Context(), cur.CollectionSlug); cerr == nil && col.RequireApproval {
			pendingReview = true
			draft := string(store.StatusDraft)
			statusPtr = &draft
			publishedAt = nil
		}
	}
	updated, err := d.Queries.UpdateContent(c.Request.Context(), cur.ID, statusPtr, slugPtr, dataPatch, seoPatch, publishedAt, publishAt)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	// Snapshot every update as a new revision.
	if data, err := json.Marshal(updated.Data); err == nil {
		if seo, err := json.Marshal(updated.SEO); err == nil {
			if err := d.Queries.InsertRevision(c.Request.Context(), updated.ID, updated.Slug, string(updated.Status), middleware.UserName(c), data, seo); err != nil {
				log.Printf("[revisions] update snapshot failed for %s: %v", updated.ID, err)
			}
		}
	}

	if pendingReview {
		_ = d.Queries.SetReviewStatus(c.Request.Context(), updated.ID, "pending", "")
		updated.ReviewStatus = "pending"
	}
	if patch.Translations != nil {
		cleaned := cleanTranslations(patch.Translations)
		_ = d.Queries.SetTranslations(c.Request.Context(), updated.ID, cleaned)
		updated.Translations = cleaned
	}
	d.audit(c, "content.update", collection, updated.Slug, string(updated.Status))
	go d.Dispatcher.Dispatch(c.Request.Context(), store.EventUpdate, collection, *updated)
	ok(c, updated, nil)
}

// ListRevisions mirrors GET /api/revisions/:collection/:id.
func (d *Deps) ListRevisions(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")
	item, err := d.Queries.GetContent(c.Request.Context(), collection, id)
	if err != nil {
		fail(c, http.StatusNotFound, "Item not found")
		return
	}
	limit := 50
	if n, err := strconv.Atoi(c.Query("limit")); err == nil && n > 0 && n <= 200 {
		limit = n
	}
	revs, err := d.Queries.ListRevisions(c.Request.Context(), item.ID, limit)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if revs == nil {
		revs = []store.ContentRevision{}
	}
	ok(c, revs, gin.H{"meta": gin.H{"total": len(revs)}})
}

// RestoreRevision mirrors POST /api/revisions/:collection/:id/:revisionId/restore.
// Restoring data+seo+slug from a snapshot is itself snapshotted as a new revision,
// so history stays a complete, undoable chain.
func (d *Deps) RestoreRevision(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	collection, id := c.Param("collection"), c.Param("id")
	item, err := d.Queries.GetContent(c.Request.Context(), collection, id)
	if err != nil {
		fail(c, http.StatusNotFound, "Item not found")
		return
	}
	rev, err := d.Queries.GetRevision(c.Request.Context(), item.ID, c.Param("revisionId"))
	if err != nil {
		fail(c, http.StatusNotFound, "Revision not found")
		return
	}

	dataPatch, _ := json.Marshal(rev.Data)
	var seoPatch map[string]interface{}
	_ = json.Unmarshal(rev.SEO, &seoPatch)
	slugPtr := rev.Slug

	// Status and scheduling are intentionally NOT restored — restore is a
	// content operation, not a lifecycle rollback.
	updated, err := d.Queries.UpdateContent(c.Request.Context(), item.ID, nil, &slugPtr, dataPatch, mustBytes(seoPatch), nil, item.PublishAt)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if data, err := json.Marshal(updated.Data); err == nil {
		if seo, err := json.Marshal(updated.SEO); err == nil {
			_ = d.Queries.InsertRevision(c.Request.Context(), updated.ID, updated.Slug, string(updated.Status), middleware.UserName(c)+" (restored v"+strconv.Itoa(rev.Version)+")", data, seo)
		}
	}

	go d.Dispatcher.Dispatch(c.Request.Context(), store.EventUpdate, collection, *updated)
	ok(c, updated, gin.H{"message": "Restored content from revision v" + strconv.Itoa(rev.Version)})
}

// mustBytes marshals v, returning null-JSON on failure (never nil for map input).
func mustBytes(v interface{}) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		return []byte("{}")
	}
	return b
}

// DeleteContent mirrors DELETE /api/content/:collection/:id.
// Soft delete: the item moves to trash (recoverable) instead of being
// destroyed; permanent removal happens via /api/trash.
func (d *Deps) DeleteContent(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")
	if d.denyUnless(c, collection, "delete") {
		return
	}

	// Verify it belongs to the given collection (id may be a slug).
	item, err := d.Queries.GetContent(c.Request.Context(), collection, id)
	if err != nil {
		fail(c, http.StatusNotFound, "Item not found")
		return
	}
	deleted, err := d.Queries.SoftDeleteContent(c.Request.Context(), item.ID, middleware.UserName(c))
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	d.audit(c, "content.delete", collection, deleted.Slug, "")
	go d.Dispatcher.Dispatch(c.Request.Context(), store.EventDelete, collection, *deleted)
	ok(c, nil, gin.H{"message": "Item moved to trash"})
}

// BatchStatus mirrors POST /api/content/batch/status (and legacy alias).
func (d *Deps) BatchStatus(c *gin.Context) {
	var body struct {
		IDs    []string            `json:"ids"`
		Status store.ContentStatus `json:"status"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || len(body.IDs) == 0 {
		fail(c, http.StatusBadRequest, "Array of item IDs is required")
		return
	}
	if body.Status != store.StatusDraft && body.Status != store.StatusPublished && body.Status != store.StatusArchived {
		fail(c, http.StatusBadRequest, "Invalid target status. Must be draft, published, or archived.")
		return
	}
	if len(body.IDs) > 500 {
		fail(c, http.StatusBadRequest, "At most 500 items per batch.")
		return
	}
	byID, _ := d.Queries.GetContentByIDs(c.Request.Context(), body.IDs)

	updatedItems := make([]store.ContentItem, 0)
	statusStr := string(body.Status)
	collections := map[string]*store.CollectionSchema{}
	deniedCols := map[string]bool{}
	for _, id := range body.IDs {
		cur := byID[id]
		if cur == nil {
			continue
		}
		if denied, seen := deniedCols[cur.CollectionSlug]; seen {
			if denied {
				continue
			}
		} else if perm := d.permissionFor(c, cur.CollectionSlug); perm != nil && !perm.CanUpdate {
			deniedCols[cur.CollectionSlug] = true
			continue
		} else {
			deniedCols[cur.CollectionSlug] = false
		}
		// Batch-publishing obeys the same schema rules as publishing one
		// item; items that fail stay in their current state.
		if body.Status == store.StatusPublished {
			col, cached := collections[cur.CollectionSlug]
			if !cached {
				col, _ = d.Queries.GetCollectionBySlugOrID(c.Request.Context(), cur.CollectionSlug)
				collections[cur.CollectionSlug] = col
			}
			if col != nil && validateContentData(col, cur.Data, true) != nil {
				continue
			}
		}
		// Batch writes pass the same hook gate as single updates; a
		// rejected item stays in its current state.
		var dataPatch []byte
		if c.GetHeader("X-CMS-Hook-Depth") == "" {
			hooked, herr := pluginhooks.Run(c.Request.Context(), d.Queries, store.HookBeforeUpdate, cur.CollectionSlug, cur.Slug, string(body.Status), cur.Data)
			if herr != nil {
				continue
			}
			changed := map[string]json.RawMessage{}
			for k, v := range hooked {
				if old, present := cur.Data[k]; !present || string(old) != string(v) {
					changed[k] = v
				}
			}
			if len(changed) > 0 {
				if col, cerr := d.Queries.GetCollectionBySlugOrID(c.Request.Context(), cur.CollectionSlug); cerr == nil && col != nil {
					if validateContentData(col, hooked, body.Status == store.StatusPublished) != nil {
						continue
					}
				}
				dataPatch, _ = json.Marshal(changed)
			}
		}
		var publishedAt *time.Time
		if body.Status == store.StatusPublished && cur.Status != store.StatusPublished {
			publishedAt = nowPtr()
		}
		// Batch-publishing cancels any pending schedule (PublishIfDue rules:
		// a published item is never scheduled).
		publishAt := cur.PublishAt
		if body.Status == store.StatusPublished {
			publishAt = nil
		}
		updated, err := d.Queries.UpdateContent(c.Request.Context(), id, &statusStr, nil, dataPatch, nil, publishedAt, publishAt)
		if err != nil {
			continue
		}
		updatedItems = append(updatedItems, *updated)
	}

	for _, item := range updatedItems {
		go d.Dispatcher.Dispatch(c.Request.Context(), store.EventUpdate, item.CollectionSlug, item)
	}

	ok(c, nil, gin.H{
		"updatedCount": len(updatedItems),
		"items":        updatedItems,
		"message":      fmt.Sprintf("Successfully updated status of %d items to '%s'", len(updatedItems), body.Status),
	})
}

// BatchDelete mirrors POST /api/content/batch/delete (and legacy alias).
// Soft delete: every item lands in trash and stays recoverable.
func (d *Deps) BatchDelete(c *gin.Context) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || len(body.IDs) == 0 {
		fail(c, http.StatusBadRequest, "Array of item IDs is required")
		return
	}

	if len(body.IDs) > 500 {
		fail(c, http.StatusBadRequest, "At most 500 items per batch.")
		return
	}
	// Granular rules: only delete items whose collection allows it.
	existing, _ := d.Queries.GetContentByIDs(c.Request.Context(), body.IDs)
	permCache := map[string]bool{}
	allowedIDs := make([]string, 0, len(body.IDs))
	for _, id := range body.IDs {
		item := existing[id]
		if item == nil {
			continue
		}
		allowed, seen := permCache[item.CollectionSlug]
		if !seen {
			perm := d.permissionFor(c, item.CollectionSlug)
			allowed = perm == nil || perm.CanDelete
			permCache[item.CollectionSlug] = allowed
		}
		if allowed {
			allowedIDs = append(allowedIDs, id)
		}
	}
	deletedItems, err := d.Queries.SoftDeleteContentBatch(c.Request.Context(), allowedIDs, middleware.UserName(c))
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	deletedIDs := make([]string, len(deletedItems))
	for i, item := range deletedItems {
		deletedIDs[i] = item.ID
		go d.Dispatcher.Dispatch(c.Request.Context(), store.EventDelete, item.CollectionSlug, item)
	}

	ok(c, nil, gin.H{
		"deletedCount": len(deletedItems),
		"deletedIds":   deletedIDs,
		"message":      fmt.Sprintf("Successfully moved %d content items to trash", len(deletedItems)),
	})
}

func atoiDefault(s string, def int) int {
	if s == "" {
		return def
	}
	n, err := strconv.Atoi(s)
	if err != nil || n < 1 {
		return def
	}
	return n
}

func randomHex5() string {
	const chars = "abcdefghijklmnopqrstuvwxyz01234"
	b := make([]byte, 5)
	now := time.Now().UnixNano()
	for i := range b {
		b[i] = chars[now%int64(len(chars))]
		now /= int64(len(chars))
	}
	return string(b)
}

// ListAllContentItems mirrors GET /api/content — every item in the
// workspace in one query, so the studio does not fetch per collection.
// Public readers only see published; restricted API keys cannot use
// this route at all (scope check requires a collection path).
func (d *Deps) ListAllContentItems(c *gin.Context) {
	items, err := d.Queries.ListAllContent(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !middleware.CanReadUnpublished(c) {
		published := make([]store.ContentItem, 0, len(items))
		for _, item := range items {
			if item.Status == store.StatusPublished {
				published = append(published, item)
			}
		}
		items = published
	}
	// Granular rules per collection: hide unreadable, strip fields.
	permCache := map[string]*store.RolePermission{}
	visible := make([]store.ContentItem, 0, len(items))
	for _, item := range items {
		perm, seen := permCache[item.CollectionSlug]
		if !seen {
			perm = d.permissionFor(c, item.CollectionSlug)
			permCache[item.CollectionSlug] = perm
		}
		if perm != nil && !perm.CanRead {
			continue
		}
		visible = append(visible, item)
	}
	items = visible
	byCollection := map[string][]int{}
	for i, item := range items {
		byCollection[item.CollectionSlug] = append(byCollection[item.CollectionSlug], i)
	}
	for collection, idxs := range byCollection {
		group := make([]store.ContentItem, len(idxs))
		for j, idx := range idxs {
			group[j] = items[idx]
		}
		d.filterFields(c, collection, group)
		for j, idx := range idxs {
			items[idx] = group[j]
		}
	}
	if items == nil {
		items = []store.ContentItem{}
	}
	ok(c, items, gin.H{"meta": gin.H{"total": len(items)}})
}

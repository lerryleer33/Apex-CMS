package handlers

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/store"
)

// ListContent mirrors GET /api/content/:collection.
func (d *Deps) ListContent(c *gin.Context) {
	collection := c.Param("collection")

	// Optional API-key rate limiting.
	apiKey := c.GetHeader("x-api-key")
	if apiKey == "" {
		apiKey = c.Query("apiKey")
	}
	if apiKey == "" {
		apiKey = c.GetHeader("Authorization")
	}
	lower := strings.ToLower(apiKey)
	if apiKey != "" && !strings.Contains(lower, "admin") && !strings.Contains(lower, "editor") && !strings.Contains(lower, "viewer") {
		res := d.Limiter.Check(c.Request.Context(), apiKey, collection)
		if res.Limit > 0 {
			c.Header("X-RateLimit-Limit", strconv.Itoa(res.Limit))
		}
		c.Header("X-RateLimit-Remaining", strconv.Itoa(res.Remaining))
		if !res.Reset.IsZero() {
			c.Header("X-RateLimit-Reset", res.Reset.UTC().Format(time.RFC3339Nano))
		}
		if !res.Allowed {
			if res.RetryAfter > 0 {
				c.Header("Retry-After", strconv.Itoa(res.RetryAfter))
			}
			c.JSON(res.Status, gin.H{
				"success": false, "error": res.Error,
				"retryAfter": res.RetryAfter, "limit": res.Limit,
				"remaining": 0, "reset": res.Reset.UTC().Format(time.RFC3339Nano),
			})
			return
		}
	}

	status := c.Query("status")
	search := strings.ToLower(c.Query("search"))
	sortExpr := c.Query("sort")
	limit := atoiDefault(c.Query("limit"), 50)
	page := atoiDefault(c.Query("page"), 1)
	fieldsParam := c.Query("fields")

	results, err := d.Queries.ListContentByCollection(c.Request.Context(), collection)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if results == nil {
		results = []store.ContentItem{}
	}

	filtered := make([]store.ContentItem, 0, len(results))
	for _, item := range results {
		if status != "" && string(item.Status) != status {
			continue
		}
		if search != "" && !matchesSearch(item, search) {
			continue
		}
		filtered = append(filtered, item)
	}

	if sortExpr != "" {
		sortItems(filtered, sortExpr)
	} else {
		sort.Slice(filtered, func(i, j int) bool {
			return filtered[i].CreatedAt.After(filtered[j].CreatedAt)
		})
	}

	total := len(filtered)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}
	paginated := filtered[start:end]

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

func matchesSearch(item store.ContentItem, q string) bool {
	title := strings.ToLower(rawFieldText(item.Data["title"]) + rawFieldText(item.Data["name"]))
	excerpt := strings.ToLower(rawFieldText(item.Data["excerpt"]) + rawFieldText(item.Data["summary"]))
	keyword := strings.ToLower(item.SEO.FocusKeyword)
	slug := strings.ToLower(item.Slug)
	return strings.Contains(title, q) || strings.Contains(excerpt, q) ||
		strings.Contains(slug, q) || strings.Contains(keyword, q)
}

func sortItems(items []store.ContentItem, expr string) {
	parts := strings.Split(expr, ":")
	field := parts[0]
	desc := len(parts) > 1 && parts[1] == "desc"
	sort.SliceStable(items, func(i, j int) bool {
		a, b := sortValue(items[i], field), sortValue(items[j], field)
		less, greater := false, false
		if as, aok := a.(string); aok {
			if bs, bok := b.(string); bok {
				less, greater = as < bs, as > bs
			}
		} else if af, aok := a.(float64); aok {
			if bf, bok := b.(float64); bok {
				less, greater = af < bf, af > bf
			}
		}
		if desc {
			return greater
		}
		return less
	})
}

func sortValue(item store.ContentItem, field string) interface{} {
	switch field {
	case "createdAt":
		return item.CreatedAt.Format(time.RFC3339Nano)
	case "updatedAt":
		return item.UpdatedAt.Format(time.RFC3339Nano)
	case "status":
		return string(item.Status)
	case "slug":
		return item.Slug
	}
	if raw, ok := item.Data[field]; ok {
		var v interface{}
		if err := json.Unmarshal(raw, &v); err == nil {
			return v
		}
	}
	return ""
}

// GetContent mirrors GET /api/content/:collection/:idOrSlug.
func (d *Deps) GetContent(c *gin.Context) {
	collection, idOrSlug := c.Param("collection"), c.Param("idOrSlug")
	item, err := d.Queries.GetContent(c.Request.Context(), collection, idOrSlug)
	if err != nil {
		fail(c, http.StatusNotFound, "Content item not found")
		return
	}
	ok(c, item, nil)
}

// CreateContent mirrors POST /api/content/:collection.
func (d *Deps) CreateContent(c *gin.Context) {
	collection := c.Param("collection")
	var body struct {
		Data   map[string]json.RawMessage `json:"data"`
		SEO    *store.SeoMetadata         `json:"seo"`
		Status store.ContentStatus        `json:"status"`
		Slug   string                     `json:"slug"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if body.Status == "" {
		body.Status = store.StatusDraft
	}

	ctx := c.Request.Context()
	if _, err := d.Queries.GetCollectionBySlugOrID(ctx, collection); err != nil {
		fail(c, http.StatusNotFound, "Collection does not exist")
		return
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
		computedSlug = contentSlugify(titleVal)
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
	}
	if body.Status == store.StatusPublished {
		item.PublishedAt = nowPtr()
	}
	if err := d.Queries.InsertContent(ctx, item); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	go d.Dispatcher.Dispatch(store.EventCreate, collection, item)
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": item})
}

// UpdateContent mirrors PUT /api/content/:collection/:id.
func (d *Deps) UpdateContent(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")

	var patch struct {
		Data   map[string]json.RawMessage `json:"data"`
		SEO    map[string]interface{}     `json:"seo"`
		Status store.ContentStatus        `json:"status"`
		Slug   string                     `json:"slug"`
	}
	if err := c.ShouldBindJSON(&patch); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}

	// Verify the item exists in this collection.
	cur, err := d.Queries.GetContent(c.Request.Context(), collection, id)
	if err != nil {
		fail(c, http.StatusNotFound, "Item not found")
		return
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

	updated, err := d.Queries.UpdateContent(c.Request.Context(), cur.ID, statusPtr, slugPtr, dataPatch, seoPatch, publishedAt)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	go d.Dispatcher.Dispatch(store.EventUpdate, collection, *updated)
	ok(c, updated, nil)
}

// DeleteContent mirrors DELETE /api/content/:collection/:id.
func (d *Deps) DeleteContent(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")

	// Verify it belongs to the given collection.
	if _, err := d.Queries.GetContent(c.Request.Context(), collection, id); err != nil {
		fail(c, http.StatusNotFound, "Item not found")
		return
	}
	deleted, err := d.Queries.DeleteContent(c.Request.Context(), id)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	go d.Dispatcher.Dispatch(store.EventDelete, collection, *deleted)
	ok(c, nil, gin.H{"message": "Item deleted successfully"})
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

	updatedItems := make([]store.ContentItem, 0)
	statusStr := string(body.Status)
	for _, id := range body.IDs {
		cur, err := d.Queries.GetContentByID(c.Request.Context(), id)
		if err != nil {
			continue
		}
		var publishedAt *time.Time
		if body.Status == store.StatusPublished && cur.Status != store.StatusPublished {
			publishedAt = nowPtr()
		}
		updated, err := d.Queries.UpdateContent(c.Request.Context(), id, &statusStr, nil, nil, nil, publishedAt)
		if err != nil {
			continue
		}
		updatedItems = append(updatedItems, *updated)
	}

	for _, item := range updatedItems {
		go d.Dispatcher.Dispatch(store.EventUpdate, item.CollectionSlug, item)
	}

	ok(c, nil, gin.H{
		"updatedCount": len(updatedItems),
		"items":        updatedItems,
		"message":      fmt.Sprintf("Successfully updated status of %d items to '%s'", len(updatedItems), body.Status),
	})
}

// BatchDelete mirrors POST /api/content/batch/delete (and legacy alias).
func (d *Deps) BatchDelete(c *gin.Context) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || len(body.IDs) == 0 {
		fail(c, http.StatusBadRequest, "Array of item IDs is required")
		return
	}

	deletedItems := make([]store.ContentItem, 0)
	for _, id := range body.IDs {
		item, err := d.Queries.DeleteContent(c.Request.Context(), id)
		if err != nil {
			continue
		}
		deletedItems = append(deletedItems, *item)
	}

	deletedIDs := make([]string, len(deletedItems))
	for i, item := range deletedItems {
		deletedIDs[i] = item.ID
		go d.Dispatcher.Dispatch(store.EventDelete, item.CollectionSlug, item)
	}

	ok(c, nil, gin.H{
		"deletedCount": len(deletedItems),
		"deletedIds":   deletedIDs,
		"message":      fmt.Sprintf("Successfully deleted %d content items", len(deletedItems)),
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

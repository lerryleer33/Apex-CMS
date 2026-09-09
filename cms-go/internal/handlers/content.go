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

	"moderncms/internal/middleware"
	"moderncms/internal/ratelimit"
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
		res := ratelimit.Check(d.Store, apiKey, collection)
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

	d.Store.RLock()
	results := make([]store.ContentItem, 0, len(d.Store.ContentItems))
	for _, item := range d.Store.ContentItems {
		if item.CollectionSlug != collection {
			continue
		}
		if status != "" && string(item.Status) != status {
			continue
		}
		if search != "" && !matchesSearch(item, search) {
			continue
		}
		results = append(results, item)
	}
	d.Store.RUnlock()

	if sortExpr != "" {
		sortItems(results, sortExpr)
	} else {
		sort.Slice(results, func(i, j int) bool {
			return results[i].CreatedAt.After(results[j].CreatedAt)
		})
	}

	total := len(results)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}
	paginated := results[start:end]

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
	case "status", "slug":
		if field == "status" {
			return string(item.Status)
		}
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
	d.Store.RLock()
	defer d.Store.RUnlock()
	for _, item := range d.Store.ContentItems {
		if item.CollectionSlug == collection && (item.ID == idOrSlug || item.Slug == idOrSlug) {
			ok(c, item, nil)
			return
		}
	}
	fail(c, http.StatusNotFound, "Content item not found")
}

// CreateContent mirrors POST /api/content/:collection.
func (d *Deps) CreateContent(c *gin.Context) {
	collection := c.Param("collection")
	var body struct {
		Data   map[string]json.RawMessage `json:"data"`
		SEO    *store.SeoMetadata          `json:"seo"`
		Status store.ContentStatus         `json:"status"`
		Slug   string                      `json:"slug"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if body.Status == "" {
		body.Status = store.StatusDraft
	}

	d.Store.Lock()
	defer d.Store.Unlock()
	found := false
	for _, col := range d.Store.Collections {
		if col.Slug == collection {
			found = true
			break
		}
	}
	if !found {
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
	d.Store.ContentItems = append([]store.ContentItem{item}, d.Store.ContentItems...)

	go d.Dispatcher.Dispatch(store.EventCreate, collection, item)
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": item})
}

// UpdateContent mirrors PUT /api/content/:collection/:id.
func (d *Deps) UpdateContent(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")

	var patch struct {
		Data   map[string]json.RawMessage `json:"data"`
		SEO    map[string]interface{}      `json:"seo"`
		Status store.ContentStatus         `json:"status"`
		Slug   string                      `json:"slug"`
	}
	if err := c.ShouldBindJSON(&patch); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.ContentItems {
		item := &d.Store.ContentItems[i]
		if item.CollectionSlug != collection || item.ID != id {
			continue
		}
		incomingStatus := item.Status
		if patch.Status != "" {
			incomingStatus = patch.Status
		}
		wasPublished := item.Status == store.StatusPublished

		if patch.Data != nil {
			for k, v := range patch.Data {
				item.Data[k] = v
			}
		}
		if patch.SEO != nil {
			merged, err := mergeJSON(jsonMarshalMust(item.SEO), jsonMarshalMust(patch.SEO))
			if err == nil {
				_ = json.Unmarshal(merged, &item.SEO)
			}
		}
		if patch.Slug != "" {
			item.Slug = patch.Slug
		}
		if patch.Status != "" {
			item.Status = patch.Status
		}
		item.UpdatedAt = time.Now().UTC()
		if incomingStatus == store.StatusPublished && !wasPublished {
			item.PublishedAt = nowPtr()
		}

		updated := *item
		go d.Dispatcher.Dispatch(store.EventUpdate, collection, updated)
		ok(c, updated, nil)
		return
	}
	fail(c, http.StatusNotFound, "Item not found")
}

// DeleteContent mirrors DELETE /api/content/:collection/:id.
func (d *Deps) DeleteContent(c *gin.Context) {
	collection, id := c.Param("collection"), c.Param("id")

	d.Store.Lock()
	var deleted *store.ContentItem
	kept := make([]store.ContentItem, 0, len(d.Store.ContentItems))
	for _, item := range d.Store.ContentItems {
		if item.CollectionSlug == collection && item.ID == id {
			itemCopy := item
			deleted = &itemCopy
			continue
		}
		kept = append(kept, item)
	}
	d.Store.ContentItems = kept
	d.Store.Unlock()

	if deleted == nil {
		fail(c, http.StatusNotFound, "Item not found")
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

	now := time.Now().UTC()
	updatedItems := make([]store.ContentItem, 0)

	d.Store.Lock()
	for i := range d.Store.ContentItems {
		item := &d.Store.ContentItems[i]
		if !containsStr(body.IDs, item.ID) {
			continue
		}
		wasPublished := item.Status == store.StatusPublished
		item.Status = body.Status
		item.UpdatedAt = now
		if body.Status == store.StatusPublished && !wasPublished {
			item.PublishedAt = nowPtr()
		}
		updatedItems = append(updatedItems, *item)
	}
	d.Store.Unlock()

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

	d.Store.Lock()
	kept := make([]store.ContentItem, 0, len(d.Store.ContentItems))
	for _, item := range d.Store.ContentItems {
		if containsStr(body.IDs, item.ID) {
			deletedItems = append(deletedItems, item)
		} else {
			kept = append(kept, item)
		}
	}
	d.Store.ContentItems = kept
	d.Store.Unlock()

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

func containsStr(list []string, v string) bool {
	for _, s := range list {
		if s == v {
			return true
		}
	}
	return false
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

var _ = middleware.RoleAdmin // keep import if unused after edits

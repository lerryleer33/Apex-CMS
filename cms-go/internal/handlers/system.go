// Package handlers implements the CMS REST API on top of Gin.
package handlers

import (
	"encoding/json"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
	"moderncms/internal/webhook"
)

const cmsVersion = "1.2.0"

// Deps bundles shared dependencies for all handlers.
type Deps struct {
	Store      *store.Store
	Dispatcher *webhook.Dispatcher
}

func nowPtr() *time.Time {
	t := time.Now().UTC()
	return &t
}

func ok(c *gin.Context, data interface{}, meta gin.H) {
	body := gin.H{"success": true, "data": data}
	for k, v := range meta {
		body[k] = v
	}
	c.JSON(http.StatusOK, body)
}

func fail(c *gin.Context, status int, msg string) {
	c.JSON(status, gin.H{"success": false, "error": msg})
}

// AuthMe mirrors GET /api/auth/me.
func (d *Deps) AuthMe(c *gin.Context) {
	role := middleware.GetRequestRole(c)
	perm := gin.H{
		"canManageCollections": role == middleware.RoleAdmin,
		"canDeleteCollections": role == middleware.RoleAdmin,
		"canManageWebhooks":    role == middleware.RoleAdmin,
		"canWriteContent":      role == middleware.RoleAdmin || role == middleware.RoleEditor,
		"isReadOnly":           role == middleware.RoleViewer,
	}
	ok(c, gin.H{"role": role, "name": middleware.UserName(c, role), "permissions": perm}, nil)
}

// Health mirrors GET /api/health.
func (d *Deps) Health(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":    "ok",
		"engine":    "Modern Headless CMS",
		"version":   cmsVersion,
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
		"capabilities": gin.H{
			"seoAudit":          true,
			"dynamicSchema":     true,
			"sitemapGeneration": true,
			"aiOptimization":    os.Getenv("GEMINI_API_KEY") != "",
		},
	})
}

// ListCollections mirrors GET /api/collections.
func (d *Deps) ListCollections(c *gin.Context) {
	d.Store.RLock()
	defer d.Store.RUnlock()
	ok(c, d.Store.Collections, gin.H{"meta": gin.H{"total": len(d.Store.Collections)}})
}

// CreateCollection mirrors POST /api/collections.
func (d *Deps) CreateCollection(c *gin.Context) {
	var body struct {
		Name        string             `json:"name"`
		Slug        string             `json:"slug"`
		Description string             `json:"description"`
		Icon        string             `json:"icon"`
		Fields      []store.FieldDefinition `json:"fields"`
		SeedItems   []store.ContentItem     `json:"seedItems"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.Name == "" || body.Slug == "" {
		fail(c, http.StatusBadRequest, "Name and slug are required")
		return
	}

	cleanSlug := slugify(body.Slug)

	d.Store.Lock()
	defer d.Store.Unlock()
	for _, col := range d.Store.Collections {
		if col.Slug == cleanSlug {
			fail(c, http.StatusConflict, "Collection slug already exists")
			return
		}
	}

	now := time.Now().UTC()
	if body.Fields == nil {
		ts := now.UnixMilli()
		body.Fields = []store.FieldDefinition{
			{ID: "f_" + itoa(ts) + "_1", Name: "Title", Key: "title", Type: store.FieldText, Required: true, IsTitleField: true},
			{ID: "f_" + itoa(ts) + "_2", Name: "Slug", Key: "slug", Type: store.FieldSlug, Required: true},
		}
	}
	if body.Icon == "" {
		body.Icon = "Database"
	}
	col := store.CollectionSchema{
		ID:          "col_" + itoa(now.UnixMilli()),
		Name:        body.Name,
		Slug:        cleanSlug,
		Description: body.Description,
		Icon:        body.Icon,
		Fields:      body.Fields,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	d.Store.Collections = append(d.Store.Collections, col)
	seeded := 0
	if len(body.SeedItems) > 0 {
		d.Store.ContentItems = append(body.SeedItems, d.Store.ContentItems...)
		seeded = len(body.SeedItems)
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": col, "seededCount": seeded})
}

// UpdateCollection mirrors PUT /api/collections/:id.
func (d *Deps) UpdateCollection(c *gin.Context) {
	id := c.Param("id")
	var body map[string]interface{}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.Collections {
		if d.Store.Collections[i].ID == id || d.Store.Collections[i].Slug == id {
			updated, err := mergeCollection(d.Store.Collections[i], body)
			if err != nil {
				fail(c, http.StatusBadRequest, err.Error())
				return
			}
			updated.UpdatedAt = time.Now().UTC()
			d.Store.Collections[i] = updated
			ok(c, updated, nil)
			return
		}
	}
	fail(c, http.StatusNotFound, "Collection not found")
}

// DeleteCollection mirrors DELETE /api/collections/:id.
func (d *Deps) DeleteCollection(c *gin.Context) {
	id := c.Param("id")

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.Collections {
		if d.Store.Collections[i].ID == id || d.Store.Collections[i].Slug == id {
			target := d.Store.Collections[i]
			d.Store.Collections = append(d.Store.Collections[:i], d.Store.Collections[i+1:]...)
			kept := d.Store.ContentItems[:0]
			for _, item := range d.Store.ContentItems {
				if item.CollectionSlug != target.Slug {
					kept = append(kept, item)
				}
			}
			d.Store.ContentItems = kept
			ok(c, nil, gin.H{"message": "Collection " + target.Name + " deleted"})
			return
		}
	}
	fail(c, http.StatusNotFound, "Collection not found")
}

func mergeCollection(cur store.CollectionSchema, body map[string]interface{}) (store.CollectionSchema, error) {
	patchRaw, err := json.Marshal(body)
	if err != nil {
		return cur, err
	}
	merged, err := mergeJSON(jsonMarshalMust(cur), patchRaw)
	if err != nil {
		return cur, err
	}
	var out store.CollectionSchema
	if err := json.Unmarshal(merged, &out); err != nil {
		return cur, err
	}
	// Preserve immutable fields.
	out.ID = cur.ID
	out.CreatedAt = cur.CreatedAt
	return out, nil
}

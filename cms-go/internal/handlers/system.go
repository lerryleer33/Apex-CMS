// Package handlers implements the CMS REST API on top of Gin.
package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/introspect"
	"moderncms/internal/mail"
	"moderncms/internal/oauth"
	"moderncms/internal/ratelimit"
	"moderncms/internal/storage"
	"moderncms/internal/store"
	"moderncms/internal/webhook"
)

const cmsVersion = "1.2.0"

// Version is the release this binary reports — in /api/health and to MCP
// clients during initialization.
func Version() string { return cmsVersion }

// Deps bundles shared dependencies for all handlers.
type Deps struct {
	Queries    *store.Queries      // PostgreSQL data access
	Limiter    *ratelimit.Limiter  // PostgreSQL-backed rate limiter
	Dispatcher *webhook.Dispatcher // webhook delivery
	Storage    storage.Store       // media backend: local disk or S3-compatible
	Mail       mail.Sender         // transactional email; nil falls back to the server log
	Introspect *introspect.Scanner // frontend schema scanner (Admin-only)
	OAuth      *oauth.Service      // Google / GitHub sign-in; nil reads provider env on demand
	ScanGate   sync.Mutex          // one outbound scan at a time
}

// mailKind names the configured email transport, or "none" when links are
// written to the server log instead.
func (d *Deps) mailKind() string {
	if d.Mail == nil {
		return mail.ProviderNone
	}
	return d.Mail.Kind()
}

// storageKind reports the active media backend, defaulting to local disk for
// callers that build Deps without a store (tests, legacy paths).
func (d *Deps) storageKind() string {
	if d.Storage == nil {
		return storage.DriverLocal
	}
	return d.Storage.Kind()
}

func nowPtr() *time.Time {
	t := time.Now().UTC()
	return &t
}

func ok(c *gin.Context, data interface{}, meta gin.H) {
	c.JSON(http.StatusOK, okBody(data, meta))
}

// okBody is the success envelope without the write, for handlers that have to
// hand their payload back to a helper (see writeSlowJSON) instead of writing it
// themselves at the moment they know it.
func okBody(data interface{}, meta gin.H) gin.H {
	body := gin.H{"success": true, "data": data}
	for k, v := range meta {
		body[k] = v
	}
	return body
}

func fail(c *gin.Context, status int, msg string) {
	c.JSON(status, gin.H{"success": false, "error": msg})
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
			// Reflects what is actually in effect: a provider chosen in the
			// studio, or a deploy-time default. The frontend hides its AI
			// affordances from this, so it must not report a provider that
			// cannot answer.
			"aiOptimization": d.aiConfig(c.Request.Context()).Ready(),
			"schemaImport":   d.Introspect != nil,
			// Whether the demo personas exist on this deployment. The UI hides
			// persona switching and pre-filled demo credentials when false.
			"demoUsers": store.DemoSeedingEnabled(),
			// Whether sessions are signed with a secret this repository
			// publishes. "development" means anyone who has read the source can
			// mint an Admin token, so an operator can see it from outside the
			// container instead of discovering it in a log.
			"jwtSecret": map[bool]string{true: "development", false: "configured"}[auth.UsingDevelopmentSecret()],
			"storage":   d.storageKind(),
			// Where password-reset links are delivered: "resend" or "none" (the
			// server log). The studio words its recovery steps from this.
			"mail": d.mailKind(),
			// Which social sign-in providers are configured on this
			// deployment. The auth screens render only these buttons.
			"oauth": d.oauthService().Enabled(),
		},
	})
}

// ListCollections mirrors GET /api/collections.
func (d *Deps) ListCollections(c *gin.Context) {
	cols, err := d.Queries.ListCollections(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if cols == nil {
		cols = []store.CollectionSchema{}
	}
	ok(c, cols, gin.H{"meta": gin.H{"total": len(cols)}})
}

// CreateCollection mirrors POST /api/collections.
func (d *Deps) CreateCollection(c *gin.Context) {
	var body struct {
		Name            string                  `json:"name"`
		Slug            string                  `json:"slug"`
		Description     string                  `json:"description"`
		Icon            string                  `json:"icon"`
		Fields          []store.FieldDefinition `json:"fields"`
		SeedItems       []store.ContentItem     `json:"seedItems"`
		RequireApproval bool                    `json:"requireApproval"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.Name == "" || body.Slug == "" {
		fail(c, http.StatusBadRequest, "Name and slug are required")
		return
	}

	cleanSlug := slugify(body.Slug)
	ctx := c.Request.Context()

	if _, err := d.Queries.GetCollectionBySlugOrID(ctx, cleanSlug); err == nil {
		fail(c, http.StatusConflict, "Collection slug already exists")
		return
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
		ID:              "col_" + itoa(now.UnixMilli()),
		Name:            body.Name,
		Slug:            cleanSlug,
		Description:     body.Description,
		Icon:            body.Icon,
		Fields:          body.Fields,
		RequireApproval: body.RequireApproval,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if err := d.Queries.InsertCollection(ctx, col); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	seeded := 0
	for _, it := range body.SeedItems {
		if it.ID == "" {
			it.ID = fmt.Sprintf("item_%d_%s", now.UnixMilli(), randomHex5())
		}
		if it.CreatedAt.IsZero() {
			it.CreatedAt = now
		}
		it.UpdatedAt = now
		it.CollectionSlug = cleanSlug
		if err := d.Queries.InsertContent(ctx, it); err == nil {
			seeded++
		}
	}
	d.audit(c, "collection.create", col.Slug, "", "")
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
	ctx := c.Request.Context()

	cur, err := d.Queries.GetCollectionBySlugOrID(ctx, id)
	if err != nil {
		fail(c, http.StatusNotFound, "Collection not found")
		return
	}
	patchRaw, _ := json.Marshal(body)
	merged, err := mergeJSON(jsonMarshalMust(*cur), patchRaw)
	if err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	var updated store.CollectionSchema
	if err := json.Unmarshal(merged, &updated); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	updated.ID = cur.ID
	updated.CreatedAt = cur.CreatedAt
	updated.UpdatedAt = time.Now().UTC()
	updated.Slug = slugify(updated.Slug)
	if updated.Slug == "" {
		fail(c, http.StatusBadRequest, "Slug is required")
		return
	}
	if updated.Slug != cur.Slug {
		if other, err := d.Queries.GetCollectionBySlugOrID(ctx, updated.Slug); err == nil && other.ID != cur.ID {
			fail(c, http.StatusConflict, "Collection slug already exists")
			return
		}
	}
	if err := d.Queries.UpsertCollection(ctx, updated, cur.Slug); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	d.audit(c, "collection.update", updated.Slug, "", "")
	ok(c, updated, nil)
}

// DeleteCollection mirrors DELETE /api/collections/:id.
// Content cascades via the FK ON DELETE CASCADE.
func (d *Deps) DeleteCollection(c *gin.Context) {
	id := c.Param("id")
	ctx := c.Request.Context()

	target, err := d.Queries.GetCollectionBySlugOrID(ctx, id)
	if err != nil {
		fail(c, http.StatusNotFound, "Collection not found")
		return
	}
	if err := d.Queries.DeleteCollection(ctx, target.ID); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	d.audit(c, "collection.delete", target.Slug, "", "")
	ok(c, nil, gin.H{"message": "Collection " + target.Name + " deleted"})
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

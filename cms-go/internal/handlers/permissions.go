package handlers

import (
	"encoding/json"
	"net/http"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// permissionFor returns the granular rule for the caller's role in a
// collection, or nil for Admin/anonymous/no rule (defaults apply).
func (d *Deps) permissionFor(c *gin.Context, collection string) *store.RolePermission {
	// Anonymous callers resolve to Viewer by default; granular rules
	// govern signed-in users and API keys, never the public site.
	if _, signedIn := c.Get("user"); !signedIn && !middleware.AuthenticatedByKey(c) {
		return nil
	}
	role := string(middleware.GetRequestRole(c))
	if role != "Editor" && role != "Viewer" {
		return nil
	}
	perm, _ := d.Queries.RolePermissionFor(c.Request.Context(), role, collection)
	return perm
}

// denyUnless checks an action against the granular rule. It writes the
// 403 itself and reports whether the handler must stop.
func (d *Deps) denyUnless(c *gin.Context, collection, action string) bool {
	perm := d.permissionFor(c, collection)
	if perm == nil {
		return false
	}
	allowed := map[string]bool{
		"read": perm.CanRead, "create": perm.CanCreate,
		"update": perm.CanUpdate, "delete": perm.CanDelete,
	}[action]
	if allowed {
		return false
	}
	fail(c, http.StatusForbidden, "Your role may not "+action+" content in "+collection+".")
	return true
}

// filterFields strips data keys outside the rule's field list.
func (d *Deps) filterFields(c *gin.Context, collection string, items []store.ContentItem) {
	perm := d.permissionFor(c, collection)
	if perm == nil || perm.Fields == nil {
		return
	}
	allowed := map[string]bool{}
	for _, f := range perm.Fields {
		allowed[f] = true
	}
	for i := range items {
		for key := range items[i].Data {
			if !allowed[key] {
				delete(items[i].Data, key)
			}
		}
	}
}

// checkWriteFields rejects writes touching fields outside the rule.
func (d *Deps) checkWriteFields(c *gin.Context, collection string, data map[string]json.RawMessage) bool {
	perm := d.permissionFor(c, collection)
	if perm == nil || perm.Fields == nil {
		return false
	}
	allowed := map[string]bool{}
	for _, f := range perm.Fields {
		allowed[f] = true
	}
	for key := range data {
		if !allowed[key] {
			fail(c, http.StatusForbidden, "Your role may not write the "+key+" field in "+collection+".")
			return true
		}
	}
	return false
}

// ListPermissions mirrors GET /api/permissions (Admin only).
func (d *Deps) ListPermissions(c *gin.Context) {
	perms, err := d.Queries.ListRolePermissions(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, perms, nil)
}

// SavePermission mirrors PUT /api/permissions (Admin only). Sending
// {"reset": true} removes the rule and restores role defaults.
func (d *Deps) SavePermission(c *gin.Context) {
	var body struct {
		store.RolePermission
		Reset bool `json:"reset"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if body.Role != "Editor" && body.Role != "Viewer" {
		fail(c, http.StatusBadRequest, "role must be Editor or Viewer (Admin always has full access)")
		return
	}
	body.CollectionSlug = slugify(body.CollectionSlug)
	if body.CollectionSlug == "" {
		fail(c, http.StatusBadRequest, "collectionSlug is required")
		return
	}
	if body.Reset {
		if err := d.Queries.DeleteRolePermission(c.Request.Context(), body.Role, body.CollectionSlug); err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		ok(c, gin.H{"reset": true}, nil)
		return
	}
	if err := d.Queries.UpsertRolePermission(c.Request.Context(), body.RolePermission); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, body.RolePermission, nil)
}

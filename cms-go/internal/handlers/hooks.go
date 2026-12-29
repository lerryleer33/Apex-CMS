package handlers

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/introspect"
	"moderncms/internal/pluginhooks"
	"moderncms/internal/store"
)

// Plugin hooks run synchronously inside the save request, so they are
// capped hard: 3s per hook, public URLs only (same SSRF guard as
// webhooks), response body capped. A hook that times out or errors
// blocks the save only when it is marked fail-closed; otherwise the
// save proceeds and the failure is logged.

func (d *Deps) ListHooks(c *gin.Context) {
	hooks, err := d.Queries.ListHooks(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	for i := range hooks {
		hooks[i].Secret = "" // never echo secrets back to the studio
	}
	ok(c, hooks, nil)
}

func (d *Deps) CreateHook(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
	var body struct {
		Name       string `json:"name"`
		Event      string `json:"event"`
		Collection string `json:"collection"`
		URL        string `json:"url"`
		Secret     string `json:"secret"`
		FailClosed bool   `json:"failClosed"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if body.Event != store.HookBeforeCreate && body.Event != store.HookBeforeUpdate {
		fail(c, http.StatusBadRequest, "event must be content.before_create or content.before_update")
		return
	}
	resolved, err := introspect.NewFetcher(introspect.DefaultConfig()).Resolve(c.Request.Context(), strings.TrimSpace(body.URL))
	if err != nil {
		fail(c, http.StatusBadRequest, "url must be a public https URL: "+err.Error())
		return
	}
	body.URL = resolved.String()
	name := strings.TrimSpace(body.Name)
	if name == "" {
		name = body.Event
	}
	sealed, err := pluginhooks.SealSecret(strings.TrimSpace(body.Secret))
	if err != nil {
		fail(c, http.StatusInternalServerError, "could not seal hook secret: "+err.Error())
		return
	}
	hook := store.PluginHook{
		ID:         "hook_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5(),
		Name:       name,
		Event:      body.Event,
		Collection: slugify(body.Collection),
		URL:        strings.TrimSpace(body.URL),
		Secret:     sealed,
		Enabled:    true,
		FailClosed: body.FailClosed,
		CreatedAt:  time.Now().UTC(),
	}
	if err := d.Queries.InsertHook(c.Request.Context(), hook); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	hook.Secret = ""
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": hook})
}

func (d *Deps) UpdateHook(c *gin.Context) {
	var body struct {
		Enabled *bool `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || body.Enabled == nil {
		fail(c, http.StatusBadRequest, "enabled is required")
		return
	}
	updated, err := d.Queries.UpdateHookEnabled(c.Request.Context(), c.Param("id"), *body.Enabled)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !updated {
		fail(c, http.StatusNotFound, "hook not found")
		return
	}
	ok(c, gin.H{"id": c.Param("id"), "enabled": *body.Enabled}, nil)
}

func (d *Deps) DeleteHook(c *gin.Context) {
	deleted, err := d.Queries.DeleteHook(c.Request.Context(), c.Param("id"))
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !deleted {
		fail(c, http.StatusNotFound, "hook not found")
		return
	}
	ok(c, gin.H{"id": c.Param("id"), "deleted": true}, nil)
}

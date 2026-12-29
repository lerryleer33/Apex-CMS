package handlers

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/introspect"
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
	hook := store.PluginHook{
		ID:         "hook_" + itoa(time.Now().UnixMilli()) + "_" + randomHex5(),
		Name:       name,
		Event:      body.Event,
		Collection: slugify(body.Collection),
		URL:        strings.TrimSpace(body.URL),
		Secret:     strings.TrimSpace(body.Secret),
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

// runHooks sends the pending data through every enabled hook for the
// event, in creation order. Each hook sees the previous hook's output.
// It returns the (possibly transformed) data, or an error describing the
// rejection the caller should surface as 422.
func (d *Deps) runHooks(ctx context.Context, event, collection, slug, status string, data map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	hooks, err := d.Queries.HooksFor(ctx, event, collection)
	if err != nil {
		log.Printf("[hooks] lookup failed for %s/%s: %v", event, collection, err)
		return data, nil // a broken hook table must not brick saving
	}
	if len(hooks) > 10 {
		hooks = hooks[:10]
	}
	for _, hook := range hooks {
		next, err := callHook(ctx, hook, event, collection, slug, status, data)
		if err != nil {
			if hook.FailClosed {
				return nil, fmt.Errorf("hook %q rejected the save: %w", hook.Name, err)
			}
			log.Printf("[hooks] %q (%s) failed open: %v", hook.Name, event, err)
			continue
		}
		data = next
	}
	return data, nil
}

func callHook(ctx context.Context, hook store.PluginHook, event, collection, slug, status string, data map[string]json.RawMessage) (map[string]json.RawMessage, error) {
	payload, err := json.Marshal(map[string]any{
		"event":      event,
		"collection": collection,
		"item":       map[string]any{"slug": slug, "status": status, "data": data},
	})
	if err != nil {
		return nil, err
	}
	reqCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, hook.URL, bytes.NewReader(payload))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-CMS-Hook", event)
	req.Header.Set("X-CMS-Hook-Depth", "1")
	if hook.Secret != "" {
		mac := hmac.New(sha256.New, []byte(hook.Secret))
		mac.Write(payload)
		req.Header.Set("X-CMS-Signature", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	}
	resp, err := introspect.PublicHTTPClient(3 * time.Second).Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 256<<10))
	var answer struct {
		Data   map[string]json.RawMessage `json:"data"`
		Reject string                     `json:"reject"`
	}
	_ = json.Unmarshal(raw, &answer)
	if answer.Reject != "" {
		return nil, fmt.Errorf("%s", answer.Reject)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("hook answered HTTP %d", resp.StatusCode)
	}
	if answer.Data == nil {
		return data, nil // 2xx without data = approve unchanged
	}
	merged := make(map[string]json.RawMessage, len(data))
	for k, v := range data {
		merged[k] = v
	}
	for k, v := range answer.Data {
		merged[k] = v
	}
	return merged, nil
}

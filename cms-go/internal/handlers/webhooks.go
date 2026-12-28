package handlers

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/introspect"
	"moderncms/internal/middleware"
	"moderncms/internal/store"
	"moderncms/internal/webhook"
)

// validateWebhookURL refuses targets the dispatcher must never POST to:
// anything that is not a public http(s) URL, plus every relative path
// except the built-in mock receiver. Without this, a webhook was an SSRF
// primitive whose internal response body landed in the delivery log.
func validateWebhookURL(c *gin.Context, raw string) string {
	url := strings.TrimSpace(raw)
	if url == webhook.MockReceiverPath {
		return ""
	}
	if !strings.HasPrefix(url, "http://") && !strings.HasPrefix(url, "https://") {
		return "Target URL must be a public http(s) URL or " + webhook.MockReceiverPath
	}
	if err := introspect.ValidatePublicURL(c.Request.Context(), url); err != nil {
		return "Target URL is not reachable as a public address: " + err.Error()
	}
	return ""
}

// ListWebhooks mirrors GET /api/webhooks. Admin-only: subscriptions carry
// their signing secret, which must not be readable by Viewer/Editor keys.
func (d *Deps) ListWebhooks(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	webhooks, err := d.Queries.ListWebhooks(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if webhooks == nil {
		webhooks = []store.WebhookSubscription{}
	}
	ok(c, webhooks, gin.H{"meta": gin.H{"total": len(webhooks)}})
}

// CreateWebhook mirrors POST /api/webhooks.
func (d *Deps) CreateWebhook(c *gin.Context) {
	var body struct {
		Name        string               `json:"name"`
		URL         string               `json:"url"`
		Events      []store.WebhookEvent `json:"events"`
		Collections []string             `json:"collections"`
		Secret      string               `json:"secret"`
		Enabled     *bool                `json:"enabled"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(body.Name) == "" {
		fail(c, http.StatusBadRequest, "Webhook name is required")
		return
	}
	if strings.TrimSpace(body.URL) == "" {
		fail(c, http.StatusBadRequest, "Target URL is required")
		return
	}
	if msg := validateWebhookURL(c, body.URL); msg != "" {
		fail(c, http.StatusBadRequest, msg)
		return
	}

	if len(body.Events) == 0 {
		body.Events = []store.WebhookEvent{store.EventCreate, store.EventUpdate, store.EventDelete}
	}
	if len(body.Collections) == 0 {
		body.Collections = []string{"*"}
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}

	now := time.Now().UTC()
	wh := store.WebhookSubscription{
		ID:                 "wh_" + itoa(now.UnixMilli()) + "_" + randomHex5(),
		Name:               strings.TrimSpace(body.Name),
		URL:                strings.TrimSpace(body.URL),
		Events:             body.Events,
		Collections:        body.Collections,
		Secret:             strings.TrimSpace(body.Secret),
		Enabled:            enabled,
		CreatedAt:          now,
		UpdatedAt:          now,
		LastDeliveryStatus: "idle",
	}

	if err := d.Queries.InsertWebhook(c.Request.Context(), wh); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}

	c.JSON(http.StatusCreated, gin.H{"success": true, "data": wh})
}

// UpdateWebhook mirrors PUT /api/webhooks/:id.
func (d *Deps) UpdateWebhook(c *gin.Context) {
	id := c.Param("id")
	var body map[string]interface{}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	// The patch path used to skip create's validation entirely, so an
	// update could blank the name/URL or point the webhook at an internal
	// address that create would have refused.
	if v, ok := body["name"]; ok {
		if s, ok := v.(string); !ok || strings.TrimSpace(s) == "" {
			fail(c, http.StatusBadRequest, "Webhook name is required")
			return
		}
	}
	if v, ok := body["url"]; ok {
		s, ok := v.(string)
		if !ok || strings.TrimSpace(s) == "" {
			fail(c, http.StatusBadRequest, "Target URL is required")
			return
		}
		if msg := validateWebhookURL(c, s); msg != "" {
			fail(c, http.StatusBadRequest, msg)
			return
		}
	}

	updated, err := d.Queries.UpdateWebhook(c.Request.Context(), id, body)
	if err != nil {
		fail(c, http.StatusNotFound, "Webhook not found")
		return
	}
	ok(c, updated, nil)
}

// DeleteWebhook mirrors DELETE /api/webhooks/:id.
func (d *Deps) DeleteWebhook(c *gin.Context) {
	id := c.Param("id")
	found, err := d.Queries.DeleteWebhook(c.Request.Context(), id)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !found {
		fail(c, http.StatusNotFound, "Webhook not found")
		return
	}
	ok(c, nil, gin.H{"message": "Webhook deleted successfully"})
}

// TestWebhook mirrors POST /api/webhooks/:id/test (synchronous delivery).
func (d *Deps) TestWebhook(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	id := c.Param("id")

	wh, err := d.Queries.GetWebhook(c.Request.Context(), id)
	if err != nil {
		fail(c, http.StatusNotFound, "Webhook not found")
		return
	}

	var testItem store.ContentItem
	items, _ := d.Queries.ListAllContent(c.Request.Context())
	for _, item := range items {
		if strIn(wh.Collections, "*") || strIn(wh.Collections, item.CollectionSlug) {
			testItem = item
			break
		}
	}
	if testItem.ID == "" {
		testItem = store.ContentItem{
			ID: "item_sample_test", CollectionSlug: "articles", Slug: "sample-test-article",
			Status: store.StatusPublished,
			Data: map[string]json.RawMessage{
				"title":   json.RawMessage(`"Test Webhook Verification Payload"`),
				"excerpt": json.RawMessage(`"Verifying network reception."`),
			},
			SEO: store.SeoMetadata{MetaTitle: "Test Article"},
		}
	}
	whCopy := *wh

	collection := testItem.CollectionSlug
	if collection == "" {
		collection = "articles"
	}
	log := d.Dispatcher.Deliver(c.Request.Context(), &whCopy, store.EventPing, collection,
		gin.H{"message": "Test notification triggered manually from Modern Headless CMS", "item": testItem},
		"del_test_")

	// Persist last-delivery status into PostgreSQL.
	_ = d.Queries.UpdateWebhookDeliveryStatus(c.Request.Context(), id, whCopy.LastDeliveryStatus, whCopy.LastDeliveryStatusCode, whCopy.LastDeliveryAt)

	if log.Status == "failed" && log.StatusCode == 0 {
		c.JSON(http.StatusBadGateway, gin.H{"success": false, "error": log.Error, "delivery": log})
		return
	}
	ok(c, nil, gin.H{"delivery": log})
}

// ListDeliveries mirrors GET /api/webhooks/deliveries. Admin-only: logs
// carry full content payloads, signatures and response bodies.
func (d *Deps) ListDeliveries(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	logs, err := d.Queries.ListDeliveries(c.Request.Context(), 100)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if logs == nil {
		logs = []store.WebhookDeliveryLog{}
	}
	ok(c, logs, gin.H{"meta": gin.H{"total": len(logs)}})
}

// ClearDeliveries mirrors DELETE /api/webhooks/deliveries.
func (d *Deps) ClearDeliveries(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	if err := d.Queries.ClearDeliveries(c.Request.Context()); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, nil, gin.H{"message": "Webhook delivery logs cleared"})
}

// MockReceiver mirrors POST /api/webhooks/mock-receiver.
func (d *Deps) MockReceiver(c *gin.Context) {
	var body map[string]interface{}
	_ = c.ShouldBindJSON(&body)
	event := c.GetHeader("X-CMS-Event")
	delivery := c.GetHeader("X-CMS-Delivery")
	collection, _ := body["collection"].(string)

	c.JSON(http.StatusOK, gin.H{
		"ok":                true,
		"status":            "received",
		"receivedEvent":     event,
		"deliveryId":        delivery,
		"signatureVerified": c.GetHeader("X-CMS-Signature-256") != "",
		"signatureHeader":   c.GetHeader("X-CMS-Signature-256"),
		"timestamp":         time.Now().UTC().Format(time.RFC3339Nano),
		"summary":           "Successfully consumed " + event + " notification for collection \"" + collection + "\"",
	})
}

func requireAdmin(c *gin.Context) bool {
	if middleware.GetRequestRole(c) != middleware.RoleAdmin {
		fail(c, http.StatusForbidden, "Forbidden: Action requires Admin privileges.")
		return true
	}
	return false
}

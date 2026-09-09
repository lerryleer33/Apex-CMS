package handlers

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// ListWebhooks mirrors GET /api/webhooks.
func (d *Deps) ListWebhooks(c *gin.Context) {
	d.Store.RLock()
	defer d.Store.RUnlock()
	ok(c, d.Store.Webhooks, gin.H{"meta": gin.H{"total": len(d.Store.Webhooks)}})
}

// CreateWebhook mirrors POST /api/webhooks.
func (d *Deps) CreateWebhook(c *gin.Context) {
	var body struct {
		Name        string          `json:"name"`
		URL         string          `json:"url"`
		Events      []store.WebhookEvent `json:"events"`
		Collections []string        `json:"collections"`
		Secret      string          `json:"secret"`
		Enabled     *bool           `json:"enabled"`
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
		ID:          "wh_" + itoa(now.UnixMilli()) + "_" + randomHex5(),
		Name:        strings.TrimSpace(body.Name),
		URL:         strings.TrimSpace(body.URL),
		Events:      body.Events,
		Collections: body.Collections,
		Secret:      strings.TrimSpace(body.Secret),
		Enabled:     enabled,
		CreatedAt:   now,
		UpdatedAt:   now,
		LastDeliveryStatus: "idle",
	}

	d.Store.Lock()
	d.Store.Webhooks = append([]store.WebhookSubscription{wh}, d.Store.Webhooks...)
	d.Store.Unlock()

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

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.Webhooks {
		wh := &d.Store.Webhooks[i]
		if wh.ID != id {
			continue
		}
		// Events/collections default to current values when omitted,
		// matching the Express merge behavior.
		if _, has := body["events"]; !has {
			body["events"] = wh.Events
		}
		if _, has := body["collections"]; !has {
			body["collections"] = wh.Collections
		}
		patchRaw, _ := json.Marshal(body)
		merged, err := mergeJSON(jsonMarshalMust(*wh), patchRaw)
		if err != nil {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		var updated store.WebhookSubscription
		if err := json.Unmarshal(merged, &updated); err != nil {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		updated.ID = wh.ID
		updated.CreatedAt = wh.CreatedAt
		updated.UpdatedAt = time.Now().UTC()
		d.Store.Webhooks[i] = updated
		ok(c, updated, nil)
		return
	}
	fail(c, http.StatusNotFound, "Webhook not found")
}

// DeleteWebhook mirrors DELETE /api/webhooks/:id.
func (d *Deps) DeleteWebhook(c *gin.Context) {
	id := c.Param("id")
	d.Store.Lock()
	found := false
	kept := d.Store.Webhooks[:0]
	for _, wh := range d.Store.Webhooks {
		if wh.ID == id {
			found = true
			continue
		}
		kept = append(kept, wh)
	}
	d.Store.Webhooks = kept
	d.Store.Unlock()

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

	d.Store.RLock()
	var wh *store.WebhookSubscription
	for i := range d.Store.Webhooks {
		if d.Store.Webhooks[i].ID == id {
			wh = &d.Store.Webhooks[i]
			break
		}
	}
	var testItem store.ContentItem
	fallback := store.ContentItem{
		ID: "item_sample_test", CollectionSlug: "articles", Slug: "sample-test-article",
		Status: store.StatusPublished,
		Data: map[string]json.RawMessage{
			"title":   json.RawMessage(`"Test Webhook Verification Payload"`),
			"excerpt": json.RawMessage(`"Verifying network reception."`),
		},
		SEO: store.SeoMetadata{MetaTitle: "Test Article"},
	}
	if wh != nil {
		for _, item := range d.Store.ContentItems {
			if containsStr(wh.Collections, "*") || containsStr(wh.Collections, item.CollectionSlug) {
				testItem = item
				break
			}
		}
		if testItem.ID == "" {
			if len(d.Store.ContentItems) > 0 {
				testItem = d.Store.ContentItems[0]
			} else {
				testItem = fallback
			}
		}
	}
	whCopy := *wh
	d.Store.RUnlock()

	if wh == nil {
		fail(c, http.StatusNotFound, "Webhook not found")
		return
	}

	collection := testItem.CollectionSlug
	if collection == "" {
		collection = "articles"
	}
	log := d.Dispatcher.Deliver(&whCopy, store.EventPing, collection,
		gin.H{"message": "Test notification triggered manually from Modern Headless CMS", "item": testItem},
		"del_test_")

	// Persist last-delivery status back into the store.
	d.Store.Lock()
	for i := range d.Store.Webhooks {
		if d.Store.Webhooks[i].ID == id {
			d.Store.Webhooks[i].LastDeliveryStatus = whCopy.LastDeliveryStatus
			d.Store.Webhooks[i].LastDeliveryStatusCode = whCopy.LastDeliveryStatusCode
			d.Store.Webhooks[i].LastDeliveryAt = whCopy.LastDeliveryAt
		}
	}
	d.Store.Unlock()

	if log.Status == "failed" && log.StatusCode == 0 {
		c.JSON(http.StatusBadGateway, gin.H{"success": false, "error": log.Error, "delivery": log})
		return
	}
	ok(c, nil, gin.H{"delivery": log})
}

// ListDeliveries mirrors GET /api/webhooks/deliveries.
func (d *Deps) ListDeliveries(c *gin.Context) {
	d.Store.RLock()
	defer d.Store.RUnlock()
	ok(c, d.Store.WebhookDeliveries, gin.H{"meta": gin.H{"total": len(d.Store.WebhookDeliveries)}})
}

// ClearDeliveries mirrors DELETE /api/webhooks/deliveries.
func (d *Deps) ClearDeliveries(c *gin.Context) {
	if blocked := requireAdmin(c); blocked {
		return
	}
	d.Store.Lock()
	d.Store.WebhookDeliveries = nil
	d.Store.Unlock()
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

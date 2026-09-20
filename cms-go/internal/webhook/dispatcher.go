// Package webhook implements signed webhook delivery with timeouts,
// delivery logging, and automatic content-event dispatch.
package webhook

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"moderncms/internal/store"
)

const (
	timeout   = 6 * time.Second
	logLimit  = 100
	userAgent = "Modern-Headless-CMS-Webhooks/1.0"
	baseURL   = "http://127.0.0.1:3000"
)

// Dispatcher delivers webhooks for a shared store.
type Dispatcher struct {
	Store   *store.Store
	Queries *store.Queries
	Client  *http.Client
}

// NewDispatcher builds a Dispatcher with a timeout-guarded HTTP client.
func NewDispatcher(s *store.Store, q *store.Queries) *Dispatcher {
	return &Dispatcher{
		Store:   s,
		Queries: q,
		Client:  &http.Client{Timeout: timeout},
	}
}

// Deliver posts the payload to one webhook, signs it, records the log,
// and updates the subscription's last-delivery status.
func (d *Dispatcher) Deliver(wh *store.WebhookSubscription, event store.WebhookEvent, collection string, data interface{}, logPrefix string) store.WebhookDeliveryLog {
	deliveryID := fmt.Sprintf("%s%d_%s", logPrefix, time.Now().UnixMilli(), randomSuffix())
	targetURL := wh.URL
	if strings.HasPrefix(wh.URL, "/") {
		targetURL = baseURL + wh.URL
	}

	payload := store.WebhookPayload{
		Event:      event,
		Timestamp:  time.Now().UTC(),
		Collection: collection,
		Data:       data,
	}
	body, _ := json.Marshal(payload)

	signature := ""
	if wh.Secret != "" {
		mac := hmac.New(sha256.New, []byte(wh.Secret))
		mac.Write(body)
		signature = "sha256=" + hex.EncodeToString(mac.Sum(nil))
	}

	start := time.Now()
	log := store.WebhookDeliveryLog{
		ID:          deliveryID,
		WebhookID:   wh.ID,
		WebhookName: wh.Name,
		Event:       event,
		URL:         wh.URL,
		Collection:  collection,
		Status:      "failed",
		Payload:     payload,
		Signature:   signature,
		Timestamp:   time.Now().UTC(),
	}

	req, err := http.NewRequest(http.MethodPost, targetURL, bytes.NewReader(body))
	if err == nil {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", userAgent)
		req.Header.Set("X-CMS-Event", string(event))
		req.Header.Set("X-CMS-Delivery", deliveryID)
		if signature != "" {
			req.Header.Set("X-CMS-Signature-256", signature)
		}
		resp, err := d.Client.Do(req)
		if err == nil {
			defer resp.Body.Close()
			buf := new(bytes.Buffer)
			_, _ = buf.ReadFrom(resp.Body)
			log.StatusCode = resp.StatusCode
			log.ResponseBody = truncate(buf.String(), 1000)
			log.Status = statusOf(resp.StatusCode)
			wh.LastDeliveryStatus = log.Status
			wh.LastDeliveryStatusCode = resp.StatusCode
			wh.LastDeliveryAt = time.Now().UTC().Format(time.RFC3339)
		} else {
			log.Error = err.Error()
			wh.LastDeliveryStatus = "failed"
			wh.LastDeliveryStatusCode = 0
			wh.LastDeliveryAt = time.Now().UTC().Format(time.RFC3339)
		}
	} else {
		log.Error = err.Error()
	}
	log.DurationMs = time.Since(start).Milliseconds()

	// Persist the subscription's last-delivery status for every dispatch
	// (previously only test pings updated it).
	if log.Status != "" {
		ctx2, cancel2 := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel2()
		_ = d.Queries.UpdateWebhookDeliveryStatus(ctx2, wh.ID, log.Status, log.StatusCode, wh.LastDeliveryAt)
	}

	d.record(log)
	return log
}

// Dispatch asynchronously delivers to every enabled webhook matching
// the event and collection. Fire-and-forget, never blocks the caller.
func (d *Dispatcher) Dispatch(event store.WebhookEvent, collectionSlug string, item interface{}) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	_ = cancel

	webhooks, err := d.Queries.ListWebhooks(ctx)
	if err != nil {
		return
	}
	for i := range webhooks {
		wh := &webhooks[i]
		if !wh.Enabled || !matches(wh, event, collectionSlug) {
			continue
		}
		go d.Deliver(wh, event, collectionSlug, item, "del_")
	}
}

func matches(wh *store.WebhookSubscription, event store.WebhookEvent, collection string) bool {
	eventOK := false
	for _, e := range wh.Events {
		if e == event || e == "*" {
			eventOK = true
			break
		}
	}
	colOK := false
	for _, c := range wh.Collections {
		if c == "*" || c == collection {
			colOK = true
			break
		}
	}
	return eventOK && colOK
}

func (d *Dispatcher) record(log store.WebhookDeliveryLog) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = d.Queries.InsertDelivery(ctx, log)
	// Enforce a rolling window of recent deliveries.
	_, _ = d.Queries.Pool.Exec(ctx, `
		DELETE FROM webhook_deliveries WHERE id IN (
			SELECT id FROM webhook_deliveries ORDER BY timestamp DESC OFFSET $1
		)`, logLimit)
}

func statusOf(code int) string {
	if code >= 200 && code < 300 {
		return "success"
	}
	return "failed"
}

func truncate(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

func randomSuffix() string {
	const chars = "abcdefghijklmnopqrstuvwxyz0123456789"
	b := make([]byte, 4)
	now := time.Now().UnixNano()
	for i := range b {
		b[i] = chars[now%int64(len(chars))]
		now /= int64(len(chars))
	}
	return string(b)
}

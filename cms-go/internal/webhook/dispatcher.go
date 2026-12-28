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
	"io"
	"net/http"
	"os"
	"strings"
	"time"

	"moderncms/internal/auth"
	"moderncms/internal/introspect"
	"moderncms/internal/store"
)

const (
	timeout   = 6 * time.Second
	logLimit  = 100
	userAgent = "Modern-Headless-CMS-Webhooks/1.0"

	// MockReceiverPath is the only relative webhook target: the built-in
	// test receiver on this same server. Any other relative path would be
	// a POST to an arbitrary local endpoint, so registration refuses it
	// and delivery never resolves it.
	MockReceiverPath = "/api/webhooks/mock-receiver"
)

// Dispatcher delivers webhooks for the workspace carried in the context.
type Dispatcher struct {
	Queries *store.Queries
	// Client reaches public targets only: its dialer refuses private,
	// loopback, link-local and metadata addresses, and it does not follow
	// redirects into them either.
	Client *http.Client
	// localClient exists solely for MockReceiverPath on this server.
	localClient *http.Client
}

// NewDispatcher builds a Dispatcher with timeout-guarded HTTP clients.
func NewDispatcher(q *store.Queries) *Dispatcher {
	return &Dispatcher{
		Queries:     q,
		Client:      introspect.PublicHTTPClient(timeout),
		localClient: &http.Client{Timeout: timeout},
	}
}

// Deliver posts the payload to one webhook, signs it, records the log,
// and updates the subscription's last-delivery status. The context carries
// the owning workspace; cancellation is detached because dispatch runs
// after the triggering request has finished, but the workspace value must
// survive — without it every delivery was recorded under "default".
func (d *Dispatcher) Deliver(ctx context.Context, wh *store.WebhookSubscription, event store.WebhookEvent, collection string, data interface{}, logPrefix string) store.WebhookDeliveryLog {
	ctx = context.WithoutCancel(ctx)
	deliveryID := fmt.Sprintf("%s%d_%s", logPrefix, time.Now().UnixMilli(), randomSuffix())
	targetURL := wh.URL
	client := d.Client
	if wh.URL == MockReceiverPath {
		port := strings.TrimSpace(os.Getenv("PORT"))
		if port == "" {
			port = "3000"
		}
		targetURL = "http://127.0.0.1:" + port + wh.URL
		client = d.localClient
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

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, targetURL, bytes.NewReader(body))
	if err == nil {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", userAgent)
		req.Header.Set("X-CMS-Event", string(event))
		req.Header.Set("X-CMS-Delivery", deliveryID)
		if signature != "" {
			req.Header.Set("X-CMS-Signature-256", signature)
		}
		resp, err := client.Do(req)
		if err == nil {
			defer resp.Body.Close()
			// Only the first kilobyte is ever stored; do not read a
			// hostile endpoint's unbounded stream into memory first.
			buf, _ := io.ReadAll(io.LimitReader(resp.Body, 1000))
			log.StatusCode = resp.StatusCode
			log.ResponseBody = string(buf)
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
	log.Attempts = 1
	log.NextAttemptAt = nextRetry(log.Status, log.Attempts)

	// Persist the subscription's last-delivery status for every dispatch
	// (previously only test pings updated it).
	if log.Status != "" {
		ctx2, cancel2 := context.WithTimeout(ctx, 5*time.Second)
		defer cancel2()
		_ = d.Queries.UpdateWebhookDeliveryStatus(ctx2, wh.ID, log.Status, log.StatusCode, wh.LastDeliveryAt)
	}

	d.record(ctx, log)
	return log
}

// Dispatch asynchronously delivers to every enabled webhook matching
// the event and collection in the context's workspace. Fire-and-forget,
// never blocks the caller. The workspace is the whole point: dispatch used
// to start from context.Background(), so every tenant's events went to the
// "default" workspace's webhooks and tenant webhooks never fired.
func (d *Dispatcher) Dispatch(ctx context.Context, event store.WebhookEvent, collectionSlug string, item interface{}) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()

	webhooks, err := d.Queries.ListWebhooks(ctx)
	if err != nil {
		return
	}
	for i := range webhooks {
		wh := &webhooks[i]
		if !wh.Enabled || !matches(wh, event, collectionSlug) {
			continue
		}
		go d.Deliver(ctx, wh, event, collectionSlug, item, "del_")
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

func (d *Dispatcher) record(ctx context.Context, log store.WebhookDeliveryLog) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	_ = d.Queries.InsertDelivery(ctx, log)
	// Enforce a rolling window of recent deliveries, per workspace: one
	// tenant's traffic must not prune another tenant's log.
	_, _ = d.Queries.Pool.Exec(ctx, `
		DELETE FROM webhook_deliveries WHERE workspace_id = $1 AND id IN (
			SELECT id FROM webhook_deliveries WHERE workspace_id = $1
			ORDER BY timestamp DESC OFFSET $2
		)`, auth.WorkspaceFromContext(ctx), logLimit)
}

// maxAttempts bounds webhook retries: the first try plus four retries
// at 1m, 5m, 15m, and 1h. A receiver down longer than that is down;
// the delivery log keeps the failure for a human to replay from.
const maxAttempts = 5

var retryBackoff = []time.Duration{time.Minute, 5 * time.Minute, 15 * time.Minute, time.Hour}

func nextRetry(status string, attempts int) *time.Time {
	if status != "failed" || attempts >= maxAttempts {
		return nil
	}
	next := time.Now().UTC().Add(retryBackoff[attempts-1])
	return &next
}

// RetryDue claims failed deliveries whose backoff has elapsed and tries
// them again with the original payload. Called by the scheduler; the
// claim is atomic, so overlapping ticks cannot double-deliver.
func (d *Dispatcher) RetryDue(ctx context.Context) {
	due, err := d.Queries.ClaimDueDeliveries(ctx, 20)
	if err != nil {
		return
	}
	for _, prev := range due {
		wsCtx := auth.WithWorkspace(context.WithoutCancel(ctx), prev.WorkspaceID)
		wh, err := d.Queries.GetWebhookByID(wsCtx, prev.WebhookID)
		if err != nil || !wh.Enabled {
			// Subscription gone or disabled: stop retrying, keep the log.
			prev.NextAttemptAt = nil
			_ = d.Queries.UpdateDeliveryAttempt(wsCtx, prev)
			continue
		}
		log := d.Deliver(wsCtx, wh, prev.Event, prev.Collection, prev.Payload.Data, "retry_")
		// Deliver recorded a fresh row; fold its outcome back into the
		// original delivery and drop the duplicate.
		_, _ = d.Queries.Pool.Exec(wsCtx, `DELETE FROM webhook_deliveries WHERE id=$1`, log.ID)
		prev.Status = log.Status
		prev.StatusCode = log.StatusCode
		prev.DurationMs = log.DurationMs
		prev.ResponseBody = log.ResponseBody
		prev.Error = log.Error
		prev.Signature = log.Signature
		prev.Attempts++
		prev.NextAttemptAt = nextRetry(prev.Status, prev.Attempts)
		_ = d.Queries.UpdateDeliveryAttempt(wsCtx, prev)
	}
}

func statusOf(code int) string {
	if code >= 200 && code < 300 {
		return "success"
	}
	return "failed"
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

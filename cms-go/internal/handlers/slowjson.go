package handlers

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// heartbeatInterval is how long a slow handler may stay silent before it sends
// a byte. It has to be well under the shortest timeout any proxy in front of
// this server enforces — Cloudflare gives an origin 100 seconds and then
// answers the browser with its own HTML error page — while staying long enough
// that a normal request (a few seconds) never sees a heartbeat at all.
//
// AI_HEARTBEAT_SECONDS lowers it for a deployment behind a stricter gateway
// (anything that cuts a request before Cloudflare's 100 seconds would), and the
// test suite lowers it so the behaviour can be measured in seconds.
var heartbeatInterval = heartbeatBudget()

func heartbeatBudget() time.Duration {
	const (
		fallback = 10 * time.Second
		floor    = 2 * time.Second
		ceiling  = 60 * time.Second
	)
	raw := strings.TrimSpace(os.Getenv("AI_HEARTBEAT_SECONDS"))
	if raw == "" {
		return fallback
	}
	secs, err := strconv.Atoi(raw)
	if err != nil || secs <= 0 {
		return fallback
	}
	requested := time.Duration(secs) * time.Second
	if requested < floor {
		return floor
	}
	if requested > ceiling {
		return ceiling
	}
	return requested
}

// writeSlowJSON runs compute and writes its payload, keeping the connection
// alive while it works.
//
// The problem it exists for: a generation request is not streamed by the
// provider, so the origin has nothing to say for 30 seconds and more. Anything
// between the browser and this process that treats silence as death — Cloudflare
// (100s), most reverse proxies, some corporate networks — gives up, and the
// studio receives an HTML error page where it expected JSON. The studio then
// reports "Unexpected token '<'", which describes the symptom and hides the
// cause. A heartbeat makes the wait visible as a live connection instead.
//
// A newline is a valid prefix of any JSON document, so the client's
// `res.json()` parses the final body unchanged, and curl/jq in the test suite
// do too.
//
// Headers are only sent with the first heartbeat: a request answered in a few
// seconds still carries its real status code (200, 400, 403...) and no
// heartbeat. Once a heartbeat has gone out the status is fixed at 200, so only
// handlers whose slow path always ends in 200 — the AI endpoints, which report
// a degraded answer in the body rather than with a status — may use this.
func writeSlowJSON(c *gin.Context, compute func() (int, gin.H)) {
	flusher, canStream := c.Writer.(http.Flusher)
	if !canStream {
		// Nothing to keep alive with (tests, a plain httptest recorder).
		status, payload := compute()
		c.JSON(status, payload)
		return
	}

	var mu sync.Mutex
	streaming := false // true once the headers are on the wire
	done := make(chan struct{})

	go func() {
		ticker := time.NewTicker(heartbeatInterval)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				mu.Lock()
				if !streaming {
					streaming = true
					c.Header("Content-Type", "application/json; charset=utf-8")
					// nginx-family proxies buffer a small response body until it
					// is complete, which would defeat the keep-alive itself —
					// the bytes would never leave the hop closest to us.
					c.Header("X-Accel-Buffering", "no")
					c.Status(http.StatusOK)
				}
				_, _ = c.Writer.Write([]byte("\n"))
				flusher.Flush()
				mu.Unlock()
			}
		}
	}()

	status, payload := compute()
	close(done)

	mu.Lock()
	defer mu.Unlock()
	if !streaming {
		c.JSON(status, payload)
		return
	}
	if status != http.StatusOK {
		// Only reachable if a handler decided to keep its slow path erroring
		// after a heartbeat went out. Say so in the log rather than pretending
		// the status was honoured.
		log.Printf("[api] a %d response was reduced to a 200 body: the connection had already been kept alive", status)
		payload["status"] = status
	}
	data, err := json.Marshal(payload)
	if err != nil {
		data = jsonMarshalMust(gin.H{"success": false, "error": "The server could not encode its answer."})
	}
	_, _ = c.Writer.Write(data)
	flusher.Flush()
}

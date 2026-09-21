package handlers

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

// withHeartbeatInterval shrinks the keep-alive period for one test, so the
// behaviour can be proven in milliseconds instead of the ten seconds a real
// deployment uses.
func withHeartbeatInterval(t *testing.T, d time.Duration) {
	t.Helper()
	prev := heartbeatInterval
	heartbeatInterval = d
	t.Cleanup(func() { heartbeatInterval = prev })
}

func slowRoute(status int, work time.Duration, payload gin.H) http.Handler {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.GET("/work", func(c *gin.Context) {
		writeSlowJSON(c, func() (int, gin.H) {
			time.Sleep(work)
			return status, payload
		})
	})
	return r
}

// A request answered in a few seconds is not touched at all: no heartbeat, no
// padding, and the status the handler chose. This is what keeps a 400 or a 403
// honest on the fast paths that share the same helper.
func TestSlowJSONFastAnswerKeepsItsStatus(t *testing.T) {
	withHeartbeatInterval(t, 2*time.Second)

	w := httptest.NewRecorder()
	slowRoute(http.StatusForbidden, 0, gin.H{"success": false, "error": "Forbidden"}).
		ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/work", nil))

	if w.Code != http.StatusForbidden {
		t.Errorf("status = %d, want %d — a fast answer must keep its own status", w.Code, http.StatusForbidden)
	}
	if raw := w.Body.String(); strings.HasPrefix(raw, "\n") {
		t.Errorf("a fast answer was padded with heartbeats: %q", raw)
	}
	var got gin.H
	if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
		t.Fatalf("body is not JSON: %v (%q)", err, w.Body.String())
	}
	if got["error"] != "Forbidden" {
		t.Errorf("error = %v, want Forbidden", got["error"])
	}
}

// The point of the helper: a long generation must show bytes on the wire long
// before it has an answer, and the answer must still be plain JSON the studio
// can parse — Cloudflare gives a silent origin 100 seconds and then replaces it
// with an HTML error page, which is what produced "Unexpected token '<'".
func TestSlowJSONKeepsALongWaitVisible(t *testing.T) {
	withHeartbeatInterval(t, 60*time.Millisecond)
	const work = 400 * time.Millisecond

	srv := httptest.NewServer(slowRoute(http.StatusOK, work, gin.H{
		"success": true,
		"data":    gin.H{"source": "standin"},
	}))
	defer srv.Close()

	started := time.Now()
	resp, err := http.Get(srv.URL + "/work")
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	reader := bufio.NewReader(resp.Body)
	first, err := reader.ReadByte()
	if err != nil {
		t.Fatalf("reading the first byte failed: %v", err)
	}
	firstByteAt := time.Since(started)
	rest, err := io.ReadAll(reader)
	if err != nil {
		t.Fatalf("reading the rest failed: %v", err)
	}
	body := string(first) + string(rest)

	if first != '\n' {
		t.Errorf("first byte = %q, want a newline heartbeat", first)
	}
	if firstByteAt >= work {
		t.Errorf("the first byte arrived after the work finished (%s >= %s) — nothing kept the connection alive",
			firstByteAt, work)
	}
	if !json.Valid([]byte(body)) {
		t.Fatalf("body with heartbeats is not valid JSON: %q", body)
	}
	var got struct {
		Success bool              `json:"success"`
		Data    map[string]string `json:"data"`
	}
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if !got.Success || got.Data["source"] != "standin" {
		t.Errorf("payload = %+v, want the handler's own answer after the heartbeats", got)
	}
}

// Once a heartbeat is out the status is already on the wire, so a late failure
// has to be readable in the body. The AI endpoints never take this path (they
// report a degraded answer with a 200), but a handler that does must not look
// like a success.
func TestSlowJSONLateFailureIsVisibleInTheBody(t *testing.T) {
	withHeartbeatInterval(t, 40*time.Millisecond)

	srv := httptest.NewServer(slowRoute(http.StatusGatewayTimeout, 160*time.Millisecond,
		gin.H{"success": false, "error": "The site did not answer in time"}))
	defer srv.Close()

	resp, err := http.Get(srv.URL + "/work")
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read: %v", err)
	}

	if resp.StatusCode != http.StatusOK {
		t.Errorf("status = %d, want 200 — the headers were already sent with the heartbeat", resp.StatusCode)
	}
	var got map[string]any
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatalf("body is not JSON: %v (%q)", err, raw)
	}
	if got["success"] != false {
		t.Errorf("success = %v, want false", got["success"])
	}
	if got["status"] != float64(http.StatusGatewayTimeout) {
		t.Errorf("status in body = %v, want the %d the handler asked for", got["status"], http.StatusGatewayTimeout)
	}
}

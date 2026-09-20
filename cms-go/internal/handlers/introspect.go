// Schema introspection: scan a deployed frontend and propose a CMS schema.
//
// The endpoint is Admin-only and never writes anything. It answers with a
// proposal the UI shows for review; creating collections stays on
// POST /api/collections, so there is exactly one path that mutates a schema.
package handlers

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/introspect"
)

// aiEnabled reports whether an AI provider is configured for refinements.
func (d *Deps) aiEnabled() bool { return strings.TrimSpace(os.Getenv("GEMINI_API_KEY")) != "" }

// aiRefiner adapts the shared Gemini client to the introspect.Refiner shape.
func (d *Deps) aiRefiner() introspect.Refiner {
	key := os.Getenv("GEMINI_API_KEY")
	return func(ctx context.Context, prompt string) (string, error) {
		return geminiGenerate(key, prompt)
	}
}

// IntrospectScan mirrors POST /api/introspect/scan.
//
// Body: {"url": "https://site.example", "useAi": true}
// Returns the proposal plus a meta block describing which signals were used.
func (d *Deps) IntrospectScan(c *gin.Context) {
	var body struct {
		URL   string `json:"url"`
		UseAI *bool  `json:"useAi"`
	}
	if err := c.ShouldBindJSON(&body); err != nil || strings.TrimSpace(body.URL) == "" {
		fail(c, http.StatusBadRequest, "A frontend URL is required")
		return
	}
	if d.Introspect == nil {
		fail(c, http.StatusServiceUnavailable, "Schema scanning is not available on this server")
		return
	}

	// One scan at a time per instance: every scan fans out to a site we do not
	// control, so queueing them up would only hurt both sides.
	if !d.ScanGate.TryLock() {
		fail(c, http.StatusTooManyRequests, "A scan is already running — try again in a moment")
		return
	}
	defer d.ScanGate.Unlock()

	started := time.Now()
	proposal, err := d.Introspect.Scan(c.Request.Context(), body.URL)
	if err != nil {
		var blocked *introspect.BlockedError
		switch {
		case errors.As(err, &blocked):
			fail(c, http.StatusBadRequest, blocked.Error())
		case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
			fail(c, http.StatusGatewayTimeout, "The site did not answer in time — try again, or point the scanner at a lighter page")
		default:
			fail(c, http.StatusBadGateway, err.Error())
		}
		return
	}

	// Optional refinement: names, descriptions and field types only. It can
	// never add or drop a field, and a failure leaves the scan intact.
	if d.aiEnabled() && (body.UseAI == nil || *body.UseAI) {
		proposal.Warnings = append(proposal.Warnings, introspect.Refine(c.Request.Context(), proposal, d.aiRefiner())...)
	}
	if proposal.Warnings == nil {
		proposal.Warnings = []string{}
	}
	proposal.DurationMs = time.Since(started).Milliseconds()

	ok(c, proposal, gin.H{"meta": gin.H{
		"aiAvailable":   d.aiEnabled(),
		"aiUsed":        proposal.AIRefined,
		"durationMs":    proposal.DurationMs,
		"warnings":      proposal.Warnings,
		"collections":   len(proposal.Collections),
		"applyEndpoint": "POST /api/collections",
	}})
}

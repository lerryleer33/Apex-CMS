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
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/ai"
	"moderncms/internal/introspect"
)

// aiEnabled reports whether an AI provider is configured for refinements: one
// chosen in the studio, or a deploy-time default from the environment.
func (d *Deps) aiEnabled(ctx context.Context) bool {
	return d.aiConfig(ctx).Ready()
}

// aiRefiner adapts the resolved provider to the introspect.Refiner shape, so the
// scanner's refinement step follows the same choice as every other AI feature.
func (d *Deps) aiRefiner(ctx context.Context) introspect.Refiner {
	cfg := d.aiConfig(ctx)
	return func(ctx context.Context, prompt string) (string, error) {
		return ai.Generate(ctx, cfg, prompt)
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
	if d.aiEnabled(c.Request.Context()) && (body.UseAI == nil || *body.UseAI) {
		proposal.Warnings = append(proposal.Warnings, introspect.Refine(c.Request.Context(), proposal, d.aiRefiner(c.Request.Context()))...)
	}
	if proposal.Warnings == nil {
		proposal.Warnings = []string{}
	}
	proposal.DurationMs = time.Since(started).Milliseconds()

	ok(c, proposal, gin.H{"meta": gin.H{
		"aiAvailable":   d.aiEnabled(c.Request.Context()),
		"aiUsed":        proposal.AIRefined,
		"durationMs":    proposal.DurationMs,
		"warnings":      proposal.Warnings,
		"collections":   len(proposal.Collections),
		"applyEndpoint": "POST /api/collections",
	}})
}

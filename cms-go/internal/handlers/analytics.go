package handlers

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/auth"
	"moderncms/internal/store"
)

// Analytics is deliberately small: a beacon endpoint the website calls on
// page load, and a summary for the studio. No cookies, no raw IPs, no
// third-party tracker.

type viewBody struct {
	Path       string `json:"path"`
	Collection string `json:"collection"`
	Slug       string `json:"slug"`
	Referrer   string `json:"referrer"`
}

// RecordView mirrors POST /api/analytics/view (public beacon).
func (d *Deps) RecordView(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var body viewBody
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, "a JSON body with path is required")
		return
	}
	path := strings.TrimSpace(body.Path)
	if path == "" || len(path) > 500 || !strings.HasPrefix(path, "/") {
		fail(c, http.StatusBadRequest, "path must start with /")
		return
	}
	// Drop the query string: utm parameters would fragment page counts.
	if i := strings.IndexByte(path, '?'); i >= 0 {
		path = path[:i]
	}

	ctx := c.Request.Context()
	if ws := strings.TrimSpace(c.Query("workspace")); ws != "" {
		exists, err := d.Queries.WorkspaceExists(ctx, ws)
		if err != nil {
			fail(c, http.StatusInternalServerError, err.Error())
			return
		}
		if !exists {
			fail(c, http.StatusNotFound, "workspace not found")
			return
		}
		ctx = auth.WithWorkspace(ctx, ws)
	}

	referrerHost := ""
	if ref := strings.TrimSpace(body.Referrer); ref != "" {
		if u, err := url.Parse(ref); err == nil {
			referrerHost = u.Hostname()
		}
	}
	now := time.Now().UTC()
	sum := sha256.Sum256([]byte(c.ClientIP() + "|" + c.GetHeader("User-Agent") + "|" + now.Format("2006-01-02")))
	pv := store.PageView{
		Path:         path,
		Collection:   slugify(body.Collection),
		ItemSlug:     slugify(body.Slug),
		ReferrerHost: referrerHost,
		VisitorHash:  hex.EncodeToString(sum[:])[:16],
		CreatedAt:    now,
	}
	if err := d.Queries.InsertPageView(ctx, pv); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": gin.H{"recorded": true}})
}

// AnalyticsSummary mirrors GET /api/analytics/summary?days=30.
func (d *Deps) AnalyticsSummary(c *gin.Context) {
	days, _ := strconv.Atoi(c.Query("days"))
	summary, err := d.Queries.AnalyticsSummary(c.Request.Context(), days)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	ok(c, summary, nil)
}

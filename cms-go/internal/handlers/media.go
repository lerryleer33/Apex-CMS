package handlers

import (
	"encoding/json"
	"fmt"
	"log"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/ai"
	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// ListMedia mirrors GET /api/media.
func (d *Deps) ListMedia(c *gin.Context) {
	folder := c.Query("folder")
	format := strings.ToLower(c.Query("format"))
	seoAudit := c.Query("seoAudit")
	search := strings.ToLower(strings.TrimSpace(c.Query("search")))
	sortBy := c.Query("sortBy")

	all, err := d.Queries.ListMedia(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	totalBytes := int64(0)
	webpCount, missingAlt := 0, 0
	for _, a := range all {
		totalBytes += a.Size
		if a.Format == "webp" {
			webpCount++
		}
		if strings.TrimSpace(a.AltText) == "" {
			missingAlt++
		}
	}

	filtered := make([]store.MediaAsset, 0, len(all))
	for _, a := range all {
		if folder != "" && folder != "all" && a.Folder != folder {
			continue
		}
		if format != "" && format != "all" && strings.ToLower(a.Format) != format {
			continue
		}
		switch seoAudit {
		case "missing_alt":
			if strings.TrimSpace(a.AltText) != "" {
				continue
			}
		case "has_alt":
			if strings.TrimSpace(a.AltText) == "" {
				continue
			}
		case "needs_webp":
			if a.Format == "webp" || a.Format == "svg" || a.Format == "pdf" {
				continue
			}
		}
		if search != "" {
			hay := strings.ToLower(a.Title + " " + a.Filename + " " + a.AltText + " " + a.Caption + " " + strings.Join(a.Tags, " "))
			if !strings.Contains(hay, search) {
				continue
			}
		}
		filtered = append(filtered, a)
	}

	switch sortBy {
	case "date_asc":
		sort.Slice(filtered, func(i, j int) bool { return filtered[i].UploadedAt.Before(filtered[j].UploadedAt) })
	case "size_desc":
		sort.Slice(filtered, func(i, j int) bool { return filtered[i].Size > filtered[j].Size })
	case "size_asc":
		sort.Slice(filtered, func(i, j int) bool { return filtered[i].Size < filtered[j].Size })
	case "name_asc":
		sort.Slice(filtered, func(i, j int) bool { return filtered[i].Title < filtered[j].Title })
	default:
		sort.Slice(filtered, func(i, j int) bool { return filtered[i].UploadedAt.After(filtered[j].UploadedAt) })
	}

	ok(c, filtered, gin.H{"meta": gin.H{
		"total":           len(filtered),
		"allAssetsCount":  len(all),
		"totalBytes":      totalBytes,
		"webpCount":       webpCount,
		"missingAltCount": missingAlt,
	}})
}

// CreateMedia mirrors POST /api/media.
func (d *Deps) CreateMedia(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body struct {
		Filename     string   `json:"filename"`
		Title        string   `json:"title"`
		AltText      string   `json:"altText"`
		Caption      string   `json:"caption"`
		URL          string   `json:"url"`
		ThumbnailURL string   `json:"thumbnailUrl"`
		MimeType     string   `json:"mimeType"`
		Size         int64    `json:"size"`
		Width        int      `json:"width"`
		Height       int      `json:"height"`
		Format       string   `json:"format"`
		Folder       string   `json:"folder"`
		Tags         []string `json:"tags"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if body.URL == "" || body.Filename == "" {
		fail(c, http.StatusBadRequest, "url and filename are required")
		return
	}
	// Registering an external asset must not claim a file this server
	// stores: deleting the row deletes the file, so an editor could point
	// a row at another tenant's /uploads/... file and delete it. Local
	// files enter through the upload endpoint, which owns them.
	for _, u := range []string{body.URL, body.ThumbnailURL} {
		if strings.HasPrefix(strings.TrimSpace(u), "/uploads/") || strings.Contains(u, "/uploads/") && !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
			fail(c, http.StatusBadRequest, "url must be an external http(s) URL; use the upload endpoint for local files")
			return
		}
	}
	if !strings.HasPrefix(body.URL, "http://") && !strings.HasPrefix(body.URL, "https://") {
		fail(c, http.StatusBadRequest, "url must be an external http(s) URL; use the upload endpoint for local files")
		return
	}

	format := strings.ToLower(body.Format)
	if format == "" {
		parts := strings.Split(body.Filename, ".")
		format = strings.ToLower(parts[len(parts)-1])
		if format == "" {
			format = "jpeg"
		}
	}
	mimeType := body.MimeType
	if mimeType == "" {
		mimeType = "image/" + format
		if format == "jpg" {
			mimeType = "image/jpeg"
		}
	}
	folder := body.Folder
	if folder == "" {
		folder = "general"
	}
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = strings.TrimSuffix(strings.NewReplacer("-", " ", "_", " ").Replace(body.Filename), "."+format)
	}

	now := time.Now().UTC()
	asset := store.MediaAsset{
		ID:              "media_" + itoa(now.UnixMilli()) + "_" + randomHex5(),
		Filename:        strings.TrimSpace(body.Filename),
		Title:           title,
		AltText:         strings.TrimSpace(body.AltText),
		Caption:         strings.TrimSpace(body.Caption),
		URL:             body.URL,
		ThumbnailURL:    orDefault(body.ThumbnailURL, body.URL),
		MimeType:        mimeType,
		Size:            orDefaultInt64(body.Size, 150000),
		Width:           body.Width,
		Height:          body.Height,
		AspectRatio:     aspectRatio(body.Width, body.Height),
		Format:          format,
		Folder:          folder,
		Tags:            orDefaultTags(body.Tags),
		IsWebPConverted: format == "webp",
		UploadedAt:      now,
		UploadedBy:      middleware.UserName(c), // same attribution rule as multipart uploads
	}
	if err := d.Queries.InsertMedia(c.Request.Context(), asset); err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": asset})
}

// UpdateMedia mirrors PUT /api/media/:id.
func (d *Deps) UpdateMedia(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	id := c.Param("id")

	var body map[string]interface{}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if v, has := body["title"]; has {
		if s, ok := v.(string); ok {
			body["title"] = strings.TrimSpace(s)
		}
	}
	if v, has := body["altText"]; has {
		if s, ok := v.(string); ok {
			body["altText"] = strings.TrimSpace(s)
		}
	}
	if v, has := body["caption"]; has {
		if s, ok := v.(string); ok {
			body["caption"] = strings.TrimSpace(s)
		}
	}
	updated, err := d.Queries.UpdateMedia(c.Request.Context(), id, body)
	if err != nil {
		fail(c, http.StatusNotFound, "Asset not found")
		return
	}
	ok(c, updated, nil)
}

// DeleteMedia mirrors DELETE /api/media/:id.
// Locally stored files (/uploads/...) are removed from disk as well.
func (d *Deps) DeleteMedia(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	id := c.Param("id")

	// Fetch first so we can clean the file from disk after the row goes away.
	asset, getErr := d.Queries.GetMedia(c.Request.Context(), id)
	found, err := d.Queries.DeleteMedia(c.Request.Context(), id)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	if !found {
		fail(c, http.StatusNotFound, "Asset not found")
		return
	}
	if getErr == nil && asset != nil {
		d.deleteMediaFile(c.Request.Context(), asset.URL)
		if asset.ThumbnailURL != asset.URL {
			d.deleteMediaFile(c.Request.Context(), asset.ThumbnailURL)
		}
	}
	ok(c, nil, gin.H{"message": "Asset deleted successfully"})
}

// ConvertWebP mirrors POST /api/media/:id/convert-webp.
func (d *Deps) ConvertWebP(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	id := c.Param("id")
	var body struct {
		WebPURL  string `json:"webpUrl"`
		WebPSize int64  `json:"webpSize"`
	}
	_ = c.ShouldBindJSON(&body)

	a, err := d.Queries.GetMedia(c.Request.Context(), id)
	if err != nil {
		fail(c, http.StatusNotFound, "Asset not found")
		return
	}
	if a.Format == "webp" {
		ok(c, *a, gin.H{"message": "Asset is already in WebP format"})
		return
	}
	// Conversion happens in the browser (canvas) and the result is
	// uploaded like any other file; this endpoint only records it. It
	// used to invent a halved size and mark the asset converted when no
	// conversion had happened at all.
	webpURL := strings.TrimSpace(body.WebPURL)
	if webpURL == "" || body.WebPSize <= 0 {
		fail(c, http.StatusBadRequest, "webpUrl and webpSize are required: convert the image and upload the WebP first, then record it here")
		return
	}
	if !strings.HasSuffix(strings.ToLower(strings.Split(webpURL, "?")[0]), ".webp") {
		fail(c, http.StatusBadRequest, "webpUrl must point to a .webp file")
		return
	}
	optimized := body.WebPSize
	updated, err := d.Queries.UpdateMediaWebP(c.Request.Context(), id, optimized, webpURL)
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	savings := a.Size - optimized
	ok(c, updated, gin.H{"message": fmt.Sprintf("Asset optimized to WebP successfully. Saved %d KB.", savings/1024)})
}

type aiAltTextBody struct {
	Filename string `json:"filename"`
	Title    string `json:"title"`
	Caption  string `json:"caption"`
	Context  string `json:"context"`
}

// AIAltText mirrors POST /api/media/ai-alt-text with rule-based fallback.
//
// The provider call goes through writeSlowJSON for the same reason the other AI
// endpoints do: the wait is real, and a proxy that cannot see it would replace a
// perfectly good answer with its own HTML error page.
func (d *Deps) AIAltText(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body aiAltTextBody
	_ = c.ShouldBindJSON(&body)
	writeSlowJSON(c, func() (int, gin.H) { return d.aiAltTextResult(c, body) })
}

func (d *Deps) aiAltTextResult(c *gin.Context, body aiAltTextBody) (int, gin.H) {
	state := d.resolveAI(c.Request.Context())
	if !state.Ready() {
		return http.StatusOK, okBody(ruleBasedAlt(body.Filename, body.Title),
			withNotice(gin.H{}, "smart_fallback", reasonNotConfigured, state.Config.Provider, state.Remedy()))
	}
	cfg := state.Config

	prompt := fmt.Sprintf(`You are an accessibility (a11y) and image SEO expert.
Asset: %s. Title: %s. Context: %s.
INSTRUCTIONS:
1. Detect the language of the title/context: If Indonesian, write altText, caption, and seoAdvice in natural Indonesian. If English, write in English.
2. altText: Clear, descriptive, accessible alt-text (under 120 chars) avoiding generic phrases like "image of".
3. caption: Editorial descriptive caption (1-2 sentences).
4. suggestedTags: Array of 3-5 relevant taxonomy tags.
5. seoAdvice: Practical recommendation for using this image effectively.

Return ONLY valid JSON: {"altText":"...","caption":"...","suggestedTags":["..."],"seoAdvice":"..."}`,
		body.Filename, body.Title, body.Context)

	jsonStr, err := ai.Generate(c.Request.Context(), cfg, prompt)
	if err != nil {
		log.Printf("[ai] alt-text via %s failed: %v", cfg.Provider, err)
		return http.StatusOK, okBody(ruleBasedAlt(body.Filename, body.Title),
			withNotice(gin.H{}, "smart_fallback", reasonProviderError, cfg.Provider, err.Error()))
	}
	jsonStr = ai.CleanJSON(jsonStr)
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		log.Printf("[ai] alt-text via %s returned invalid JSON: %v", cfg.Provider, err)
		return http.StatusOK, okBody(ruleBasedAlt(body.Filename, body.Title),
			withNotice(gin.H{}, "smart_fallback", reasonInvalidResponse, cfg.Provider, invalidJSONDetail(jsonStr, err)))
	}
	return http.StatusOK, okBody(gin.H{
		"altText":       orDefault(str(parsed["altText"]), body.Title+" illustration"),
		"caption":       str(parsed["caption"]),
		"suggestedTags": parsed["suggestedTags"],
		"seoAdvice":     orDefault(str(parsed["seoAdvice"]), "Use WebP and descriptive alt attributes."),
	}, gin.H{"source": cfg.Provider})
}

func ruleBasedAlt(filename, title string) gin.H {
	cleanName := strings.TrimSpace(strings.NewReplacer("-", " ", "_", " ").Replace(orDefault(title, filename)))
	cleanName = strings.TrimSuffix(cleanName, extOf(cleanName))
	alt := (cleanName + " for modern digital content and web publishing")
	if len(alt) > 100 {
		alt = alt[:100]
	}
	tags := strings.Fields(strings.ToLower(cleanName))
	kept := make([]string, 0, 5)
	for _, t := range tags {
		if len(t) > 2 {
			kept = append(kept, t)
		}
		if len(kept) == 5 {
			break
		}
	}
	return gin.H{
		"altText":       alt,
		"caption":       "High-resolution visual asset showcasing " + strings.ToLower(cleanName) + ".",
		"suggestedTags": kept,
		"seoAdvice":     "Ensure alt-text remains descriptive and under 125 characters.",
	}
}

func requireWrite(c *gin.Context) bool {
	role := middleware.GetRequestRole(c)
	if role != middleware.RoleAdmin && role != middleware.RoleEditor {
		fail(c, http.StatusForbidden, "Forbidden: Action requires Admin or Editor privileges.")
		return true
	}
	return false
}

func aspectRatio(w, h int) string {
	if w <= 0 || h <= 0 {
		return ""
	}
	ratio := float64(w) / float64(h)
	for target, label := range map[float64]string{
		16.0 / 9.0: "16:9", 4.0 / 3.0: "4:3", 3.0 / 2.0: "3:2",
		1.0: "1:1", 9.0 / 16.0: "9:16", 21.0 / 9.0: "21:9",
	} {
		if math.Abs(ratio-target) < 0.05 {
			return label
		}
	}
	return fmt.Sprintf("%d:%d", w, h)
}

func extOf(name string) string {
	if idx := strings.LastIndex(name, "."); idx >= 0 {
		return name[idx:]
	}
	return ""
}

func orDefaultInt64(v, def int64) int64 {
	if v == 0 {
		return def
	}
	return v
}

func orDefaultTags(tags []string) []string {
	if tags == nil {
		return []string{}
	}
	return tags
}

func str(v interface{}) string {
	s, _ := v.(string)
	return s
}

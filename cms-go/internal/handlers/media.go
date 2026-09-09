package handlers

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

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

	d.Store.RLock()
	result := make([]store.MediaAsset, len(d.Store.MediaAssets))
	copy(result, d.Store.MediaAssets)
	totalBytes := int64(0)
	webpCount, missingAlt := 0, 0
	for _, a := range d.Store.MediaAssets {
		totalBytes += a.Size
		if a.Format == "webp" {
			webpCount++
		}
		if strings.TrimSpace(a.AltText) == "" {
			missingAlt++
		}
	}
	d.Store.RUnlock()

	filtered := result[:0]
	for _, a := range result {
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
		"total":         len(filtered),
		"allAssetsCount": len(d.Store.MediaAssets),
		"totalBytes":    totalBytes,
		"webpCount":     webpCount,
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
		ID:          "media_" + itoa(now.UnixMilli()) + "_" + randomHex5(),
		Filename:    strings.TrimSpace(body.Filename),
		Title:       title,
		AltText:     strings.TrimSpace(body.AltText),
		Caption:     strings.TrimSpace(body.Caption),
		URL:         body.URL,
		ThumbnailURL: orDefault(body.ThumbnailURL, body.URL),
		MimeType:    mimeType,
		Size:        orDefaultInt64(body.Size, 150000),
		Width:       body.Width,
		Height:      body.Height,
		AspectRatio: aspectRatio(body.Width, body.Height),
		Format:      format,
		Folder:      folder,
		Tags:        orDefaultTags(body.Tags),
		IsWebPConverted: format == "webp",
		UploadedAt:  now,
		UploadedBy:  orDefault(c.GetHeader("x-user-name"), "Admin User"),
	}
	d.Store.Lock()
	d.Store.MediaAssets = append([]store.MediaAsset{asset}, d.Store.MediaAssets...)
	d.Store.Unlock()
	c.JSON(http.StatusCreated, gin.H{"success": true, "data": asset})
}

// UpdateMedia mirrors PUT /api/media/:id.
func (d *Deps) UpdateMedia(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	id := c.Param("id")

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.MediaAssets {
		a := &d.Store.MediaAssets[i]
		if a.ID != id {
			continue
		}
		var body map[string]interface{}
		if err := c.ShouldBindJSON(&body); err != nil {
			fail(c, http.StatusBadRequest, err.Error())
			return
		}
		if v, has := body["title"]; has {
			if s, ok := v.(string); ok {
				a.Title = strings.TrimSpace(s)
			}
		}
		if v, has := body["altText"]; has {
			if s, ok := v.(string); ok {
				a.AltText = strings.TrimSpace(s)
			}
		}
		if v, has := body["caption"]; has {
			if s, ok := v.(string); ok {
				a.Caption = strings.TrimSpace(s)
			}
		}
		if v, has := body["folder"]; has {
			if s, ok := v.(string); ok && s != "" {
				a.Folder = s
			}
		}
		if v, has := body["tags"]; has {
			if arr, ok := v.([]interface{}); ok {
				tags := make([]string, 0, len(arr))
				for _, e := range arr {
					if s, ok := e.(string); ok {
						tags = append(tags, s)
					}
				}
				a.Tags = tags
			}
		}
		ok(c, *a, nil)
		return
	}
	fail(c, http.StatusNotFound, "Asset not found")
}

// DeleteMedia mirrors DELETE /api/media/:id.
func (d *Deps) DeleteMedia(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	id := c.Param("id")

	d.Store.Lock()
	found := false
	kept := d.Store.MediaAssets[:0]
	for _, a := range d.Store.MediaAssets {
		if a.ID == id {
			found = true
			continue
		}
		kept = append(kept, a)
	}
	d.Store.MediaAssets = kept
	d.Store.Unlock()

	if !found {
		fail(c, http.StatusNotFound, "Asset not found")
		return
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

	d.Store.Lock()
	defer d.Store.Unlock()
	for i := range d.Store.MediaAssets {
		a := &d.Store.MediaAssets[i]
		if a.ID != id {
			continue
		}
		if a.Format == "webp" {
			ok(c, *a, gin.H{"message": "Asset is already in WebP format"})
			return
		}
		optimized := body.WebPSize
		if optimized <= 0 {
			optimized = a.Size / 2
			if optimized < 1024 {
				optimized = 1024
			}
		}
		original := a.Size
		savings := original - optimized
		pct := int64(0)
		if original > 0 {
			pct = int64(math.Round(float64(savings) / float64(original) * 100))
		}
		_ = pct // computed for parity with previous message text
		a.Format = "webp"
		a.MimeType = "image/webp"
		a.Filename = strings.TrimSuffix(a.Filename, extOf(a.Filename)) + ".webp"
		a.Size = optimized
		if body.WebPURL != "" {
			a.URL = body.WebPURL
			a.ThumbnailURL = body.WebPURL
		}
		a.IsWebPConverted = true
		ok(c, *a, gin.H{"message": fmt.Sprintf("Asset optimized to WebP successfully. Saved %d KB.", savings/1024)})
		return
	}
	fail(c, http.StatusNotFound, "Asset not found")
}

// AIAltText mirrors POST /api/media/ai-alt-text with rule-based fallback.
func (d *Deps) AIAltText(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body struct {
		Filename string `json:"filename"`
		Title    string `json:"title"`
		Caption  string `json:"caption"`
		Context  string `json:"context"`
	}
	_ = c.ShouldBindJSON(&body)

	apiKey := os.Getenv("GEMINI_API_KEY")
	if apiKey == "" {
		ok(c, ruleBasedAlt(body.Filename, body.Title), gin.H{"source": "smart_fallback"})
		return
	}

	prompt := fmt.Sprintf(`You are an accessibility and image SEO expert. Asset: %s. Title: %s. Context: %s.
Return ONLY valid JSON: {"altText":"...","caption":"...","suggestedTags":["..."],"seoAdvice":"..."}`,
		body.Filename, body.Title, body.Context)

	jsonStr, err := geminiGenerate(apiKey, prompt)
	if err != nil {
		ok(c, ruleBasedAlt(body.Filename, body.Title), gin.H{"source": "error_fallback"})
		return
	}
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		ok(c, ruleBasedAlt(body.Filename, body.Title), gin.H{"source": "error_fallback"})
		return
	}
	ok(c, gin.H{
		"altText":        orDefault(str(parsed["altText"]), body.Title+" illustration"),
		"caption":        str(parsed["caption"]),
		"suggestedTags":  parsed["suggestedTags"],
		"seoAdvice":      orDefault(str(parsed["seoAdvice"]), "Use WebP and descriptive alt attributes."),
	}, gin.H{"source": "gemini-3.8-flash"})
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

// geminiGenerate calls the Gemini API and returns the JSON string response.
func geminiGenerate(apiKey, prompt string) (string, error) {
	reqBody := map[string]interface{}{
		"contents": []map[string]interface{}{
			{"parts": []map[string]interface{}{{"text": prompt}}},
		},
		"generationConfig": map[string]interface{}{"responseMimeType": "application/json"},
	}
	raw, _ := json.Marshal(reqBody)
	req, err := http.NewRequest(http.MethodPost,
		"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key="+apiKey,
		bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", err
	}
	var parsed struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return "", err
	}
	if len(parsed.Candidates) == 0 || len(parsed.Candidates[0].Content.Parts) == 0 {
		return "", fmt.Errorf("empty Gemini response")
	}
	return parsed.Candidates[0].Content.Parts[0].Text, nil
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

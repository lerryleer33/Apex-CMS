package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/middleware"
	"moderncms/internal/store"
)

// Sitemap mirrors GET /api/seo/sitemap.xml.
func (d *Deps) Sitemap(c *gin.Context) {
	baseURL := os.Getenv("APP_URL")
	if baseURL == "" {
		scheme := "http"
		if c.Request.TLS != nil {
			scheme = "https"
		}
		baseURL = scheme + "://" + c.Request.Host
	}

	var urls strings.Builder
	items, err := d.Queries.ListAllContent(c.Request.Context())
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	for _, item := range items {
		if item.Status != store.StatusPublished {
			continue
		}
		if strings.Contains(item.SEO.Robots, "noindex") {
			continue
		}
		loc := item.SEO.CanonicalURL
		if loc == "" {
			loc = fmt.Sprintf("%s/%s/%s", baseURL, item.CollectionSlug, item.Slug)
		}
		lastMod := item.UpdatedAt.Format("2006-01-02")
		priority := "0.7"
		if isTruthy(item.Data["featured"]) {
			priority = "0.9"
		}
		urls.WriteString(fmt.Sprintf("  <url>\n    <loc>%s</loc>\n    <lastmod>%s</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>%s</priority>\n  </url>\n",
			loc, lastMod, priority))
	}

	sitemap := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>%s/</loc>
    <lastmod>%s</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
%s</urlset>`, baseURL, time.Now().UTC().Format("2006-01-02"), urls.String())

	c.Header("Content-Type", "application/xml")
	c.String(http.StatusOK, sitemap)
}

// Robots mirrors GET /api/seo/robots.txt.
func (d *Deps) Robots(c *gin.Context) {
	baseURL := os.Getenv("APP_URL")
	if baseURL == "" {
		scheme := "http"
		if c.Request.TLS != nil {
			scheme = "https"
		}
		baseURL = scheme + "://" + c.Request.Host
	}
	c.Header("Content-Type", "text/plain")
	c.String(http.StatusOK, fmt.Sprintf(`User-agent: *
Allow: /
Disallow: /admin
Disallow: /api/

Sitemap: %s/api/seo/sitemap.xml
`, baseURL))
}

// SEOOptimize mirrors POST /api/ai/seo-optimize.
func (d *Deps) SEOOptimize(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body struct {
		Title        string `json:"title"`
		Content      string `json:"content"`
		Excerpt      string `json:"excerpt"`
		Category     string `json:"category"`
		FocusKeyword string `json:"focusKeyword"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}

	apiKey := os.Getenv("GEMINI_API_KEY")
	if apiKey == "" {
		ok(c, seoFallback(body.Title, body.Content, body.Excerpt, body.FocusKeyword), gin.H{"source": "smart_fallback"})
		return
	}

	prompt := fmt.Sprintf(`You are a technical SEO strategist. Title: %s. Excerpt: %s. Category: %s. Keyword: %s. Content: %s
Return ONLY valid JSON: {"metaTitle":"50-60 chars","metaDescription":"120-155 chars","focusKeyword":"...","schemaType":"Article","schemaJsonLd":{},"recommendations":["..."]}`,
		body.Title, orDefault(body.Excerpt, "None"), orDefault(body.Category, "General"),
		orDefault(body.FocusKeyword, "Auto-detect"), truncateStr(body.Content, 1500))

	jsonStr, err := geminiGenerate(apiKey, prompt)
	if err != nil {
		fail(c, http.StatusInternalServerError, "Failed to generate AI SEO metadata")
		return
	}
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		fail(c, http.StatusInternalServerError, "Failed to parse AI response")
		return
	}
	ok(c, gin.H{
		"metaTitle":       orDefault(str(parsed["metaTitle"]), body.Title),
		"metaDescription": str(parsed["metaDescription"]),
		"focusKeyword":    str(parsed["focusKeyword"]),
		"robots":          "index, follow",
		"schemaType":      orDefault(str(parsed["schemaType"]), "Article"),
		"schemaJsonLd":    parsed["schemaJsonLd"],
		"suggestions":     parsed["recommendations"],
	}, gin.H{"source": "gemini_ai"})
}

// GenerateContent mirrors POST /api/ai/generate-content.
func (d *Deps) GenerateContent(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body struct {
		Title         string `json:"title"`
		CollectionSlug string `json:"collectionSlug"`
		Type          string `json:"type"`
		Tone          string `json:"tone"`
		FocusKeyword  string `json:"focusKeyword"`
		Category      string `json:"category"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(body.Title) == "" {
		fail(c, http.StatusBadRequest, "A content title or topic is required for AI generation.")
		return
	}
	cleanTitle := strings.TrimSpace(body.Title)

	apiKey := os.Getenv("GEMINI_API_KEY")
	if apiKey == "" {
		c.JSON(http.StatusOK, contentFallback(cleanTitle, body.Type))
		return
	}

	prompt := fmt.Sprintf(`Write an article draft for title "%s". Collection: %s. Tone: %s. Keyword: %s.
Return ONLY valid JSON: {"content":"markdown ~500 words","excerpt":"110-160 chars","metaTitle":"50-60 chars","metaDescription":"120-155 chars","focusKeyword":"...","estimatedReadTime":4,"keyTakeaways":["...","...","..."]}`,
		cleanTitle, orDefault(body.CollectionSlug, "articles"), orDefault(body.Tone, "engaging"),
		orDefault(body.FocusKeyword, "Auto-detect"))

	jsonStr, err := geminiGenerate(apiKey, prompt)
	if err != nil {
		fallback := contentFallback(cleanTitle, body.Type)
		fallback["source"] = "fallback_on_error"
		fallback["errorDetails"] = err.Error()
		c.JSON(http.StatusOK, fallback)
		return
	}
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		fallback := contentFallback(cleanTitle, body.Type)
		fallback["source"] = "fallback_on_error"
		c.JSON(http.StatusOK, fallback)
		return
	}
	ok(c, gin.H{
		"title": cleanTitle,
		"type":  orDefault(body.Type, "all"),
		"data": gin.H{
			"title":         cleanTitle,
			"content":       str(parsed["content"]),
			"excerpt":       str(parsed["excerpt"]),
			"seo": gin.H{
				"metaTitle":       str(parsed["metaTitle"]),
				"metaDescription": str(parsed["metaDescription"]),
				"focusKeyword":    str(parsed["focusKeyword"]),
				"robots":          "index, follow",
				"schemaType":      "Article",
			},
			"readTime":      parsed["estimatedReadTime"],
			"keyTakeaways":  parsed["keyTakeaways"],
		},
	}, gin.H{"source": "gemini_ai"})
}

func seoFallback(title, content, excerpt, keyword string) gin.H {
	cleanTitle := orDefault(strings.TrimSpace(title), "Modern Article")
	derived := orDefault(keyword, firstWords(cleanTitle, 3))
	metaTitle := truncateStr(cleanTitle+" | Complete Guide", 58)
	descSrc := orDefault(excerpt, orDefault(content, cleanTitle+" - discover comprehensive best practices, architecture tips, and practical examples."))
	metaDesc := truncateStr(stripMarkdown(descSrc), 155)

	jsonLd := map[string]interface{}{
		"@context": "https://schema.org", "@type": "Article",
		"headline": cleanTitle, "description": metaDesc,
		"keywords": derived, "datePublished": time.Now().UTC().Format(time.RFC3339),
	}
	raw, _ := json.MarshalIndent(jsonLd, "", "  ")

	return gin.H{"seo": gin.H{
		"metaTitle": metaTitle, "metaDescription": metaDesc,
		"focusKeyword": derived, "robots": "index, follow",
		"schemaType": "Article", "schemaJsonLd": string(raw),
		"suggestions": []string{
			"Optimal title length maintained within 50-60 chars",
			"Meta description constructed for 150 chars search snippet",
			"Structured Data JSON-LD generated",
		},
	}}
}

func contentFallback(title, genType string) gin.H {
	cleanTitle := title
	derived := firstWords(cleanTitle, 3)
	metaTitle := truncateStr(cleanTitle+" | Complete Guide (2026)", 60)
	metaDescription := truncateStr("Discover key insights, best practices, and expert strategies for "+strings.ToLower(cleanTitle)+" to elevate your digital workflow.", 155)
	excerpt := "Explore comprehensive strategies and practical tips on " + strings.ToLower(cleanTitle) + " to drive measurable outcomes and boost reader engagement."

	draft := fmt.Sprintf(`## Introduction to %s

In today's fast-evolving digital landscape, mastering **%s** has become an essential priority for forward-thinking teams.

### Core Principles & Foundations

1. **User-Centric Architecture**: Prioritize clarity, speed, and seamless experiences.
2. **Actionable Workflows**: Streamline content delivery and collaboration.
3. **Data-Informed Iteration**: Refine your approach based on real signals.

### Practical Implementation Steps

- **Audit Baseline Assets**: Identify bottlenecks before introducing new workflows.
- **Implement Structured Metadata**: Maintain clean taxonomies and rich structured data.
- **Measure & Optimize**: Iterate based on real engagement data.

## Conclusion

By adopting these proven practices for **%s**, your team can deliver experiences that resonate with users.`, cleanTitle, strings.ToLower(cleanTitle), strings.ToLower(cleanTitle))

	words := len(strings.Fields(draft))
	readTime := words / 200
	if readTime < 1 {
		readTime = 1
	}

	jsonLd := map[string]interface{}{
		"@context": "https://schema.org", "@type": "Article",
		"headline": metaTitle, "description": metaDescription,
		"keywords": derived, "datePublished": time.Now().UTC().Format(time.RFC3339),
	}
	raw, _ := json.MarshalIndent(jsonLd, "", "  ")

	return gin.H{
		"success": true, "source": "smart_fallback",
		"title": cleanTitle, "type": orDefault(genType, "all"),
		"data": gin.H{
			"title": cleanTitle, "content": draft, "excerpt": excerpt,
			"seo": gin.H{
				"metaTitle": metaTitle, "metaDescription": metaDescription,
				"focusKeyword": derived, "robots": "index, follow",
				"schemaType": "Article", "schemaJsonLd": string(raw),
			},
			"readTime": readTime,
			"keyTakeaways": []string{
				"Establish a solid architectural foundation tailored to user needs",
				"Focus on continuous optimization and actionable workflows",
				"Ensure clean metadata and structured formatting for maximum reach",
			},
		},
	}
}

func stripMarkdown(s string) string {
	replacer := strings.NewReplacer("\n", " ", "\r", " ", "#", "", "*", "", "`", "")
	return strings.TrimSpace(replacer.Replace(s))
}

func firstWords(s string, n int) string {
	words := strings.Fields(s)
	if len(words) > n {
		words = words[:n]
	}
	return strings.Join(words, " ")
}

func truncateStr(s string, n int) string {
	if len(s) > n {
		return s[:n]
	}
	return s
}

func isTruthy(raw json.RawMessage) bool {
	if len(raw) == 0 {
		return false
	}
	var b bool
	if err := json.Unmarshal(raw, &b); err != nil {
		return false
	}
	return b
}

var _ = middleware.RoleAdmin

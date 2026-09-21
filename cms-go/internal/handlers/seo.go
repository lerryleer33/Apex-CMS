package handlers

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"moderncms/internal/ai"
	"moderncms/internal/store"
)

// Sitemap mirrors GET /api/seo/sitemap.xml.
func (d *Deps) Sitemap(c *gin.Context) {
	baseURL := publicBaseURL(c)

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
	baseURL := publicBaseURL(c)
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

	cfg := d.aiConfig(c.Request.Context())
	if !cfg.Ready() {
		ok(c, seoFallback(body.Title, body.Content, body.Excerpt, body.FocusKeyword), gin.H{"source": "smart_fallback"})
		return
	}

	prompt := fmt.Sprintf(`You are a top-tier technical SEO strategist and digital marketing expert.
Analyze the following article draft:
- Title: %s
- Excerpt: %s
- Category: %s
- Keyword focus: %s
- Content preview: %s

INSTRUCTIONS:
1. Language: Detect the language of the title/content. You MUST generate all text fields (metaTitle, metaDescription, focusKeyword, recommendations) in that EXACT SAME language (e.g. Indonesian for Indonesian input, English for English).
2. metaTitle: Create a punchy, high-CTR, SEO-optimized title (50-60 characters) incorporating the primary keyword.
3. metaDescription: Compelling search snippet (120-155 characters) that maximizes click-through rate.
4. focusKeyword: The highest intent target keyword phrase.
5. schemaType: Appropriate Schema.org type (e.g. "Article", "BlogPosting", "TechArticle").
6. schemaJsonLd: Complete, valid Schema.org JSON-LD object with @context, @type, headline, description, keywords, datePublished.
7. recommendations: 3-4 actionable SEO suggestions.

Return ONLY valid JSON matching this schema:
{"metaTitle":"...","metaDescription":"...","focusKeyword":"...","schemaType":"Article","schemaJsonLd":{},"recommendations":["..."]}`,
		body.Title, orDefault(body.Excerpt, "None"), orDefault(body.Category, "General"),
		orDefault(body.FocusKeyword, "Auto-detect"), truncateStr(body.Content, 2000))

	jsonStr, err := ai.Generate(c.Request.Context(), cfg, prompt)
	if err != nil {
		c.JSON(http.StatusOK, seoFallback(body.Title, body.Content, body.Excerpt, body.FocusKeyword))
		return
	}
	jsonStr = ai.CleanJSON(jsonStr)
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		c.JSON(http.StatusOK, seoFallback(body.Title, body.Content, body.Excerpt, body.FocusKeyword))
		return
	}

	var schemaJsonLdStr string
	if rawLd, ok := parsed["schemaJsonLd"]; ok && rawLd != nil {
		if s, ok := rawLd.(string); ok {
			schemaJsonLdStr = s
		} else {
			if formatted, err := json.MarshalIndent(rawLd, "", "  "); err == nil {
				schemaJsonLdStr = string(formatted)
			}
		}
	}
	if schemaJsonLdStr == "" {
		schemaJsonLdStr = defaultSchemaJsonLd(orDefault(str(parsed["metaTitle"]), body.Title), str(parsed["metaDescription"]), str(parsed["focusKeyword"]))
	}

	ok(c, gin.H{
		"metaTitle":       orDefault(str(parsed["metaTitle"]), body.Title),
		"metaDescription": str(parsed["metaDescription"]),
		"focusKeyword":    str(parsed["focusKeyword"]),
		"robots":          "index, follow",
		"schemaType":      orDefault(str(parsed["schemaType"]), "Article"),
		"schemaJsonLd":    schemaJsonLdStr,
		"suggestions":     parsed["recommendations"],
	}, gin.H{"source": cfg.Provider})
}

// GenerateContent mirrors POST /api/ai/generate-content.
func (d *Deps) GenerateContent(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body struct {
		Title          string `json:"title"`
		CollectionSlug string `json:"collectionSlug"`
		Type           string `json:"type"`
		Tone           string `json:"tone"`
		FocusKeyword   string `json:"focusKeyword"`
		Category       string `json:"category"`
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

	cfg := d.aiConfig(c.Request.Context())
	if !cfg.Ready() {
		c.JSON(http.StatusOK, contentFallback(cleanTitle, body.Type))
		return
	}

	prompt := fmt.Sprintf(`You are a world-class digital editor, senior tech journalist, and SEO strategist.
Create an in-depth, high-value editorial publication based on this brief:
- Title: "%s"
- Collection / Context: %s
- Target Tone: %s
- Category: %s
- Focus Keyword: %s

EDITORIAL REQUIREMENTS:
1. LANGUAGE CONSISTENCY: Detect the primary language of the title. If the title is in Indonesian (Bahasa Indonesia), write the ENTIRE article content, excerpt, metaTitle, metaDescription, and keyTakeaways in natural, polished, articulate Indonesian. If in English, write in English.
2. SUBSTANTIAL CONTENT (Markdown):
   - Comprehensive long-form article draft (~500 - 800 words).
   - Clear editorial structure: engaging introduction, 3-4 structured sections with descriptive subheadings (## and ###), actionable bullet points, practical implementation tips, and a compelling conclusion.
   - Avoid shallow, generic, repetitive filler. Write realistic, domain-specific, authoritative insights.
3. EXCERPT: Concise, punchy summary (110-160 characters) conveying the core essence.
4. SEO METADATA:
   - metaTitle: 50-60 characters, high click-through appeal incorporating the main topic.
   - metaDescription: 120-155 characters highlighting clear benefits for the searcher.
   - focusKeyword: The single most impactful target search query.
5. ESTIMATED READ TIME: Realistic reading time in minutes (integer, typically 4-6).
6. KEY TAKEAWAYS: Array of 3-4 concise, high-value bullet points.

Return ONLY a valid JSON object matching this structure:
{"content":"# ... (full markdown article)","excerpt":"...","metaTitle":"...","metaDescription":"...","focusKeyword":"...","estimatedReadTime":4,"keyTakeaways":["...","...","..."]}`,
		cleanTitle, orDefault(body.CollectionSlug, "articles"), orDefault(body.Tone, "engaging"),
		orDefault(body.Category, "General"), orDefault(body.FocusKeyword, "Auto-detect"))

	jsonStr, err := ai.Generate(c.Request.Context(), cfg, prompt)
	if err != nil {
		fallback := contentFallback(cleanTitle, body.Type)
		fallback["source"] = "fallback_on_error"
		fallback["errorDetails"] = err.Error()
		c.JSON(http.StatusOK, fallback)
		return
	}
	jsonStr = ai.CleanJSON(jsonStr)
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		fallback := contentFallback(cleanTitle, body.Type)
		fallback["source"] = "fallback_on_error"
		fallback["errorDetails"] = "Failed to parse model JSON: " + err.Error()
		c.JSON(http.StatusOK, fallback)
		return
	}

	readTimeVal := parsed["estimatedReadTime"]
	if readTimeVal == nil {
		words := len(strings.Fields(str(parsed["content"])))
		rt := words / 200
		if rt < 1 {
			rt = 1
		}
		readTimeVal = rt
	}

	metaTitle := orDefault(str(parsed["metaTitle"]), cleanTitle)
	metaDesc := str(parsed["metaDescription"])
	focusKw := str(parsed["focusKeyword"])
	schemaLd := defaultSchemaJsonLd(metaTitle, metaDesc, focusKw)

	ok(c, gin.H{
		"title": cleanTitle,
		"type":  orDefault(body.Type, "all"),
		"data": gin.H{
			"title":   cleanTitle,
			"content": str(parsed["content"]),
			"excerpt": str(parsed["excerpt"]),
			"seo": gin.H{
				"metaTitle":       metaTitle,
				"metaDescription": metaDesc,
				"focusKeyword":    focusKw,
				"robots":          "index, follow",
				"schemaType":      "Article",
				"schemaJsonLd":    schemaLd,
			},
			"readTime":     readTimeVal,
			"keyTakeaways": parsed["keyTakeaways"],
		},
	}, gin.H{"source": cfg.Provider})
}

func defaultSchemaJsonLd(title, description, keyword string) string {
	jsonLd := map[string]interface{}{
		"@context": "https://schema.org", "@type": "Article",
		"headline": title, "description": description,
		"keywords": keyword, "datePublished": time.Now().UTC().Format(time.RFC3339),
	}
	raw, _ := json.MarshalIndent(jsonLd, "", "  ")
	return string(raw)
}

func isIndonesian(text string) bool {
	lower := " " + strings.ToLower(text) + " "
	indicators := []string{
		" yang ", " dan ", " di ", " ke ", " dari ", " untuk ", " dengan ",
		" ini ", " itu ", " pada ", " adalah ", " sebagai ", " cara ",
		" panduan ", " tips ", " belajar ", " membuat ", " sistem ", " program ",
		" aplikasi ", " data ", " pengembangan ", " bisnis ", " hasil ", " cek ",
	}
	for _, ind := range indicators {
		if strings.Contains(lower, ind) {
			return true
		}
	}
	return false
}

func seoFallback(title, content, excerpt, keyword string) gin.H {
	cleanTitle := orDefault(strings.TrimSpace(title), "Modern Article")
	derived := orDefault(keyword, firstWords(cleanTitle, 3))
	metaTitle := truncateStr(cleanTitle+" | Complete Guide", 58)
	descSrc := orDefault(excerpt, orDefault(content, cleanTitle+" - discover comprehensive best practices, architecture tips, and practical examples."))
	metaDesc := truncateStr(stripMarkdown(descSrc), 155)

	schemaLd := defaultSchemaJsonLd(cleanTitle, metaDesc, derived)

	return gin.H{"seo": gin.H{
		"metaTitle": metaTitle, "metaDescription": metaDesc,
		"focusKeyword": derived, "robots": "index, follow",
		"schemaType": "Article", "schemaJsonLd": schemaLd,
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

	var metaTitle, metaDescription, excerpt, draft string
	var takeaways []string

	if isIndonesian(cleanTitle) {
		metaTitle = truncateStr(cleanTitle+" | Panduan Lengkap", 60)
		metaDescription = truncateStr("Pelajari panduan lengkap, strategi praktis, dan wawasan mendalam seputar "+strings.ToLower(cleanTitle)+" untuk tim modern.", 155)
		excerpt = "Ulasan komprehensif dan tips implementasi " + strings.ToLower(cleanTitle) + " untuk meningkatkan efisiensi dan hasil kerja."
		draft = fmt.Sprintf(`## Pengantar: %s

Dalam lanskap teknologi dan pengelolaan konten modern yang bergerak cepat, memahami serta menerapkan **%s** merupakan langkah strategis untuk mencapai efisiensi optimal.

### Prinsip Utama & Fondasi
1. **Pendekatan Berorientasi Pengguna**: Setiap alur kerja harus mengedepankan kecepatan, kemudahan akses, dan kejelasan informasi.
2. **Standardisasi Alur Kerja**: Menyusun struktur data dan dokumentasi yang konsisten untuk mempermudah kolaborasi.
3. **Optimasi Berkelanjutan**: Menganalisis metrik nyata secara berkala untuk menyempurnakan performa.

### Langkah Implementasi Praktis
- **Evaluasi Kebutuhan Awal**: Petakan titik kendala utama sebelum mengadopsi perubahan baru.
- **Terapkan Struktur Terukur**: Manfaatkan format data terstandar dan metadata yang rapi.
- **Validasi & Uji Coba**: Lakukan verifikasi menyeluruh untuk memastikan keandalan sistem.

## Kesimpulan
Melalui penerapan langkah terstruktur pada **%s**, tim Anda dapat menghasilkan solusi yang tangguh, terukur, dan bernilai jangka panjang.`, cleanTitle, cleanTitle, cleanTitle)
		takeaways = []string{
			"Pondasi arsitektur yang kuat dan berorientasi pengguna",
			"Standardisasi langkah kerja untuk meminimalisir kesalahan",
			"Evaluasi dan optimasi berkala berbasis data nyata",
		}
	} else {
		metaTitle = truncateStr(cleanTitle+" | Complete Guide", 60)
		metaDescription = truncateStr("Discover key insights, best practices, and expert strategies for "+strings.ToLower(cleanTitle)+" to elevate your digital workflow.", 155)
		excerpt = "Explore comprehensive strategies and practical tips on " + strings.ToLower(cleanTitle) + " to drive measurable outcomes and boost reader engagement."
		draft = fmt.Sprintf(`## Introduction to %s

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
		takeaways = []string{
			"Establish a solid architectural foundation tailored to user needs",
			"Focus on continuous optimization and actionable workflows",
			"Ensure clean metadata and structured formatting for maximum reach",
		}
	}

	words := len(strings.Fields(draft))
	readTime := words / 200
	if readTime < 1 {
		readTime = 1
	}

	schemaLd := defaultSchemaJsonLd(metaTitle, metaDescription, derived)

	return gin.H{
		"success": true, "source": "smart_fallback",
		"title": cleanTitle, "type": orDefault(genType, "all"),
		"data": gin.H{
			"title": cleanTitle, "content": draft, "excerpt": excerpt,
			"seo": gin.H{
				"metaTitle": metaTitle, "metaDescription": metaDescription,
				"focusKeyword": derived, "robots": "index, follow",
				"schemaType": "Article", "schemaJsonLd": schemaLd,
			},
			"readTime":     readTime,
			"keyTakeaways": takeaways,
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

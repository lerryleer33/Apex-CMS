package handlers

import (
	"encoding/json"
	"encoding/xml"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"

	"moderncms/internal/ai"
	"moderncms/internal/auth"
	"moderncms/internal/store"
)

// Why a request was answered locally instead of by a model. The distinction is
// the point: "the AI is not switched on" and "the AI refused" are different
// problems, and only one of them is fixed in Settings. Collapsing them into a
// single "fallback" leaves an operator staring at text they think is a bad
// answer when the model was never asked.
// keywordLine renders the focus-keyword brief line. An empty keyword used to
// be sent as the literal words "Auto-detect", which models read as the topic
// itself — every generated article was about auto-detection. Empty now means
// the line is absent and the model derives the keyword from the title.
func keywordLine(keyword string) string {
	if strings.TrimSpace(keyword) == "" {
		return ""
	}
	return "- Focus Keyword: " + strings.TrimSpace(keyword) + "\n"
}

const (
	reasonNotConfigured   = "not_configured"
	reasonProviderError   = "provider_error"
	reasonInvalidResponse = "invalid_response"
)

// withNotice annotates a locally produced answer with why it is local, which
// provider would have answered instead, and — when the provider refused — its
// own words. Both shapes of response go through here: the flat ones
// (generate-content) and the meta block of the ok() envelope (seo-optimize,
// alt-text), so the field names are the same wherever a client looks for them.
func withNotice(payload gin.H, source, reason, provider, detail string) gin.H {
	payload["source"] = source
	payload["reason"] = reason
	payload["provider"] = provider
	if detail != "" {
		payload["detail"] = detail
	}
	return payload
}

// sitemapWorkspace resolves which tenant a public SEO request is for.
// Crawlers carry no token, so a tenant names its workspace explicitly:
// /api/seo/sitemap.xml?workspace=ws_<id>. Without the parameter the
// request keeps its ambient workspace — the signed-in user's own, or
// "default" for anonymous traffic, as before. Only published,
// indexable URLs are listed either way, so naming a workspace reveals
// nothing that tenant's public content API does not already serve.
func (d *Deps) sitemapWorkspace(c *gin.Context) (string, bool) {
	ws := strings.TrimSpace(c.Query("workspace"))
	if ws == "" {
		return auth.WorkspaceFromContext(c.Request.Context()), true
	}
	exists, err := d.Queries.WorkspaceExists(c.Request.Context(), ws)
	if err != nil || !exists {
		fail(c, http.StatusNotFound, "Workspace not found")
		return "", false
	}
	return ws, true
}

// Sitemap mirrors GET /api/seo/sitemap.xml.
func (d *Deps) Sitemap(c *gin.Context) {
	baseURL := publicBaseURL(c)
	ws, okWs := d.sitemapWorkspace(c)
	if !okWs {
		return
	}

	var urls strings.Builder
	items, err := d.Queries.ListAllContent(auth.WithWorkspace(c.Request.Context(), ws))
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
		loc := strings.TrimSpace(item.SEO.CanonicalURL)
		if loc != "" && !strings.HasPrefix(loc, "http://") && !strings.HasPrefix(loc, "https://") {
			loc = "" // a canonical is an absolute URL or it is not one
		}
		if loc == "" {
			loc = fmt.Sprintf("%s/%s/%s", baseURL, item.CollectionSlug, item.Slug)
		}
		// Everything interpolated into the XML is escaped: a canonical
		// URL containing </loc><url>… used to inject arbitrary sitemap
		// entries (or break the document for every crawler).
		loc = xmlEscape(loc)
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
%s</urlset>`, xmlEscape(baseURL), time.Now().UTC().Format("2006-01-02"), urls.String())

	c.Header("Content-Type", "application/xml")
	c.String(http.StatusOK, sitemap)
}

// xmlEscape escapes a string for XML text content.
func xmlEscape(s string) string {
	var b strings.Builder
	_ = xml.EscapeText(&b, []byte(s))
	return b.String()
}

// Robots mirrors GET /api/seo/robots.txt. A tenant's robots.txt points
// at its own sitemap: /api/seo/robots.txt?workspace=ws_<id>.
func (d *Deps) Robots(c *gin.Context) {
	baseURL := publicBaseURL(c)
	ws, okWs := d.sitemapWorkspace(c)
	if !okWs {
		return
	}
	sitemapURL := baseURL + "/api/seo/sitemap.xml"
	if ws != auth.DefaultWorkspaceID {
		sitemapURL += "?workspace=" + ws
	}
	c.Header("Content-Type", "text/plain")
	c.String(http.StatusOK, fmt.Sprintf(`User-agent: *
Allow: /
Allow: /api/seo/
Disallow: /admin
Disallow: /api/

Sitemap: %s
`, sitemapURL))
}

type seoOptimizeBody struct {
	Title        string `json:"title"`
	Content      string `json:"content"`
	Excerpt      string `json:"excerpt"`
	Category     string `json:"category"`
	FocusKeyword string `json:"focusKeyword"`
}

// SEOOptimize mirrors POST /api/ai/seo-optimize.
//
// The provider call is wrapped in writeSlowJSON: everything the caller can get
// wrong (role, body) is answered before the wait starts, and the wait itself is
// kept visible so no proxy in the path mistakes silence for a dead origin.
func (d *Deps) SEOOptimize(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body seoOptimizeBody
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	writeSlowJSON(c, func() (int, gin.H) { return d.seoOptimizeResult(c, body) })
}

func (d *Deps) seoOptimizeResult(c *gin.Context, body seoOptimizeBody) (int, gin.H) {
	state := d.resolveAI(c.Request.Context())
	if !state.Ready() {
		return http.StatusOK, okBody(seoFallback(body.Title, body.Content, body.Excerpt, body.FocusKeyword),
			withNotice(gin.H{}, "smart_fallback", reasonNotConfigured, state.Config.Provider, state.Remedy()))
	}
	cfg := state.Config

	prompt := fmt.Sprintf(`You are a top-tier technical SEO strategist and digital marketing expert.
Analyze the following article draft:
- Title: %s
- Excerpt: %s
- Category: %s
%s- Content preview: %s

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
		keywordLine(body.FocusKeyword), truncateStr(body.Content, 2000))

	jsonStr, err := ai.Generate(c.Request.Context(), cfg, prompt)
	if err != nil {
		log.Printf("[ai] seo-optimize via %s failed: %v", cfg.Provider, err)
		return http.StatusOK, okBody(seoFallback(body.Title, body.Content, body.Excerpt, body.FocusKeyword),
			withNotice(gin.H{}, "smart_fallback", reasonProviderError, cfg.Provider, err.Error()))
	}
	jsonStr = ai.CleanJSON(jsonStr)
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		log.Printf("[ai] seo-optimize via %s returned invalid JSON: %v", cfg.Provider, err)
		return http.StatusOK, okBody(seoFallback(body.Title, body.Content, body.Excerpt, body.FocusKeyword),
			withNotice(gin.H{}, "smart_fallback", reasonInvalidResponse, cfg.Provider, invalidJSONDetail(jsonStr, err)))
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

	// The metadata is one named object, and it is named the same way whether a
	// model answered or the local generator did. Two shapes for one endpoint is
	// how the studio ended up applying nothing: it reads data.seo.*, which every
	// fallback provided and the provider's answer did not — so a working model
	// looked like a button that did nothing.
	return http.StatusOK, okBody(gin.H{"seo": gin.H{
		"metaTitle":       orDefault(str(parsed["metaTitle"]), body.Title),
		"metaDescription": str(parsed["metaDescription"]),
		"focusKeyword":    str(parsed["focusKeyword"]),
		"robots":          "index, follow",
		"schemaType":      orDefault(str(parsed["schemaType"]), "Article"),
		"schemaJsonLd":    schemaJsonLdStr,
		"suggestions":     parsed["recommendations"],
	}}, gin.H{"source": cfg.Provider})
}

type generateContentBody struct {
	Title          string `json:"title"`
	CollectionSlug string `json:"collectionSlug"`
	Type           string `json:"type"`
	Tone           string `json:"tone"`
	FocusKeyword   string `json:"focusKeyword"`
	Category       string `json:"category"`
	// Fields are the collection's own text-like fields beyond the standard
	// content/excerpt pair (a case study's challenge/approach/result). AI All
	// used to leave them empty because the model was never told they exist.
	Fields []struct {
		Key     string   `json:"key"`
		Name    string   `json:"name"`
		Type    string   `json:"type"`
		Help    string   `json:"helpText"`
		Options []string `json:"options"`
	} `json:"fields"`
}

// fieldsBrief renders the extra-fields instruction and the JSON keys the
// model must answer with, or empty strings when the collection has none.
func fieldsBrief(body generateContentBody) (instruction, schemaKeys string) {
	var lines []string
	var keys []string
	for _, f := range body.Fields {
		key := strings.TrimSpace(f.Key)
		if key == "" || len(keys) >= 20 {
			continue
		}
		label := orDefault(strings.TrimSpace(f.Name), key)
		detail := f.Type
		if len(f.Options) > 0 {
			detail += ", one of: " + strings.Join(f.Options, " | ")
		}
		if strings.TrimSpace(f.Help) != "" {
			detail += "; " + strings.TrimSpace(f.Help)
		}
		lines = append(lines, fmt.Sprintf("   - %q (%s, %s)", key, label, detail))
		keys = append(keys, fmt.Sprintf("%q:\"...\"", key))
	}
	if len(keys) == 0 {
		return "", ""
	}
	instruction = "\n7. COLLECTION FIELDS: Also write a value for each of these fields of this collection, in the same language, specific to the title — a short paragraph for textarea/markdown fields, one line for text fields, exactly one of the listed options for select fields, and a JSON array of 3-8 short strings for json array fields:\n" +
		strings.Join(lines, "\n")
	schemaKeys = `,"fields":{` + strings.Join(keys, ",") + "}"
	return instruction, schemaKeys
}

// GenerateContent mirrors POST /api/ai/generate-content.
//
// This is the longest request in the product — a full draft takes about half a
// minute, and a slower model longer — so it is the one that most needs the wait
// kept visible to whatever proxy sits in front (see writeSlowJSON).
func (d *Deps) GenerateContent(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	var body generateContentBody
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(body.Title) == "" {
		fail(c, http.StatusBadRequest, "A content title or topic is required for AI generation.")
		return
	}
	writeSlowJSON(c, func() (int, gin.H) { return d.generateContentResult(c, body) })
}

func (d *Deps) generateContentResult(c *gin.Context, body generateContentBody) (int, gin.H) {
	cleanTitle := strings.TrimSpace(body.Title)

	state := d.resolveAI(c.Request.Context())
	if !state.Ready() {
		// The brief is not the problem and neither is the model: nothing here can
		// reach one. resolveAI knows which reason it is — no key stored, a key
		// sealed under a rotated secret, a provider this server does not know — so
		// the answer says which, instead of leaving a local draft to be mistaken
		// for a bad one.
		return http.StatusOK, okBody(contentFallback(cleanTitle, body.Type),
			withNotice(gin.H{}, "smart_fallback", reasonNotConfigured, state.Config.Provider, state.Remedy()))
	}
	cfg := state.Config
	fieldsInstruction, fieldsSchema := fieldsBrief(body)

	prompt := fmt.Sprintf(`You are a world-class digital editor, senior tech journalist, and SEO strategist.
Create an in-depth, high-value editorial publication based on this brief:
- Title: "%s"
- Collection / Context: %s
- Target Tone: %s
- Category: %s
%s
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
6. KEY TAKEAWAYS: Array of 3-4 concise, high-value bullet points.%s

Return ONLY a valid JSON object matching this structure:
{"content":"# ... (full markdown article)","excerpt":"...","metaTitle":"...","metaDescription":"...","focusKeyword":"...","estimatedReadTime":4,"keyTakeaways":["...","...","..."]%s}`,
		cleanTitle, orDefault(body.CollectionSlug, "articles"), orDefault(body.Tone, "engaging"),
		orDefault(body.Category, "General"), keywordLine(body.FocusKeyword), fieldsInstruction, fieldsSchema)

	jsonStr, err := ai.Generate(c.Request.Context(), cfg, prompt)
	if err != nil {
		// The provider's own words go to both places that matter: the log, where
		// an operator can find them after the fact, and the response, where the
		// person who clicked Generate can act on them right away.
		log.Printf("[ai] generate-content via %s failed: %v", cfg.Provider, err)
		return http.StatusOK, okBody(contentFallback(cleanTitle, body.Type),
			withNotice(gin.H{}, "smart_fallback", reasonProviderError, cfg.Provider, err.Error()))
	}
	jsonStr = ai.CleanJSON(jsonStr)
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil {
		log.Printf("[ai] generate-content via %s returned invalid JSON: %v", cfg.Provider, err)
		return http.StatusOK, okBody(contentFallback(cleanTitle, body.Type),
			withNotice(gin.H{}, "smart_fallback", reasonInvalidResponse, cfg.Provider, invalidJSONDetail(jsonStr, err)))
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

	return http.StatusOK, okBody(gin.H{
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
		"fields":       parsedFields(parsed, body),
	}, gin.H{
		"source": cfg.Provider,
		"title":  cleanTitle,
		"type":   orDefault(body.Type, "all"),
	})
}

// parsedFields keeps only the field keys the brief asked for, as strings, so
// a model inventing extra keys cannot write into fields nobody requested.
func parsedFields(parsed map[string]interface{}, body generateContentBody) gin.H {
	out := gin.H{}
	raw, _ := parsed["fields"].(map[string]interface{})
	for _, f := range body.Fields {
		if v := strings.TrimSpace(str(raw[f.Key])); v != "" {
			out[f.Key] = v
			continue
		}
		// Tag fields answer with a real JSON array; carry it as its JSON
		// text so the field map stays string-valued end to end.
		if arr, ok := raw[f.Key].([]interface{}); ok && len(arr) > 0 {
			if encoded, err := json.Marshal(arr); err == nil {
				out[f.Key] = string(encoded)
			}
		}
	}
	return out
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

// Language detection for the local fallback, which is the only writer here that
// has to decide a brief's language for itself — a model is told to answer in the
// language of the brief and does. It once decided badly: matching space-padded
// phrases against the title meant a two-word Indonesian brief like "tutorial
// golang pemula" matched nothing and produced an English article. A wrong guess
// here does not look like a bug; it looks like a bad model.
//
// So the decision is scored, not matched: markers for both languages are counted
// and the winner takes it. Both lists deliberately exclude the vocabulary the
// languages share, which is most of what a title is made of ("data", "program",
// "tips", "tutorial"), because those words carry no information about language.
func isIndonesian(text string) bool {
	indonesian, english := 0, 0
	for _, word := range words(text) {
		switch {
		case indonesianMarkers[word]:
			indonesian += 3
		case englishMarkers[word]:
			english += 3
		}
		if indonesianAffix(word) {
			indonesian++
		}
	}
	return indonesian > english
}

// words lowercases text and splits it on everything that is not a letter or a
// digit, so "pemula", "pemula," and "Pemula." all score the same.
func words(text string) []string {
	return strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	})
}

// indonesianAffix reports whether a word carries a mark English does not have:
// the possessive -nya, the particles -lah/-kah, the -itas/-isasi nominals English
// spells -ity/-isation, and verb prefixes no English word begins with. Affixes
// are worth one point each, so they tip a close call without outvoting real
// vocabulary.
func indonesianAffix(word string) bool {
	last := len(word)
	switch {
	case last >= 6 && strings.HasSuffix(word, "nya"):
		return true
	case last >= 6 && (strings.HasSuffix(word, "lah") || strings.HasSuffix(word, "kah")):
		return true
	case last >= 7 && strings.HasSuffix(word, "itas"):
		return true
	case last >= 8 && strings.HasSuffix(word, "isasi"):
		return true
	case last >= 6 && (strings.HasPrefix(word, "meng") || strings.HasPrefix(word, "meny") ||
		strings.HasPrefix(word, "memp") || strings.HasPrefix(word, "peng") || strings.HasPrefix(word, "peny")):
		return true
	}
	return false
}

func setOf(words ...string) map[string]bool {
	set := make(map[string]bool, len(words))
	for _, w := range words {
		set[w] = true
	}
	return set
}

// indonesianMarkers are function words and topic words that are unambiguously
// Indonesian. "pemula" is here because the failure that prompted this list was
// an Indonesian brief that contained no other Indonesian word.
var indonesianMarkers = setOf(
	"yang", "dan", "untuk", "dengan", "dari", "tidak", "adalah", "akan", "bisa",
	"atau", "pada", "ini", "itu", "cara", "sebagai", "agar", "supaya",
	"karena", "juga", "sudah", "belum", "lebih", "para", "serta", "tentang",
	"setiap", "melalui", "dalam", "tanpa", "antara", "bagaimana", "kenapa",
	"panduan", "pemula", "belajar", "membuat", "dasar", "lengkap", "mudah",
	"cepat", "gratis", "harga", "toko", "layanan", "jasa", "sekolah",
	"kampus", "mahasiswa", "guru", "usaha", "keuangan", "kesehatan", "makanan",
	"resep", "wisata", "tempat", "alamat", "latihan", "contoh", "soal", "ujian",
	"kelas", "kursus", "aplikasi", "situs", "halaman", "berita", "artikel",
	"langkah", "tahap", "jenis", "macam", "manfaat", "penyebab", "akibat",
	"syarat", "ketentuan", "sistem", "strategi", "konten", "ulasan",
	"pengertian", "perbedaan", "sejarah", "kelebihan", "kekurangan",
	"rekomendasi", "ringkasan", "penjelasan", "penerapan", "pengembangan",
)

// englishMarkers are the mirror image: function words, question words and title
// particles an Indonesian brief is very unlikely to contain.
var englishMarkers = setOf(
	"the", "a", "an", "of", "for", "with", "and", "how", "what", "why",
	"best", "guide", "complete", "getting", "started", "vs", "in", "to", "on",
	"at", "from", "your", "you", "beginner", "beginners", "template", "sample",
	"example", "free", "new", "top", "review", "using", "build", "setup",
	"install", "deploy", "introduction", "ultimate", "explained", "everything",
	"about", "step", "steps", "tricks", "learn", "explore",
)

func seoFallback(title, content, excerpt, keyword string) gin.H {
	cleanTitle := orDefault(strings.TrimSpace(title), "Modern Article")
	derived := orDefault(keyword, firstWords(cleanTitle, 3))

	// The metadata follows the language of the brief, for the same reason the
	// draft does: an English "Complete Guide" suffix on an Indonesian title is
	// exactly the detail that makes a working deployment look broken.
	suffix := " | Complete Guide"
	built := cleanTitle + " - discover comprehensive best practices, architecture tips, and practical examples."
	suggestions := []string{
		"Optimal title length maintained within 50-60 chars",
		"Meta description constructed for 150 chars search snippet",
		"Structured Data JSON-LD generated",
	}
	if isIndonesian(cleanTitle + " " + excerpt + " " + content) {
		suffix = " | Panduan Lengkap"
		built = cleanTitle + " - pahami praktik terbaik, arsitektur, dan contoh penerapannya secara ringkas."
		suggestions = []string{
			"Panjang judul tetap dalam 50-60 karakter",
			"Meta description disusun untuk cuplikan pencarian sekitar 150 karakter",
			"Structured Data JSON-LD sudah dibuat",
		}
	}

	metaTitle := truncateStr(cleanTitle+suffix, 58)
	descSrc := orDefault(excerpt, orDefault(content, built))
	metaDesc := truncateStr(stripMarkdown(descSrc), 155)

	schemaLd := defaultSchemaJsonLd(cleanTitle, metaDesc, derived)

	return gin.H{"seo": gin.H{
		"metaTitle": metaTitle, "metaDescription": metaDesc,
		"focusKeyword": derived, "robots": "index, follow",
		"schemaType": "Article", "schemaJsonLd": schemaLd,
		"suggestions": suggestions,
	}}
}

// invalidJSONDetail reports a model that answered with something other than the
// JSON object it was asked for, quoting what it actually said. The message it
// replaces — "Failed to parse model JSON" — named the symptom and hid the cause,
// which is the difference between a model that wrapped its answer in a code
// fence and one that refused the prompt outright.
func invalidJSONDetail(raw string, err error) string {
	said := strings.TrimSpace(strings.Join(strings.Fields(raw), " "))
	if said == "" {
		return "the model answered with an empty body: " + err.Error()
	}
	return "the model did not answer with JSON (" + err.Error() + "); it said: " + truncateStr(said, 400)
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
		// The draft is a scaffold, not an article: without a provider there is no
		// domain knowledge to draw on, so it says plainly what a first draft has
		// to establish instead of impersonating an expert who did not show up.
		draft = fmt.Sprintf(`## Mengenal %s

Sebelum masuk ke langkah teknis, sepakati dulu apa yang ingin dicapai. Tanpa itu, %s mudah berubah menjadi daftar pekerjaan yang tidak ada habisnya.

### Yang perlu disepakati lebih dulu
- **Tujuan**: tuliskan satu hasil yang ingin dicapai, bukan aktivitas yang ingin dilakukan.
- **Batasan**: catat waktu, biaya, dan orang yang benar-benar tersedia.
- **Ukuran**: pilih satu angka yang akan menunjukkan apakah upaya ini berhasil.

### Langkah praktis
1. Rangkum kondisi saat ini dalam satu paragraf, tanpa menambal kekurangannya.
2. Pilih satu perubahan kecil yang bisa dicoba dalam sepekan.
3. Jalankan, catat hasilnya, lalu putuskan: lanjut, ubah, atau hentikan.

### Yang sering terlewat
- Terlalu lama mengumpulkan referensi tanpa pernah memulai.
- Mengukur hal yang mudah ketimbang hal yang penting.
- Berhenti setelah percobaan pertama tidak berjalan mulus.

## Kesimpulan
Mulai dari lingkup terkecil yang masih berguna. Buktikan %s berjalan, lalu kembangkan dari sana.`, cleanTitle, strings.ToLower(cleanTitle), strings.ToLower(cleanTitle))
		takeaways = []string{
			"Sepakati tujuan dan ukurannya sebelum memulai",
			"Uji satu perubahan kecil lebih dulu, lalu evaluasi hasilnya",
			"Catat apa yang berjalan dan apa yang tidak, agar keputusan berikutnya berbasis bukti",
		}
	} else {
		metaTitle = truncateStr(cleanTitle+" | Complete Guide", 60)
		metaDescription = truncateStr("Discover key insights, best practices, and expert strategies for "+strings.ToLower(cleanTitle)+" to elevate your digital workflow.", 155)
		excerpt = "Explore comprehensive strategies and practical tips on " + strings.ToLower(cleanTitle) + " to drive measurable outcomes and boost reader engagement."
		draft = fmt.Sprintf(`## Understanding %s

Before the technical steps, agree on what this is meant to achieve. Without that, %s tends to turn into a list of tasks with no end.

### What to settle first
- **Goal**: write the one result you want, not the activity you plan to do.
- **Constraints**: record the time, budget and people actually available.
- **Measure**: pick one number that will show whether this worked.

### Practical steps
1. Summarise the current situation in a paragraph, without smoothing over the gaps.
2. Choose one small change you can test within a week.
3. Run it, record what happened, then decide: continue, adjust, or stop.

### Commonly missed
- Collecting references for so long that nothing gets started.
- Measuring what is easy rather than what matters.
- Stopping after the first attempt did not go smoothly.

## Conclusion
Start with the smallest scope that is still useful. Prove that %s works, then build on that.`, cleanTitle, strings.ToLower(cleanTitle), strings.ToLower(cleanTitle))
		takeaways = []string{
			"Agree the goal and how it will be measured before starting",
			"Test one small change first, then review what it changed",
			"Record what worked and what did not, so the next decision rests on evidence",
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

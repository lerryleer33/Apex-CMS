package handlers

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strings"

	"github.com/gin-gonic/gin"

	"moderncms/internal/ai"
)

type translateBody struct {
	// Texts maps a field key to the text to translate. Keys come back
	// unchanged so the editor can apply each result to its field.
	Texts      map[string]string `json:"texts"`
	TargetLang string            `json:"targetLang"` // "en" | "id"
}

// TranslateContent mirrors POST /api/ai/translate. One provider call for
// the whole item keeps terminology consistent across fields, and markdown
// structure, URLs and code survive because the prompt forbids touching
// them. There is no rule-based fallback worth pretending with: without a
// provider the endpoint says so plainly.
func (d *Deps) TranslateContent(c *gin.Context) {
	if blocked := requireWrite(c); blocked {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 128<<10)
	var body translateBody
	if err := c.ShouldBindJSON(&body); err != nil {
		fail(c, http.StatusBadRequest, err.Error())
		return
	}
	writeSlowJSON(c, func() (int, gin.H) { return d.translateResult(c, body) })
}

func (d *Deps) translateResult(c *gin.Context, body translateBody) (int, gin.H) {
	lang := strings.ToLower(strings.TrimSpace(body.TargetLang))
	if lang != "en" && lang != "id" {
		return http.StatusBadRequest, gin.H{"success": false, "error": "targetLang must be en or id"}
	}
	texts := map[string]string{}
	total := 0
	for key, text := range body.Texts {
		if strings.TrimSpace(text) == "" {
			continue
		}
		texts[key] = text
		total += len(text)
	}
	if len(texts) == 0 {
		return http.StatusBadRequest, gin.H{"success": false, "error": "no text to translate"}
	}
	if len(texts) > 30 || total > 60000 {
		return http.StatusBadRequest, gin.H{"success": false, "error": "too much text in one translate request"}
	}

	state := d.resolveAI(c.Request.Context())
	if !state.Ready() {
		return http.StatusServiceUnavailable, gin.H{
			"success": false,
			"error":   "AI provider is not configured, so translation is unavailable. " + state.Remedy(),
		}
	}
	cfg := state.Config

	keys := make([]string, 0, len(texts))
	for key := range texts {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	source, _ := json.Marshal(texts)
	langName := map[string]string{"en": "English", "id": "Bahasa Indonesia"}[lang]
	prompt := fmt.Sprintf(`You are a professional translator for a CMS. Translate every value in the JSON object below into %s.

RULES:
1. Return ONLY a JSON object with exactly the same keys: %s
2. Preserve markdown structure exactly: headings, lists, bold/italic, links, images, code blocks, tables.
3. Never translate URLs, code, file names, brand names, or product names.
4. Keep the tone and register of the original. Natural, publishable %s, not word-for-word.
5. If a value is already in %s, return it unchanged.

JSON:
%s`, langName, strings.Join(keys, ", "), langName, langName, string(source))

	jsonStr, err := ai.Generate(c.Request.Context(), cfg, prompt)
	if err != nil {
		log.Printf("[ai] translate via %s failed: %v", cfg.Provider, err)
		return http.StatusBadGateway, gin.H{"success": false, "error": "translation provider failed: " + err.Error()}
	}
	var parsed map[string]interface{}
	if err := json.Unmarshal([]byte(ai.CleanJSON(jsonStr)), &parsed); err != nil {
		return http.StatusBadGateway, gin.H{"success": false, "error": "translation provider returned invalid JSON"}
	}
	translated := gin.H{}
	for key := range texts {
		if value := str(parsed[key]); strings.TrimSpace(value) != "" {
			translated[key] = value
		}
	}
	if len(translated) == 0 {
		return http.StatusBadGateway, gin.H{"success": false, "error": "translation provider returned no usable fields"}
	}
	return http.StatusOK, okBody(gin.H{"texts": translated, "targetLang": lang}, gin.H{"source": cfg.Provider})
}

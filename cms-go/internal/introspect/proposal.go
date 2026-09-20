package introspect

import (
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"sort"
	"strings"
	"time"
)

// maxFieldsPerCollection keeps a generated schema reviewable; the review step
// exists precisely because a proposal is a starting point, not a verdict.
const maxFieldsPerCollection = 16

// Field mirrors the CMS field shape (store.FieldDefinition) so a proposal can
// be posted straight to POST /api/collections without translation.
type Field struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Key          string   `json:"key"`
	Type         string   `json:"type"`
	Required     bool     `json:"required,omitempty"`
	IsTitleField bool     `json:"isTitleField,omitempty"`
	HelpText     string   `json:"helpText,omitempty"`
	Options      []string `json:"options,omitempty"`
	Confidence   float64  `json:"confidence"`
	Evidence     []string `json:"evidence,omitempty"`
}

// SeedItem is a draft item lifted from a real page, so an imported collection
// is not empty. It mirrors the seedItems accepted by POST /api/collections.
type SeedItem struct {
	Slug           string                     `json:"slug"`
	Status         string                     `json:"status"`
	Data           map[string]json.RawMessage `json:"data"`
	Source         string                     `json:"source,omitempty"`
	CollectionSlug string                     `json:"collectionSlug,omitempty"`
}

// Collection is one proposed collection.
type Collection struct {
	Slug        string     `json:"slug"`
	Name        string     `json:"name"`
	Description string     `json:"description"`
	Icon        string     `json:"icon"`
	Confidence  float64    `json:"confidence"`
	Evidence    []string   `json:"evidence,omitempty"`
	Fields      []Field    `json:"fields"`
	SeedItems   []SeedItem `json:"seedItems,omitempty"`
}

// Proposal is what the scanner returns: a reviewable schema, never applied.
type Proposal struct {
	SourceURL      string       `json:"sourceUrl"`
	FinalURL       string       `json:"finalUrl,omitempty"`
	FetchedAt      time.Time    `json:"fetchedAt"`
	DurationMs     int64        `json:"durationMs"`
	Framework      string       `json:"framework,omitempty"`
	SiteTitle      string       `json:"siteTitle,omitempty"`
	Strategy       string       `json:"strategy"`
	Collections    []Collection `json:"collections"`
	Signals        []Signal     `json:"signals"`
	Warnings       []string     `json:"warnings"`
	AIRefined      bool         `json:"aiRefined,omitempty"`
	PagesFetched   int          `json:"pagesFetched"`
	BundlesFetched int          `json:"bundlesFetched"`
}

// collectionNames are the display names that read better than a bare title
// case of the slug ("blog-posts" → "Blog Posts" is fine, "faq" is not).
var collectionNames = map[string]string{
	"blog": "Blog Posts", "blogs": "Blog Posts", "blog-posts": "Blog Posts",
	"posts": "Posts", "articles": "Articles", "news": "News", "stories": "Stories",
	"products": "Products", "shop": "Products", "store": "Products",
	"docs": "Docs", "documentation": "Docs", "guides": "Guides",
	"events": "Events", "jobs": "Jobs", "careers": "Jobs",
	"team": "Team", "authors": "Authors", "people": "People",
	"testimonials": "Testimonials", "reviews": "Reviews", "faq": "FAQ", "faqs": "FAQ",
	"services": "Services", "projects": "Projects", "work": "Case Studies",
	"courses": "Courses", "recipes": "Recipes", "menus": "Menu",
	"categories": "Categories", "tags": "Tags", "pages": "Pages",
}

// collectionIcons picks a Lucide icon name already used by the CMS UI.
func collectionIcons(slug string) string {
	switch {
	case hasAny(slug, "product", "shop", "store", "price", "menu"):
		return "ShoppingBag"
	case hasAny(slug, "blog", "post", "article", "news", "stor", "magazine"):
		return "PenTool"
	case hasAny(slug, "doc", "guide", "wiki", "manual", "note"):
		return "BookOpen"
	case hasAny(slug, "event", "calendar", "schedule", "webinar"):
		return "Calendar"
	case hasAny(slug, "job", "career", "vacanc", "position"):
		return "Briefcase"
	case hasAny(slug, "testimonial", "review", "quote", "comment", "message"):
		return "MessageSquare"
	case hasAny(slug, "faq", "question", "support", "help"):
		return "HelpCircle"
	case hasAny(slug, "team", "author", "people", "user", "staff", "member"):
		return "Users"
	case hasAny(slug, "categor", "tag", "taxonom", "topic"):
		return "Tag"
	case hasAny(slug, "page", "section"):
		return "FileText"
	default:
		return "Database"
	}
}

func hasAny(s string, needles ...string) bool {
	for _, n := range needles {
		if strings.Contains(s, n) {
			return true
		}
	}
	return false
}

// BuildProposal turns harvested signals into the reviewable proposal.
func BuildProposal(h *harvest, started time.Time) *Proposal {
	p := &Proposal{
		SourceURL:      h.baseURL,
		FinalURL:       h.baseURL,
		FetchedAt:      started.UTC(),
		DurationMs:     time.Since(started).Milliseconds(),
		Framework:      h.framework,
		SiteTitle:      h.title,
		Strategy:       strategyFor(h),
		Signals:        h.signals,
		Warnings:       h.warnings,
		PagesFetched:   h.pagesFetched,
		BundlesFetched: h.bundlesFetched,
	}
	if p.Signals == nil {
		p.Signals = []Signal{}
	}
	if p.Warnings == nil {
		p.Warnings = []string{}
	}

	for _, slug := range rankCollections(h) {
		p.Collections = append(p.Collections, buildCollection(h, h.apiCollections[slug]))
	}
	// Every list in this payload is an array, never null: a nil slice marshals to
	// `null`, and a client reading `.collections.length` would crash on exactly
	// the scan that found nothing — leaving the screen blank instead of saying so.
	if p.Collections == nil {
		p.Collections = []Collection{}
	}

	if len(p.Collections) == 0 {
		p.Warnings = append(p.Warnings,
			"No collection could be inferred: the site exposes neither /api/content/* calls in its bundle nor page families in a sitemap. Add a collection by hand, or point the scanner at a page that lists content.")
	}
	if h.bundleHasAPI && len(h.apiCollections) == 0 {
		p.Warnings = append(p.Warnings, "The bundle calls /api/content but the collection name could not be read from it.")
	}
	return p
}

func strategyFor(h *harvest) string {
	var parts []string
	if h.bundleHasAPI {
		parts = append(parts, "app bundle API calls")
	} else if len(h.fields) > 0 {
		parts = append(parts, "app bundle vocabulary")
	}
	if len(h.sitemapURLs) > 0 {
		parts = append(parts, fmt.Sprintf("sitemap (%d URLs)", len(h.sitemapURLs)))
	}
	if len(h.samples) > 0 {
		parts = append(parts, fmt.Sprintf("%d sample page(s)", len(h.samples)))
	}
	if len(h.jsonLD) > 0 {
		parts = append(parts, "JSON-LD")
	}
	if h.ogImage != "" || h.description != "" {
		parts = append(parts, "HTML head metadata")
	}
	if len(parts) == 0 {
		return "HTML head only"
	}
	return strings.Join(parts, " + ")
}

func rankCollections(h *harvest) []string {
	slugs := make([]string, 0, len(h.apiCollections))
	for slug := range h.apiCollections {
		slugs = append(slugs, slug)
	}
	sort.Slice(slugs, func(i, j int) bool {
		a, b := h.apiCollections[slugs[i]], h.apiCollections[slugs[j]]
		if (a.FromAPI > 0) != (b.FromAPI > 0) {
			return a.FromAPI > 0
		}
		if a.FromAPI != b.FromAPI {
			return a.FromAPI > b.FromAPI
		}
		if a.FromSitemap != b.FromSitemap {
			return a.FromSitemap > b.FromSitemap
		}
		return slugs[i] < slugs[j]
	})
	return slugs
}

func collectionConfidence(c *collectionCand) float64 {
	score := 0.5
	switch {
	case c.FromAPI >= 2:
		score = 0.95
	case c.FromAPI == 1:
		score = 0.85
	case c.FromSitemap > 0:
		score = 0.6
	}
	if c.FromAPI > 0 && c.FromSitemap > 0 {
		score += 0.03
	}
	return round2(math.Min(score, 0.98))
}

func buildCollection(h *harvest, cand *collectionCand) Collection {
	slug := cand.Slug
	name := collectionNames[slug]
	if name == "" {
		name = titleCaseSlug(slug)
	}
	related := relatedGroups(h, slug)
	fields := buildFields(h, slug, related)

	evidence := append([]string{}, cand.Evidence...)
	for _, s := range h.samples {
		if related[s.Group] {
			evidence = append(evidence, "sample page scanned: "+shortPath(s.URL))
		}
	}

	col := Collection{
		Slug:        slug,
		Name:        name,
		Description: describeCollection(h, cand, len(fields)),
		Icon:        collectionIcons(slug),
		Confidence:  collectionConfidence(cand),
		Evidence:    dedupe(evidence),
		Fields:      fields,
	}
	if col.Evidence == nil {
		col.Evidence = []string{}
	}
	if cand.FromAPI > 0 {
		col.SeedItems = seedItemsFor(h, slug, fields, related, cand.Slug)
	}
	return col
}

// relatedGroups are the page families whose evidence counts for a collection.
// A frontend that calls /api/content/blog-posts usually serves those items at
// /blog/<slug>, so an exact match is too strict: names that contain each other
// (blog ↔ blog-posts) are treated as the same family. The scan still reports
// the pages it borrowed from, so the inference stays auditable.
func relatedGroups(h *harvest, slug string) map[string]bool {
	out := map[string]bool{"*": true}
	norm := normalizeName(slug)
	for group := range h.groups {
		gn := normalizeName(group)
		switch {
		case gn == norm:
			out[group] = true
		case len(gn) >= 4 && strings.Contains(norm, gn):
			out[group] = true
		case len(norm) >= 4 && strings.Contains(gn, norm):
			out[group] = true
		}
	}
	return out
}

func describeCollection(h *harvest, cand *collectionCand, fieldCount int) string {
	switch {
	case cand.FromAPI > 0 && cand.FromSitemap > 0:
		return fmt.Sprintf("Inferred from the app bundle's /api/content/%s calls and %d sitemap URL(s); %d field(s) proposed.", cand.Slug, cand.FromSitemap, fieldCount)
	case cand.FromAPI > 0:
		return fmt.Sprintf("Inferred from the app bundle's /api/content/%s calls; %d field(s) proposed.", cand.Slug, fieldCount)
	default:
		return fmt.Sprintf("Inferred from %d sitemap URL(s) under /%s/*; %d field(s) proposed.", cand.FromSitemap, cand.Slug, fieldCount)
	}
}

// ---------------------------------------------------------------- the fields

func buildFields(h *harvest, slug string, related map[string]bool) []Field {
	type scored struct {
		cand *fieldCand
		conf float64
	}
	var list []scored
	for _, c := range h.fields {
		if c.Key == "title" || c.Key == "slug" {
			continue
		}
		conf := fieldConfidenceFor(c, related)
		if conf <= 0 {
			continue
		}
		list = append(list, scored{c, conf})
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].conf != list[j].conf {
			return list[i].conf > list[j].conf
		}
		return list[i].cand.Key < list[j].cand.Key
	})

	titleEvidence := []string{"Every content item needs a title field"}
	titleConfidence := 0.7
	seenTitle := h.fields["title"]
	if seenTitle != nil && (sawOnAny(seenTitle, related) || seenTitle.Weight > 0) {
		titleEvidence = append(seenTitle.Evidence, titleEvidence...)
		titleConfidence = 0.95
	}

	fields := []Field{
		{
			ID: "f_scan_title", Name: "Title", Key: "title", Type: TypeText,
			Required: true, IsTitleField: true, Confidence: titleConfidence,
			Evidence: dedupe(titleEvidence),
		},
		{
			ID: "f_scan_slug", Name: "Slug", Key: "slug", Type: TypeSlug,
			Required: true, Confidence: 0.7,
			Evidence: []string{"Slugs address content items in the API and on the frontend"},
		},
	}

	for _, s := range list {
		if len(fields) >= maxFieldsPerCollection {
			break
		}
		spec := specByKey[s.cand.Key]
		if spec == nil {
			continue
		}
		fields = append(fields, Field{
			ID:         "f_scan_" + spec.Key,
			Name:       spec.Name,
			Key:        spec.Key,
			Type:       spec.Type,
			HelpText:   spec.HelpText,
			Confidence: round2(s.conf),
			Evidence:   dedupe(s.cand.Evidence),
		})
	}
	return fields
}

// fieldConfidenceFor scores how strongly a field belongs to this collection.
//
// Three kinds of evidence, in descending strength:
//  1. structured data (JSON-LD) and head metadata on a *detail* page of a
//     related page family — a Product page's JSON-LD is direct evidence;
//  2. head metadata of the entry page only. Real, but site-wide: one og:image
//     on the home page does not prove a content field, so it is discounted;
//  3. names found in the app bundle. They apply to any collection (a bundle is
//     shared by every page), are discounted when nothing corroborates them,
//     and a single mention in minified JavaScript is treated as noise.
func fieldConfidenceFor(c *fieldCand, related map[string]bool) float64 {
	onDetailPage := false
	for group, count := range c.Groups {
		if count > 0 && group != "*" && related[group] {
			onDetailPage = true
			break
		}
	}
	onEntryPage := c.Groups["*"] > 0

	page := 0.0
	switch {
	case onDetailPage:
		if c.Sources[sourceJSONLD] > 0 {
			page = math.Max(page, 0.85)
		}
		if c.Sources[sourceMeta] > 0 {
			page = math.Max(page, 0.8)
		}
	case onEntryPage:
		if c.Sources[sourceJSONLD] > 0 {
			page = math.Max(page, 0.62)
		}
		if c.Sources[sourceMeta] > 0 {
			page = math.Max(page, 0.6)
		}
	}

	bundle := 0.0
	if c.Sources[sourceBundle]+c.Sources[sourceAPI] > 0 {
		if page == 0 && c.Weight < 2 {
			return 0
		}
		bundle = math.Min(0.72, 0.4+c.Weight*0.02)
		if page == 0 {
			bundle *= 0.8
		}
	}

	score := math.Max(page, bundle)
	if score == 0 {
		return 0
	}
	if page > 0 && bundle > 0 {
		score += 0.05
	}
	if c.WeakOnly && page == 0 {
		score = math.Min(score, 0.55)
	}
	return math.Min(score, 0.98)
}

// sawOnAny reports whether a field was observed on any page family related to
// the collection being built.
func sawOnAny(c *fieldCand, related map[string]bool) bool {
	for group, count := range c.Groups {
		if count > 0 && related[group] {
			return true
		}
	}
	return false
}

func dedupe(in []string) []string {
	seen := map[string]bool{}
	out := make([]string, 0, len(in))
	for _, s := range in {
		if s == "" || seen[s] {
			continue
		}
		seen[s] = true
		out = append(out, s)
	}
	return out
}

// -------------------------------------------------------------- seed items// jsonLDToField maps schema.org property names onto CMS field keys, including
// the container properties ("author", "brand", "offers") which may be unwrapped
// to reach the value inside ({ "name": ... }, { "price": ... }).
var jsonLDToField = map[string]string{
	"headline":           "title",
	"datePublished":      "publishedAt",
	"datePosted":         "publishedAt",
	"articleBody":        "body",
	"image":              "coverImage",
	"thumbnailUrl":       "coverImage",
	"author":             "author",
	"keywords":           "tags",
	"brand":              "company",
	"publisher":          "company",
	"hiringOrganization": "company",
	"jobTitle":           "role",
	"offers":             "price",
	"aggregateRating":    "rating",
	"mainEntity":         "faqItems",
}

func seedItemsFor(h *harvest, slug string, fields []Field, related map[string]bool, sourceSlug string) []SeedItem {
	allowed := map[string]string{} // field key → field type
	for _, f := range fields {
		allowed[f.Key] = f.Type
	}

	var out []SeedItem
	for _, page := range h.samples {
		if !related[page.Group] || len(out) >= h.maxSampleItems() {
			continue
		}
		data := map[string]json.RawMessage{}
		title := ""

		// JSON-LD objects are visited parent-first; keys are sorted so the same
		// page always yields the same draft item. A value is never overwritten,
		// so a nested Brand's `name` cannot replace the product's own title.
		for _, obj := range page.JSONLD {
			keys := make([]string, 0, len(obj.Values))
			for k := range obj.Values {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, key := range keys {
				raw := obj.Values[key]
				fieldKey, explicitlyMapped := jsonLDToField[key]
				if !explicitlyMapped {
					var ok bool
					fieldKey, _, ok = FieldNamesFor(key)
					if !ok {
						continue
					}
					// Only the explicit mappings above know how to unwrap a
					// nested object; a scalar key must stay the scalar it is.
					if isStructured(raw) {
						continue
					}
				}
				fieldType, wanted := allowed[fieldKey]
				if !wanted || fieldKey == "slug" {
					continue
				}
				if _, exists := data[fieldKey]; exists {
					continue
				}
				value, ok := coerceSeedValue(raw, fieldType)
				if !ok {
					continue
				}
				if s, isStr := value.(string); isStr {
					if fieldKey == "title" {
						title = s
					}
				}
				encoded, err := json.Marshal(value)
				if err != nil {
					continue
				}
				data[fieldKey] = encoded
			}
		}

		if _, hasTitle := data["title"]; !hasTitle && page.Title != "" && allowed["title"] != "" {
			if encoded, err := json.Marshal(cleanPageTitle(page.Title)); err == nil {
				data["title"] = encoded
				title = cleanPageTitle(page.Title)
			}
		}
		if _, hasSlug := data["slug"]; !hasSlug && allowed["slug"] != "" {
			if s := lastSlug(page.URL); s != "" {
				if encoded, err := json.Marshal(s); err == nil {
					data["slug"] = encoded
				}
			}
		}
		if _, hasCover := data["coverImage"]; !hasCover && page.OGImage != "" && allowed["coverImage"] != "" {
			if encoded, err := json.Marshal(page.OGImage); err == nil {
				data["coverImage"] = encoded
			}
		}
		if title == "" && len(data) == 0 {
			continue
		}
		itemSlug := ""
		if raw, ok := data["slug"]; ok {
			_ = json.Unmarshal(raw, &itemSlug)
		}
		out = append(out, SeedItem{
			Slug:           firstNonEmpty(itemSlug, lastSlug(page.URL)),
			Status:         "draft",
			Data:           data,
			Source:         page.URL,
			CollectionSlug: sourceSlug,
		})
	}
	return out
}

func (h *harvest) maxSampleItems() int { return h.cfg.MaxSampleItems }

// coerceSeedValue shapes a JSON-LD value into something the CMS field type can
// hold; false means "skip this value".
func coerceSeedValue(raw any, fieldType string) (any, bool) {
	switch fieldType {
	case TypeText, TypeTextarea, TypeMarkdown, TypeSlug:
		switch v := raw.(type) {
		case string:
			if strings.TrimSpace(v) == "" {
				return nil, false
			}
			return strings.TrimSpace(collapseWhitespace(v)), true
		case float64:
			return v, true
		}
		// {"name": "..."} is how JSON-LD spells an author or organization.
		if m, ok := raw.(map[string]any); ok {
			for _, key := range []string{"name", "headline", "text"} {
				if s, ok := m[key].(string); ok && strings.TrimSpace(s) != "" {
					return strings.TrimSpace(collapseWhitespace(s)), true
				}
			}
		}
		return nil, false
	case TypeNumber:
		switch v := raw.(type) {
		case float64:
			return v, true
		case string:
			var n float64
			if _, err := fmt.Sscanf(strings.TrimSpace(v), "%f", &n); err == nil {
				return n, true
			}
		case map[string]any:
			if price, ok := v["price"]; ok {
				return coerceSeedValue(price, TypeNumber)
			}
		}
		return nil, false
	case TypeBoolean:
		if v, ok := raw.(bool); ok {
			return v, true
		}
		return nil, false
	case TypeDate:
		switch v := raw.(type) {
		case string:
			if _, err := time.Parse(time.RFC3339, v); err == nil {
				return v, true
			}
			for _, layout := range []string{"2006-01-02", "2006-01-02T15:04:05", time.RFC1123, time.RFC1123Z} {
				if t, err := time.Parse(layout, v); err == nil {
					return t.UTC().Format(time.RFC3339), true
				}
			}
		}
		return nil, false
	case TypeImage:
		switch v := raw.(type) {
		case string:
			if strings.HasPrefix(v, "http") || strings.HasPrefix(v, "/") {
				return v, true
			}
		case map[string]any:
			if u, ok := v["url"].(string); ok && u != "" {
				return u, true
			}
		case []any:
			if len(v) > 0 {
				return coerceSeedValue(v[0], TypeImage)
			}
		}
		return nil, false
	case TypeJSON:
		switch v := raw.(type) {
		case []any, map[string]any:
			return v, true
		case string:
			parts := strings.Split(v, ",")
			if len(parts) > 1 {
				out := make([]string, 0, len(parts))
				for _, p := range parts {
					if p = strings.TrimSpace(p); p != "" {
						out = append(out, p)
					}
				}
				if len(out) > 0 {
					return out, true
				}
			}
		}
		return nil, false
	}
	return nil, false
}

// isStructured reports whether a JSON-LD value is an object or an array of
// objects — a value only a container mapping can interpret.
func isStructured(raw any) bool {
	if _, ok := raw.(map[string]any); ok {
		return true
	}
	if arr, ok := raw.([]any); ok {
		for _, item := range arr {
			if _, isMap := item.(map[string]any); isMap {
				return true
			}
		}
	}
	return false
}

func collapseWhitespace(s string) string { return strings.Join(strings.Fields(s), " ") }

func lastSlug(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	parts := pathSegments(u.Path)
	if len(parts) == 0 {
		return ""
	}
	return strings.ToLower(strings.TrimSuffix(parts[len(parts)-1], "/"))
}

func cleanPageTitle(title string) string {
	title = collapseWhitespace(title)
	for _, sep := range []string{" | ", " – ", " — ", " - ", " · "} {
		if i := strings.Index(title, sep); i > 0 {
			head, tail := title[:i], title[i+len(sep):]
			if len(tail) <= 30 {
				return head
			}
		}
	}
	return title
}

func titleCaseSlug(slug string) string {
	words := strings.FieldsFunc(slug, func(r rune) bool { return r == '-' || r == '_' || r == ' ' })
	for i, w := range words {
		if w == "" {
			continue
		}
		words[i] = strings.ToUpper(w[:1]) + w[1:]
	}
	if len(words) == 0 {
		return slug
	}
	return strings.Join(words, " ")
}

func round2(f float64) float64 { return math.Round(f*100) / 100 }

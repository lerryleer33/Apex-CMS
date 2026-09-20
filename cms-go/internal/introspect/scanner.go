package introspect

import (
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"golang.org/x/net/html"
)

// Scanner fetches a frontend and turns what it finds into a schema proposal.
type Scanner struct {
	cfg     Config
	fetcher *Fetcher
}

// NewScanner builds a Scanner; a zero or partial Config is filled in with the
// safe defaults.
func NewScanner(cfg Config) *Scanner {
	cfg = cfg.withDefaults()
	return &Scanner{cfg: cfg, fetcher: NewFetcher(cfg)}
}

// Config returns the effective configuration.
func (s *Scanner) Config() Config { return s.cfg }

// Fetcher exposes the guarded fetcher for callers that want to validate a URL
// before starting a scan.
func (s *Scanner) Fetcher() *Fetcher { return s.fetcher }

// Signal is one piece of evidence the scan collected, surfaced to the user so a
// proposal can be judged instead of trusted blindly.
type Signal struct {
	Kind   string `json:"kind"` // html | meta | json-ld | sitemap | bundle | query-param
	Detail string `json:"detail"`
	Source string `json:"source,omitempty"`
	Count  int    `json:"count,omitempty"`
}

type jsonLDObject struct {
	Type   string
	Source string
	Values map[string]any
}

type samplePage struct {
	URL     string
	Group   string
	Title   string
	OGImage string
	JSONLD  []jsonLDObject
}

type collectionCand struct {
	Slug        string
	FromAPI     int
	FromSitemap int
	Evidence    []string
	seen        map[string]bool
}

type fieldCand struct {
	Key     string
	Sources map[string]int
	// Groups records which page families the field was seen on ("*" is the
	// site-wide entry page), so a Product page's `price` is not proposed for
	// the blog collection.
	Groups   map[string]int
	Weight   float64
	WeakOnly bool
	Evidence []string
	seen     map[string]bool
}

type harvest struct {
	cfg     Config
	base    *url.URL
	baseURL string

	// currentGroup is the page family being read right now; "" means the
	// observation is not attributable to a page family.
	currentGroup string

	title       string
	description string
	ogImage     string
	generator   string
	framework   string
	textLen     int
	scriptSrcs  []string
	crossOrigin int
	jsonLD      []jsonLDObject

	sitemapURLs []string
	groups      map[string]int

	apiCollections map[string]*collectionCand
	apiPaths       map[string]int
	queryParams    map[string]int
	bundleHasAPI   bool

	fields  map[string]*fieldCand
	samples []samplePage

	bundlesFetched int
	pagesFetched   int
	signals        []Signal
	warnings       []string
}

func newHarvest(cfg Config) *harvest {
	return &harvest{
		cfg:            cfg,
		groups:         map[string]int{},
		apiCollections: map[string]*collectionCand{},
		apiPaths:       map[string]int{},
		queryParams:    map[string]int{},
		fields:         map[string]*fieldCand{},
	}
}

func (h *harvest) warn(format string, args ...any) {
	h.warnings = append(h.warnings, fmt.Sprintf(format, args...))
}

func (h *harvest) note(kind, source, detail string, count int) {
	h.signals = append(h.signals, Signal{Kind: kind, Detail: detail, Source: source, Count: count})
}

// observeField records that a field name appeared, from a given source.
func (h *harvest) observeField(name, source string, weight float64, evidence string) {
	key, _, ok := FieldNamesFor(name)
	if !ok {
		return
	}
	c, ok := h.fields[key]
	if !ok {
		c = &fieldCand{Key: key, Sources: map[string]int{}, Groups: map[string]int{}, seen: map[string]bool{}, WeakOnly: true}
		h.fields[key] = c
	}
	c.Sources[source]++
	c.Weight += weight
	if h.currentGroup != "" {
		c.Groups[h.currentGroup]++
	}

	if !weakKeys[key] {
		c.WeakOnly = false
	}
	if evidence != "" && !c.seen[evidence] {
		c.seen[evidence] = true
		c.Evidence = append(c.Evidence, evidence)
	}
}

func (h *harvest) observeCollection(slug, source, evidence string) {
	slug = strings.TrimSpace(strings.ToLower(slug))
	if slug == "" || reservedSegments[slug] {
		return
	}
	c, ok := h.apiCollections[slug]
	if !ok {
		c = &collectionCand{Slug: slug, seen: map[string]bool{}}
		h.apiCollections[slug] = c
	}
	if source == sourceAPI {
		c.FromAPI++
	} else {
		c.FromSitemap++
	}
	if evidence != "" && !c.seen[evidence] {
		c.seen[evidence] = true
		c.Evidence = append(c.Evidence, evidence)
	}
}

// source kinds used as evidence keys.
const (
	sourceAPI     = "api"
	sourceJSONLD  = "json-ld"
	sourceMeta    = "meta"
	sourceBundle  = "bundle"
	sourceSitemap = "sitemap"
)

// reservedSegments are API path segments that are never content collections.
var reservedSegments = map[string]bool{
	"health": true, "auth": true, "login": true, "register": true, "me": true,
	"password": true, "users": true, "collections": true, "content": true,
	"content-batch": true, "media": true, "webhooks": true, "ratelimit": true,
	"keys": true, "seo": true, "ai": true, "trash": true, "revisions": true,
	"introspect": true, "uploads": true, "batch": true, "status": true,
}

// Scan fetches rawURL and returns a schema proposal. Nothing is created: the
// caller reviews and applies the proposal.
func (s *Scanner) Scan(ctx context.Context, rawURL string) (*Proposal, error) {
	started := time.Now()
	ctx, cancel := context.WithTimeout(ctx, s.cfg.ScanTimeout)
	defer cancel()

	h := newHarvest(s.cfg)
	root, err := s.fetcher.Get(ctx, rawURL)
	if err != nil {
		return nil, err
	}
	if root.Status < 200 || root.Status > 299 {
		return nil, fmt.Errorf("the site answered HTTP %d for %s", root.Status, root.URL)
	}
	base, err := url.Parse(root.URL)
	if err != nil {
		return nil, fmt.Errorf("cannot parse the site URL %q: %w", root.URL, err)
	}
	h.base, h.baseURL = base, root.URL
	if root.Truncated {
		h.warn("The entry page was larger than %d MB and was read only partially.", s.cfg.MaxHTMLBytes>>20)
	}
	if !looksLikeHTML(root) {
		h.warn("The entry page did not look like HTML (Content-Type: %s).", firstNonEmpty(root.ContentType, "unknown"))
	}

	s.harvestHTML(ctx, h, root)
	s.harvestSitemap(ctx, h)
	s.harvestBundles(ctx, h)
	s.harvestSamplePages(ctx, h)

	return BuildProposal(h, started), nil
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func looksLikeHTML(doc *Document) bool {
	ct := strings.ToLower(doc.ContentType)
	if strings.Contains(ct, "html") || strings.Contains(ct, "xml") {
		return true
	}
	head := strings.TrimSpace(string(doc.Body))
	if len(head) > 512 {
		head = head[:512]
	}
	return strings.HasPrefix(head, "<")
}

// ---------------------------------------------------------------- HTML pass

func attr(n *html.Node, name string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, name) {
			return strings.TrimSpace(a.Val)
		}
	}
	return ""
}

func textOf(n *html.Node) string {
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(node *html.Node) {
		if node.Type == html.TextNode {
			b.WriteString(node.Data)
		}
		for c := node.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(n)
	return strings.TrimSpace(b.String())
}

func (s *Scanner) harvestHTML(ctx context.Context, h *harvest, doc *Document) {
	// The entry page's head describes the site as a whole, so its evidence
	// applies to every collection ("*"), not to one page family.
	h.currentGroup = "*"
	defer func() { h.currentGroup = "" }()

	root, err := html.Parse(strings.NewReader(string(doc.Body)))
	if err != nil {
		h.warn("The entry page HTML could not be parsed: %v", err)
		return
	}
	var visible strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch strings.ToLower(n.Data) {
			case "title":
				if h.title == "" {
					h.title = textOf(n)
				}
			case "meta":
				s.observeMeta(h, n)
			case "link":
				rel := strings.ToLower(attr(n, "rel"))
				if rel == "canonical" && h.base != nil {
					// Canonical URL is a weak hint that a route owns a page.
					if u := resolveURL(h.base, attr(n, "href")); u != nil {
						h.note("html", doc.URL, "canonical: "+u.String(), 0)
					}
				}
			case "script":
				if strings.EqualFold(attr(n, "type"), "application/ld+json") {
					h.addJSONLD([]byte(textOf(n)), doc.URL)
				} else if src := attr(n, "src"); src != "" {
					h.addScript(h.base, src, doc.URL)
				}
			case "h1", "h2":
				visible.WriteString(textOf(n))
				visible.WriteString(" ")
			case "p", "li":
				visible.WriteString(textOf(n))
			case "style", "noscript":
				// not user-visible copy
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
	h.textLen = len(strings.Join(strings.Fields(visible.String()), " "))

	h.framework = detectFramework(h, string(doc.Body))
	h.note("html", doc.URL, fmt.Sprintf("%s — %d characters of visible text, %d script(s)", h.framework, h.textLen, len(h.scriptSrcs)), 0)
	if h.title != "" {
		h.note("meta", doc.URL, "title: "+h.title, 0)
	}
	if doc.URL != strings.TrimSpace(h.baseURL) && h.baseURL != "" {
		h.note("html", doc.URL, "redirected from "+h.baseURL, 0)
	}
}

// observeMeta maps the head tags that actually describe content fields. Only
// the tags with a known meaning are mapped: og:type, twitter:card and friends
// say nothing about the schema.
func (s *Scanner) observeMeta(h *harvest, n *html.Node) {
	name := strings.ToLower(attr(n, "name"))
	property := strings.ToLower(attr(n, "property"))
	content := attr(n, "content")
	if content == "" {
		return
	}
	from := firstNonEmpty(property, name)
	evidence := "meta " + from + " on the entry page"

	switch {
	case name == "generator":
		h.generator = content
	case name == "description" || property == "og:description" || name == "twitter:description":
		if h.description == "" {
			h.description = content
		}
		h.observeField("metaDescription", sourceMeta, 1, evidence)
	case property == "og:image" || name == "twitter:image" || name == "twitter:image:src":
		if h.ogImage == "" {
			h.ogImage = content
		}
		h.observeField("ogImage", sourceMeta, 1, evidence)
	case property == "og:title":
		h.observeField("title", sourceMeta, 1, evidence)
	case property == "og:type":
		h.note("meta", "entry page", "og:type: "+content, 0)
	case property == "article:published_time" || property == "article:modified_time":
		if _, err := time.Parse(time.RFC3339, content); err == nil {
			h.observeField("publishedAt", sourceMeta, 1, evidence)
		}
	case property == "article:tag" || name == "keywords":
		h.observeField("tags", sourceMeta, 1, evidence)
	case property == "article:section":
		h.observeField("category", sourceMeta, 1, evidence)
	case property == "article:author":
		h.observeField("author", sourceMeta, 1, evidence)
	}
}

func (h *harvest) addScript(base *url.URL, src, pageURL string) {
	u := resolveURL(base, src)
	if u == nil {
		return
	}
	sameOrigin := base != nil && strings.EqualFold(u.Host, base.Host)
	if !sameOrigin {
		h.crossOrigin++
		h.note("html", pageURL, "cross-origin script (not fetched): "+u.String(), 0)
		return
	}
	for _, existing := range h.scriptSrcs {
		if existing == u.String() {
			return
		}
	}
	h.scriptSrcs = append(h.scriptSrcs, u.String())
}

func resolveURL(base *url.URL, ref string) *url.URL {
	ref = strings.TrimSpace(ref)
	if ref == "" || strings.HasPrefix(ref, "data:") || strings.HasPrefix(ref, "javascript:") {
		return nil
	}
	if base == nil {
		u, err := url.Parse(ref)
		if err != nil || !u.IsAbs() {
			return nil
		}
		return u
	}
	u, err := base.Parse(ref)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return nil
	}
	return u
}

// ------------------------------------------------------------- JSON-LD pass

func (h *harvest) addJSONLD(raw []byte, source string) {
	text := strings.TrimSpace(string(raw))
	if text == "" {
		return
	}
	var val any
	if err := json.Unmarshal([]byte(text), &val); err != nil {
		// Truncated or templated blocks are common; not worth a warning.
		return
	}
	collectJSONLD(val, source, func(obj map[string]any) {
		types := jsonLDTypes(obj)
		keys := make([]string, 0, len(obj))
		for k := range obj {
			if strings.HasPrefix(k, "@") {
				continue
			}
			keys = append(keys, k)
		}
		sort.Strings(keys)
		typeLabel := "object"
		if len(types) > 0 {
			typeLabel = types[0]
		}
		h.jsonLD = append(h.jsonLD, jsonLDObject{Type: typeLabel, Source: source, Values: obj})
		for _, k := range keys {
			h.observeField(k, sourceJSONLD, 1.5, fmt.Sprintf("JSON-LD %s on %s → %s", typeLabel, shortPath(source), k))
		}
		if len(types) > 0 {
			h.note("json-ld", source, "type "+types[0]+" ("+strings.Join(keys, ", ")+")", 0)
		}
	})
}

func jsonLDTypes(obj map[string]any) []string {
	switch v := obj["@type"].(type) {
	case string:
		return []string{v}
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}

// collectJSONLD walks a decoded JSON-LD document and calls visit for every
// object it finds, including objects nested in arrays and @graph.
func collectJSONLD(val any, source string, visit func(map[string]any)) {
	switch v := val.(type) {
	case map[string]any:
		visit(v)
		for k, child := range v {
			if k == "@context" {
				continue
			}
			collectJSONLD(child, source, visit)
		}
	case []any:
		for _, item := range v {
			collectJSONLD(item, source, visit)
		}
	}
}

// ------------------------------------------------------------- sitemap pass

type sitemapDoc struct {
	URLs []struct {
		Loc string `xml:"loc"`
	} `xml:"url"`
	Index []struct {
		Loc string `xml:"loc"`
	} `xml:"sitemap"`
}

func (s *Scanner) harvestSitemap(ctx context.Context, h *harvest) {
	var candidates []string

	if doc, err := s.fetcher.GetLimited(ctx, resolveString(h.base, "/robots.txt"), 256<<10); err == nil && doc.Status == 200 {
		for _, line := range strings.Split(string(doc.Body), "\n") {
			line = strings.TrimSpace(line)
			if len(line) > 8 && strings.EqualFold(line[:8], "sitemap:") {
				if u := strings.TrimSpace(line[8:]); u != "" {
					candidates = append(candidates, u)
				}
			}
		}
		if len(candidates) > 0 {
			h.note("sitemap", doc.URL, fmt.Sprintf("robots.txt lists %d sitemap(s)", len(candidates)), len(candidates))
		}
	}
	candidates = append(candidates, resolveString(h.base, "/sitemap.xml"))

	seen := map[string]bool{}
	var nested []string
	for _, sm := range candidates {
		if seen[sm] || len(h.sitemapURLs) >= s.cfg.MaxSitemapURLs {
			continue
		}
		seen[sm] = true
		doc, err := s.fetcher.GetLimited(ctx, sm, 2<<20)
		if err != nil || doc.Status != 200 {
			continue
		}
		var parsed sitemapDoc
		if err := xml.Unmarshal(doc.Body, &parsed); err != nil {
			continue
		}
		added := 0
		for _, u := range parsed.URLs {
			if loc := strings.TrimSpace(u.Loc); loc != "" {
				h.sitemapURLs = append(h.sitemapURLs, loc)
				added++
			}
		}
		for _, child := range parsed.Index {
			if loc := strings.TrimSpace(child.Loc); loc != "" && len(nested) < 2 {
				nested = append(nested, loc)
			}
		}
		if added > 0 {
			h.note("sitemap", doc.URL, fmt.Sprintf("%d URL(s) listed", added), added)
		}
		if len(h.sitemapURLs) >= s.cfg.MaxSitemapURLs {
			break
		}
	}

	// One level of sitemap indexes, capped, so a large site still resolves.
	for _, child := range nested {
		if len(h.sitemapURLs) >= s.cfg.MaxSitemapURLs {
			break
		}
		doc, err := s.fetcher.GetLimited(ctx, child, 2<<20)
		if err != nil || doc.Status != 200 {
			continue
		}
		var parsed sitemapDoc
		if err := xml.Unmarshal(doc.Body, &parsed); err != nil {
			continue
		}
		for _, u := range parsed.URLs {
			if loc := strings.TrimSpace(u.Loc); loc != "" {
				h.sitemapURLs = append(h.sitemapURLs, loc)
			}
			if len(h.sitemapURLs) >= s.cfg.MaxSitemapURLs {
				break
			}
		}
	}

	if len(h.sitemapURLs) == 0 {
		h.warn("No sitemap was found, so page types could only be inferred from the app bundle.")
		return
	}
	for _, u := range h.sitemapURLs {
		if g := groupOf(u); g != "" {
			h.groups[g]++
		}
	}
	groups := make([]string, 0, len(h.groups))
	for g := range h.groups {
		groups = append(groups, g)
	}
	sort.Strings(groups)
	for _, g := range groups {
		h.observeCollection(g, sourceSitemap, fmt.Sprintf("sitemap lists %d URL(s) under /%s/*", h.groups[g], g))
	}
}

func resolveString(base *url.URL, ref string) string {
	if u := resolveURL(base, ref); u != nil {
		return u.String()
	}
	return ref
}

// groupOf is the first path segment of a URL — the page family a URL belongs to.
func groupOf(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	parts := pathSegments(u.Path)
	if len(parts) == 0 {
		return ""
	}
	seg := strings.ToLower(parts[0])
	if reservedSegments[seg] || len(seg) > 30 {
		return ""
	}
	return seg
}

func pathSegments(p string) []string {
	var out []string
	for _, seg := range strings.Split(p, "/") {
		if seg = strings.TrimSpace(seg); seg != "" {
			out = append(out, seg)
		}
	}
	return out
}

func shortPath(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	if u.Path == "" {
		return u.Host
	}
	return u.Host + u.Path
}

// -------------------------------------------------------------- bundle pass

var (
	contentAPIRe = regexp.MustCompile(`/api/content/([A-Za-z0-9][A-Za-z0-9_-]{0,40})`)
	apiPathRe    = regexp.MustCompile(`/api/([A-Za-z0-9_-][A-Za-z0-9_/-]{0,60})`)
	queryParamRe = regexp.MustCompile(`[?&]([A-Za-z][A-Za-z0-9_]{1,20})=`)
)

func (s *Scanner) harvestBundles(ctx context.Context, h *harvest) {
	if len(h.scriptSrcs) == 0 {
		h.warn("No same-origin scripts were found on the entry page, so the app bundle could not be scanned.")
		return
	}
	for _, src := range h.scriptSrcs {
		if h.bundlesFetched >= s.cfg.MaxBundles || ctx.Err() != nil {
			break
		}
		doc, err := s.fetcher.GetLimited(ctx, src, s.cfg.MaxBundleBytes)
		if err != nil || doc.Status != 200 {
			continue
		}
		h.bundlesFetched++
		h.scanBundle(src, doc)
	}
	if h.bundlesFetched == 0 {
		h.warn("The entry page referenced scripts, but none of them could be downloaded for scanning.")
		return
	}
	h.note("bundle", h.scriptSrcs[0], fmt.Sprintf("scanned %d bundle(s), %d vocabularies of %d names", h.bundlesFetched, len(h.apiPaths)+len(h.fields), VocabularySize()), h.bundlesFetched)
}

func (h *harvest) scanBundle(src string, doc *Document) {
	text := string(doc.Body)
	label := shortPath(src)

	contentMatches := contentAPIRe.FindAllStringSubmatch(text, -1)
	for _, m := range contentMatches {
		h.observeCollection(m[1], sourceAPI, fmt.Sprintf("app bundle calls /api/content/%s", m[1]))
	}
	if len(contentMatches) > 0 {
		h.bundleHasAPI = true
		h.note("bundle", label, fmt.Sprintf("/api/content/* requested (%d call site(s))", len(contentMatches)), len(contentMatches))
	}

	for _, m := range apiPathRe.FindAllStringSubmatch(text, -1) {
		seg := strings.Trim(strings.ToLower(m[1]), "/")
		if seg == "" {
			continue
		}
		first := strings.Split(seg, "/")[0]
		if reservedSegments[first] {
			continue
		}
		h.apiPaths[seg]++
	}
	if len(h.apiPaths) > 0 {
		h.note("bundle", label, fmt.Sprintf("%d distinct /api/* path(s)", len(h.apiPaths)), len(h.apiPaths))
	}

	for _, m := range queryParamRe.FindAllStringSubmatch(text, -1) {
		h.queryParams[m[1]]++
	}

	// Vocabulary: one linear pass over the whole bundle. A bundle that also
	// calls /api/content/* is evidence about content shape; a bundle that does
	// not is only evidence about the page.
	bundleSource := sourceBundle
	if h.bundleHasAPI {
		bundleSource = sourceAPI
	}
	// vocabularyRe has a non-capturing group, so FindAllString is the right
	// call: FindAllStringSubmatch would return no capture group at all.
	for _, name := range vocabularyRe.FindAllString(text, -1) {
		w := 1.0
		if len(name) <= 4 {
			w = 0.5 // short generic names match library internals too
		}
		h.observeField(name, bundleSource, w, "")
	}
	// Attach a per-field count once, after the pass, so evidence stays readable.
	for _, c := range h.fields {
		if c.Sources[sourceBundle]+c.Sources[sourceAPI] == 0 {
			continue
		}
		tag := "app bundle " + label + " (name appears in the bundle's identifiers)"
		if h.bundleHasAPI {
			tag = "app bundle " + label + ": name appears alongside /api/content/* calls"
		}
		if !c.seen[tag] {
			c.seen[tag] = true
			c.Evidence = append(c.Evidence, tag)
		}
	}
	if len(h.queryParams) > 0 {
		params := make([]string, 0, len(h.queryParams))
		for p := range h.queryParams {
			params = append(params, p)
		}
		sort.Strings(params)
		h.note("query-param", label, "query parameters: "+strings.Join(params, ", "), len(params))
	}
}

// -------------------------------------------------------- sample page pass

func (s *Scanner) harvestSamplePages(ctx context.Context, h *harvest) {
	picked := map[string]string{}
	for _, u := range h.sitemapURLs {
		g := groupOf(u)
		if g == "" {
			continue
		}
		// Prefer detail pages: /blog/<slug> over the list page /blog.
		parsed, err := url.Parse(u)
		if err != nil || len(pathSegments(parsed.Path)) < 2 {
			continue
		}
		if _, dup := picked[g]; dup {
			continue
		}
		picked[g] = u
	}
	groups := make([]string, 0, len(picked))
	for g := range picked {
		groups = append(groups, g)
	}
	sort.Strings(groups)
	if len(groups) > s.cfg.MaxSamplePages {
		groups = groups[:s.cfg.MaxSamplePages]
	}

	for _, g := range groups {
		if ctx.Err() != nil {
			break
		}
		doc, err := s.fetcher.GetLimited(ctx, picked[g], s.cfg.MaxHTMLBytes)
		if err != nil || doc.Status != 200 {
			continue
		}
		h.pagesFetched++
		page := samplePage{URL: doc.URL, Group: g}
		s.readSamplePage(h, &page, doc)
		h.samples = append(h.samples, page)
		if page.Title != "" || len(page.JSONLD) > 0 {
			h.note("html", shortPath(doc.URL), fmt.Sprintf("sample page: %d JSON-LD block(s), title %q", len(page.JSONLD), page.Title), len(page.JSONLD))
		}
	}
	if h.pagesFetched == 0 && len(h.groups) > 0 {
		h.warn("Sample pages could not be fetched, so field names come from the app bundle alone.")
	}
}

func (s *Scanner) readSamplePage(h *harvest, page *samplePage, doc *Document) {
	h.currentGroup = page.Group
	defer func() { h.currentGroup = "" }()

	root, err := html.Parse(strings.NewReader(string(doc.Body)))
	if err != nil {
		return
	}
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch strings.ToLower(n.Data) {
			case "title":
				if page.Title == "" {
					page.Title = textOf(n)
				}
			case "meta":
				property := strings.ToLower(attr(n, "property"))
				name := strings.ToLower(attr(n, "name"))
				content := attr(n, "content")
				if content == "" {
					break
				}
				switch {
				case property == "og:image" || name == "twitter:image":
					if page.OGImage == "" {
						page.OGImage = content
					}
					h.observeField("coverImage", sourceJSONLD, 1, "og:image on the sample page "+shortPath(doc.URL))
				case (name == "description" || property == "og:description") && content != "":
					h.observeField("excerpt", sourceJSONLD, 0.5, "meta description on the sample page "+shortPath(doc.URL))
				case (property == "article:published_time" || name == "date"):
					if _, err := time.Parse(time.RFC3339, content); err == nil {
						h.observeField("publishedAt", sourceJSONLD, 1, "article:published_time on the sample page "+shortPath(doc.URL))
					}
				}
			case "script":
				if strings.EqualFold(attr(n, "type"), "application/ld+json") {
					before := len(h.jsonLD)
					h.addJSONLD([]byte(textOf(n)), doc.URL)
					page.JSONLD = append(page.JSONLD, h.jsonLD[before:]...)
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(root)
}

// ------------------------------------------------------------ fingerprinting

func detectFramework(h *harvest, body string) string {
	lower := strings.ToLower(body)
	switch {
	case h.generator != "":
		return h.generator
	case strings.Contains(body, "__NEXT_DATA__"):
		return "Next.js"
	case strings.Contains(body, "__NUXT__"):
		return "Nuxt"
	case strings.Contains(body, "data-astro-cid") || strings.Contains(lower, "astro-island"):
		return "Astro"
	case strings.Contains(lower, "_app/immutable/"):
		return "SvelteKit"
	case strings.Contains(body, "__remixContext"):
		return "Remix"
	case strings.Contains(lower, `id="root"`) && strings.Contains(lower, "/assets/"):
		return "Vite SPA (React)"
	case strings.Contains(lower, "/assets/index-") && strings.Contains(lower, ".js"):
		return "Bundled SPA"
	case h.textLen < 200 && len(h.scriptSrcs) > 0:
		return "Client-rendered SPA"
	default:
		return "Server-rendered / static HTML"
	}
}

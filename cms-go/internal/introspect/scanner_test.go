package introspect

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The bundle of a typical Vite SPA: it names the collections it asks the CMS
// for, plus the field names its components read.
const fixtureBundle = `
const endpoints = ["/api/content/blog-posts", "/api/content/products"];
export async function load() {
  for (const path of endpoints) {
    const res = await fetch(path + "?populate=*&limit=20");
    await res.json();
  }
}
// A list page and a detail page both address the same collection.
export async function loadOne(slug) {
  const res = await fetch("/api/content/blog-posts/" + slug);
  return res.json();
}
const post = { title: "", excerpt: "", coverImage: "", publishedAt: "", author: "" };
const postCard = { excerpt: "", coverImage: "", tags: [] };
const strayOnce = { duration: "" };
export { post, postCard, strayOnce };
`

const fixtureBlogJSONLD = `{
  "@context": "https://schema.org",
  "@type": "BlogPosting",
  "headline": "Lorem Ipsum Dolor",
  "description": "A long description of lorem ipsum.",
  "datePublished": "2026-03-04T10:00:00Z",
  "author": { "@type": "Person", "name": "Jane Doe" },
  "image": "https://cdn.example/lorem.png",
  "keywords": "alpha, beta, gamma",
  "articleBody": "Body text of the post."
}`

const fixtureProductJSONLD = `{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "Widget Pro",
  "description": "A sturdy widget.",
  "image": "https://cdn.example/widget.png",
  "sku": "W-1",
  "brand": { "@type": "Brand", "name": "Acme" },
  "offers": { "@type": "Offer", "price": "9.99", "priceCurrency": "EUR" },
  "aggregateRating": { "@type": "AggregateRating", "ratingValue": "4.5" }
}`

type fixtureOpts struct {
	bundle  string
	shell   bool
	sitemap bool
	pages   bool
	robots  bool
	plain   bool
}

// newFixtureFrontend serves a deployed-SPA lookalike: an HTML shell, one JS
// bundle, a robots.txt/sitemap.xml pair, and two detail pages with JSON-LD.
func newFixtureFrontend(t *testing.T, opts fixtureOpts) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()

	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		base := "http://" + r.Host
		switch r.URL.Path {
		case "/":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			if opts.plain {
				fmt.Fprint(w, `<!doctype html><html><head><title>Static Site</title></head><body><h1>Hello</h1></body></html>`)
				return
			}
			script := ""
			if opts.shell {
				script = `<script src="/assets/index-abc.js"></script>`
			}
			fmt.Fprintf(w, `<!doctype html><html><head><title>Acme Studio</title>
<meta name="description" content="Acme builds things.">
<meta property="og:image" content="%s/og.png">
<meta property="og:title" content="Acme Studio">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Acme Studio","url":"%s"}</script>
%s</head><body><div id="root"></div></body></html>`, base, base, script)
		case "/assets/index-abc.js":
			w.Header().Set("Content-Type", "application/javascript")
			fmt.Fprint(w, opts.bundle)
		case "/robots.txt":
			if !opts.robots {
				http.NotFound(w, r)
				return
			}
			fmt.Fprintf(w, "User-agent: *\nSitemap: %s/sitemap.xml\n", base)
		case "/sitemap.xml":
			if !opts.sitemap {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "application/xml")
			urls := []string{base + "/"}
			if opts.pages {
				urls = append(urls,
					base+"/blog/lorem-ipsum",
					base+"/blog/second-post",
					base+"/products/widget",
					base+"/about",
				)
			}
			fmt.Fprint(w, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`)
			for _, u := range urls {
				fmt.Fprintf(w, "<url><loc>%s</loc></url>", u)
			}
			fmt.Fprint(w, `</urlset>`)
		case "/blog/lorem-ipsum":
			if !opts.pages {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprintf(w, `<!doctype html><html><head><title>Lorem Ipsum Dolor | Acme</title>
				<meta property="og:image" content="https://cdn.example/lorem-og.png">
				<script type="application/ld+json">%s</script></head><body><div id="root"></div></body></html>`, fixtureBlogJSONLD)
		case "/blog/second-post":
			if !opts.pages {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprintf(w, `<!doctype html><html><head><title>Second Post | Acme</title>
				<meta property="og:image" content="https://cdn.example/second-og.png">
				<script type="application/ld+json">%s</script></head><body></body></html>`, fixtureBlogJSONLD)
		case "/products/widget":
			if !opts.pages {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprintf(w, `<!doctype html><html><head><title>Widget Pro | Acme</title>
				<meta property="og:image" content="https://cdn.example/widget-og.png">
				<script type="application/ld+json">%s</script></head><body></body></html>`, fixtureProductJSONLD)
		default:
			http.NotFound(w, r)
		}
	})

	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

// testScanner is a scanner that may reach the local fixture server.
func testScanner(cfg Config) *Scanner {
	cfg.AllowPrivateHosts = true
	return NewScanner(cfg)
}

func findCollection(p *Proposal, slug string) *Collection {
	for i := range p.Collections {
		if p.Collections[i].Slug == slug {
			return &p.Collections[i]
		}
	}
	return nil
}

func findField(c *Collection, key string) *Field {
	if c == nil {
		return nil
	}
	for i := range c.Fields {
		if c.Fields[i].Key == key {
			return &c.Fields[i]
		}
	}
	return nil
}

func hasSignal(p *Proposal, kind string) bool {
	for _, s := range p.Signals {
		if s.Kind == kind {
			return true
		}
	}
	return false
}

func TestScanFullFrontend(t *testing.T) {
	srv := newFixtureFrontend(t, fixtureOpts{bundle: fixtureBundle, shell: true, sitemap: true, pages: true, robots: true})
	p, err := testScanner(Config{}).Scan(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("Scan returned %v", err)
	}

	if p.Framework != "Vite SPA (React)" {
		t.Errorf("Framework = %q, want the Vite shell to be recognised", p.Framework)
	}
	if p.SiteTitle != "Acme Studio" {
		t.Errorf("SiteTitle = %q", p.SiteTitle)
	}
	if p.BundlesFetched != 1 {
		t.Errorf("BundlesFetched = %d, want 1", p.BundlesFetched)
	}
	if p.PagesFetched != 2 {
		t.Errorf("PagesFetched = %d, want 2 (blog + products samples)", p.PagesFetched)
	}
	if !strings.Contains(p.Strategy, "app bundle API calls") || !strings.Contains(p.Strategy, "sitemap") {
		t.Errorf("Strategy = %q, want bundle + sitemap", p.Strategy)
	}
	for _, kind := range []string{"bundle", "sitemap", "json-ld", "meta", "html"} {
		if !hasSignal(p, kind) {
			t.Errorf("missing %q signal", kind)
		}
	}
	if !hasSignal(p, "query-param") {
		t.Error("query parameters from the bundle were not reported")
	}

	// The collection the bundle asks for, and the one only the sitemap knows.
	blog := findCollection(p, "blog-posts")
	if blog == nil {
		t.Fatalf("blog-posts was not proposed; got %v", collectionSlugsOf(p))
	}
	if blog.Confidence < 0.9 {
		t.Errorf("blog-posts confidence = %.2f, want >= 0.90 (named by the bundle)", blog.Confidence)
	}
	if blog.Name != "Blog Posts" {
		t.Errorf("blog-posts name = %q", blog.Name)
	}
	if blog.Icon != "PenTool" {
		t.Errorf("blog-posts icon = %q, want PenTool", blog.Icon)
	}
	if !containsSubstring(blog.Evidence, "/api/content/blog-posts") {
		t.Errorf("blog-posts evidence = %v, want the bundle call site", blog.Evidence)
	}
	if sitemapOnly := findCollection(p, "blog"); sitemapOnly == nil {
		t.Errorf("the /blog/* page family was not proposed; got %v", collectionSlugsOf(p))
	} else if sitemapOnly.Confidence >= blog.Confidence {
		t.Errorf("sitemap-only collection (%.2f) should be less certain than the bundle-named one (%.2f)", sitemapOnly.Confidence, blog.Confidence)
	}
	products := findCollection(p, "products")
	if products == nil {
		t.Fatalf("products was not proposed; got %v", collectionSlugsOf(p))
	}
	if products.Icon != "ShoppingBag" {
		t.Errorf("products icon = %q, want ShoppingBag", products.Icon)
	}

	// Field mapping: page evidence on the matching page family.
	for _, tc := range []struct{ key, wantType string }{
		{"title", TypeText},
		{"slug", TypeSlug},
		{"coverImage", TypeImage},
		{"excerpt", TypeTextarea},
		{"publishedAt", TypeDate},
		{"author", TypeText},
		{"tags", TypeJSON},
		{"body", TypeMarkdown},
		{"description", TypeTextarea},
	} {
		f := findField(blog, tc.key)
		if f == nil {
			t.Errorf("blog-posts is missing the %q field", tc.key)
			continue
		}
		if f.Type != tc.wantType {
			t.Errorf("%s type = %q, want %q", tc.key, f.Type, tc.wantType)
		}
		if len(f.Evidence) == 0 {
			t.Errorf("%s has no evidence; every field must be explainable", tc.key)
		}
	}
	title := findField(blog, "title")
	if !title.Required || !title.IsTitleField {
		t.Error("title must be required and flagged as the title field")
	}
	slugField := findField(blog, "slug")
	if slugField == nil || !slugField.Required {
		t.Error("slug must be present and required")
	}

	// Commerce fields come from the product page and must not leak into the blog.
	for _, key := range []string{"price", "currency", "sku", "company", "rating"} {
		if findField(products, key) == nil {
			t.Errorf("products is missing the %q field", key)
		}
		if findField(blog, key) != nil {
			t.Errorf("blog-posts should not carry the commerce field %q", key)
		}
	}
	// One stray mention in a minified bundle is noise, not a field.
	if findField(blog, "duration") != nil {
		t.Error("a field mentioned once in the bundle should be dropped as noise")
	}

	// Seed items lifted from the real pages.
	if len(blog.SeedItems) == 0 {
		t.Fatal("blog-posts has no seed item, though a sample page carried JSON-LD")
	}
	item := blog.SeedItems[0]
	if got := rawString(t, item.Data["title"]); got != "Lorem Ipsum Dolor" {
		t.Errorf("seed title = %q", got)
	}
	if got := rawString(t, item.Data["slug"]); got != "lorem-ipsum" {
		t.Errorf("seed slug = %q", got)
	}
	if got := rawString(t, item.Data["author"]); got != "Jane Doe" {
		t.Errorf("seed author = %q, want the nested Person's name", got)
	}
	if got := rawString(t, item.Data["coverImage"]); got != "https://cdn.example/lorem.png" {
		t.Errorf("seed coverImage = %q", got)
	}
	if !strings.HasPrefix(rawString(t, item.Data["tags"]), "[") {
		t.Errorf("seed tags = %q, want a JSON array", rawString(t, item.Data["tags"]))
	}
	if item.Status != "draft" {
		t.Errorf("seed status = %q, want draft", item.Status)
	}
	if !strings.Contains(item.Source, "/blog/lorem-ipsum") {
		t.Errorf("seed source = %q, want the page it came from", item.Source)
	}

	if len(products.SeedItems) == 0 {
		t.Fatal("products has no seed item")
	}
	if got := rawString(t, products.SeedItems[0].Data["title"]); got != "Widget Pro" {
		t.Errorf("product seed title = %q, want the product's own name, not the brand's", got)
	}
	if got := rawString(t, products.SeedItems[0].Data["price"]); got != "9.99" {
		t.Errorf("product seed price = %q", got)
	}
	if got := rawString(t, products.SeedItems[0].Data["currency"]); got != "EUR" {
		t.Errorf("product seed currency = %q", got)
	}
	if got := rawString(t, products.SeedItems[0].Data["company"]); got != "Acme" {
		t.Errorf("product seed company = %q", got)
	}

	// A sitemap-only collection is not seeded: no API calls prove the shape.
	if len(findCollection(p, "blog").SeedItems) != 0 {
		t.Error("a sitemap-only collection must not be seeded")
	}
}

func TestScanBundleOnlyFrontend(t *testing.T) {
	bundle := `
	const res = await fetch("/api/content/case-studies");
	const card = { coverImage: "", note: "" };
	const card2 = { coverImage: "" };
	const stray = { readingTime: "" };
	`
	srv := newFixtureFrontend(t, fixtureOpts{bundle: bundle, shell: true})
	p, err := testScanner(Config{}).Scan(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("Scan returned %v", err)
	}

	cs := findCollection(p, "case-studies")
	if cs == nil {
		t.Fatalf("case-studies was not proposed; got %v", collectionSlugsOf(p))
	}
	cover := findField(cs, "coverImage")
	if cover == nil {
		t.Fatal("coverImage was not proposed from the bundle vocabulary")
	}
	if cover.Confidence > 0.75 {
		t.Errorf("bundle-only confidence = %.2f, want it discounted (no page corroboration)", cover.Confidence)
	}
	if findField(cs, "duration") != nil {
		t.Error("a name seen once in the bundle must not become a field")
	}
	if !hasSignal(p, "bundle") {
		t.Error("the bundle scan should be reported as a signal")
	}
	if !containsSubstring(p.Warnings, "sitemap") {
		t.Errorf("warnings = %v, want the missing sitemap called out", p.Warnings)
	}
	if cs.SeedItems != nil {
		t.Error("nothing should be seeded without a sample page")
	}
}

func TestScanPageWithoutSignals(t *testing.T) {
	srv := newFixtureFrontend(t, fixtureOpts{plain: true})
	p, err := testScanner(Config{}).Scan(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("Scan returned %v", err)
	}
	if len(p.Collections) != 0 {
		t.Errorf("collections = %v, want none", collectionSlugsOf(p))
	}
	if len(p.Warnings) < 2 {
		t.Errorf("warnings = %v, want the missing bundle and sitemap called out", p.Warnings)
	}
	if p.Strategy != "HTML head only" {
		t.Errorf("Strategy = %q", p.Strategy)
	}
}

func TestScanRejectsPrivateTargetsUnlessAllowed(t *testing.T) {
	srv := newFixtureFrontend(t, fixtureOpts{bundle: fixtureBundle, shell: true})
	// The fixture is on 127.0.0.1: with the guard on (the production default),
	// scanning it must be refused rather than attempted.
	guarded := NewScanner(Config{})
	if _, err := guarded.Scan(context.Background(), srv.URL); err == nil {
		t.Fatal("scanning a loopback address must be refused when the guard is on")
	} else if !IsBlocked(err) {
		t.Fatalf("error = %v, want *BlockedError", err)
	}
}

func TestScanReportsHTTPFailure(t *testing.T) {
	srv := newFixtureFrontend(t, fixtureOpts{plain: true})
	_, err := testScanner(Config{}).Scan(context.Background(), srv.URL+"/does-not-exist")
	if err == nil {
		t.Fatal("a 404 entry page must fail the scan")
	}
	if IsBlocked(err) {
		t.Fatalf("a 404 is not a blocked URL: %v", err)
	}
}

func TestScanKeepsGoingWhenTheSitemapIsAnIndex(t *testing.T) {
	var srv *httptest.Server
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		base := "http://" + r.Host
		switch r.URL.Path {
		case "/":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprintf(w, `<!doctype html><html><head><title>Index Site</title><script src="/app.js"></script></head><body></body></html>`)
		case "/app.js":
			w.Header().Set("Content-Type", "application/javascript")
			fmt.Fprint(w, `fetch("/api/content/guides"); const g={title:"",excerpt:"",excerpt:""};`)
		case "/sitemap.xml":
			w.Header().Set("Content-Type", "application/xml")
			fmt.Fprintf(w, `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>%s/sitemap-pages.xml</loc></sitemap></sitemapindex>`, base)
		case "/sitemap-pages.xml":
			w.Header().Set("Content-Type", "application/xml")
			fmt.Fprintf(w, `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>%s/guides/intro</loc></url><url><loc>%s/guides/advanced</loc></url></urlset>`, base, base)
		case "/guides/intro":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, `<!doctype html><html><head><title>Intro</title><script type="application/ld+json">{"@context":"https://schema.org","@type":"TechArticle","headline":"Intro","datePublished":"2026-01-02T00:00:00Z"}</script></head><body></body></html>`)
		default:
			http.NotFound(w, r)
		}
	})
	srv = httptest.NewServer(mux)
	defer srv.Close()

	p, err := testScanner(Config{}).Scan(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("Scan returned %v", err)
	}
	if findCollection(p, "guides") == nil {
		t.Fatalf("guides was not proposed; got %v", collectionSlugsOf(p))
	}
	if p.PagesFetched == 0 {
		t.Error("the nested sitemap URLs were not sampled for page evidence")
	}
}

// ------------------------------------------------------------------ helpers

func collectionSlugsOf(p *Proposal) []string {
	out := make([]string, 0, len(p.Collections))
	for _, c := range p.Collections {
		out = append(out, c.Slug)
	}
	return out
}

// rawString reads a seed value: strings decode to themselves, anything else is
// compared as its JSON text ("9.99", "[\"a\"]").
func rawString(t *testing.T, raw json.RawMessage) string {
	t.Helper()
	if raw == nil {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return s
	}
	return strings.TrimSpace(string(raw))
}

func containsSubstring(list []string, want string) bool {
	for _, s := range list {
		if strings.Contains(s, want) {
			return true
		}
	}
	return false
}

func hasWarnings(p *Proposal) bool { return len(p.Warnings) > 0 }

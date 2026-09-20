// Command fakefrontend is a test-only stand-in for a deployed frontend.
//
// It imitates the shape the schema scanner has to cope with in the wild: a
// client-rendered shell whose real information lives in the app bundle, a
// robots.txt + sitemap index pair, and two detail pages carrying JSON-LD. The
// //_debug/hits endpoint reports which paths were actually requested, so the
// e2e suite can prove the scanner fetched the bundle and the sample pages
// instead of assuming it did.
//
// Never run this in production.
//
//	PORT=9200 go run ./e2e/fakefrontend
//
// BARE=1 serves the opposite shape instead: one static page with no bundle, no
// sitemap and no JSON-LD, so a scan of it can infer no collection at all.
//
//	PORT=9201 BARE=1 go run ./e2e/fakefrontend
package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"sort"
	"sync"
)

// bundle is what a real React app compiles down to: two call sites for the
// blog collection, one for products, plus the field names its components read.
const bundle = `
const API = "/api/content/";
export async function listPosts() {
  const res = await fetch("/api/content/blog-posts?populate=*&limit=20");
  return res.json();
}
export async function getPost(slug) {
  const res = await fetch("/api/content/blog-posts/" + slug + "?limit=1");
  return res.json();
}
export async function listProducts() {
  const res = await fetch("/api/content/products?status=published");
  return res.json();
}
const postCard = { title: "", excerpt: "", coverImage: "", publishedAt: "", author: "", tags: [] };
const postHero = { excerpt: "", coverImage: "" };
const footer = { newsletterTitle: "", copyrightYear: "" };
export { postCard, postHero, footer };
`

const blogJSONLD = `{
  "@context": "https://schema.org",
  "@type": "BlogPosting",
  "headline": "Hello from Vercel",
  "description": "How this site was deployed and wired to a headless CMS.",
  "datePublished": "2026-08-14T09:30:00Z",
  "author": { "@type": "Person", "name": "Ada Lovelace" },
  "image": "https://cdn.example/blog/hello.png",
  "keywords": "deploy, vercel, cms",
  "articleBody": "The body of the post."
}`

const productJSONLD = `{
  "@context": "https://schema.org",
  "@type": "Product",
  "name": "Aurora Lamp",
  "description": "A warm, dimmable desk lamp.",
  "image": "https://cdn.example/products/aurora.png",
  "sku": "AUR-001",
  "brand": { "@type": "Brand", "name": "Lumen" },
  "offers": { "@type": "Offer", "price": "129.50", "priceCurrency": "EUR" }
}`

type server struct {
	mu   sync.Mutex
	hits map[string]int
}

func (s *server) hit(path string) {
	s.mu.Lock()
	s.hits[path]++
	s.mu.Unlock()
}

func (s *server) snapshot() map[string]int {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]int, len(s.hits))
	for k, v := range s.hits {
		out[k] = v
	}
	return out
}

func writeHTML(w http.ResponseWriter, body string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	fmt.Fprint(w, body)
}

func main() {
	srv := &server{hits: map[string]int{}}
	port := os.Getenv("PORT")
	if port == "" {
		port = "9200"
	}
	// A site the scanner can infer nothing from. Real deployments look like this
	// (a hand-written portfolio, a landing page): the proposal comes back empty,
	// and the API still has to answer with arrays — an empty list marshaled as
	// null is what once took the studio down instead of showing "nothing found".
	bare := os.Getenv("BARE") == "1"

	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		srv.hit(r.URL.Path)
		if bare {
			if r.URL.Path != "/" {
				http.NotFound(w, r)
				return
			}
			writeHTML(w, `<!doctype html><html lang="en"><head><title>Bare Site</title></head><body><h1>Just a heading</h1></body></html>`)
			return
		}
		base := "http://" + r.Host

		switch r.URL.Path {
		case "/":
			writeHTML(w, fmt.Sprintf(`<!doctype html><html lang="en"><head>
<title>Acme Studio</title>
<meta name="description" content="Acme Studio builds things for the web.">
<meta property="og:image" content="%s/assets/og.png">
<meta property="og:title" content="Acme Studio">
<script type="module" src="/assets/index-ab12cd.js"></script>
</head><body><div id="root"></div></body></html>`, base))

		case "/assets/index-ab12cd.js":
			w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
			fmt.Fprint(w, bundle)

		case "/robots.txt":
			w.Header().Set("Content-Type", "text/plain")
			fmt.Fprintf(w, "User-agent: *\nAllow: /\nSitemap: %s/sitemap.xml\n", base)

		case "/sitemap.xml":
			// A sitemap index, because that is what most hosts generate.
			w.Header().Set("Content-Type", "application/xml")
			fmt.Fprintf(w, `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>%s/sitemap-content.xml</loc></sitemap></sitemapindex>`, base)

		case "/sitemap-content.xml":
			w.Header().Set("Content-Type", "application/xml")
			fmt.Fprintf(w, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`+
				`<url><loc>%s/</loc></url>`+
				`<url><loc>%s/blog/hello-from-vercel</loc></url>`+
				`<url><loc>%s/blog/second-post</loc></url>`+
				`<url><loc>%s/products/aurora-lamp</loc></url>`+
				`</urlset>`, base, base, base, base)

		case "/blog/hello-from-vercel":
			writeHTML(w, fmt.Sprintf(`<!doctype html><html><head><title>Hello from Vercel | Acme</title>
<meta property="og:image" content="https://cdn.example/blog/hello-og.png">
<script type="application/ld+json">%s</script>
</head><body><div id="root"></div></body></html>`, blogJSONLD))

		case "/blog/second-post":
			writeHTML(w, fmt.Sprintf(`<!doctype html><html><head><title>Second Post | Acme</title>
<meta property="og:image" content="https://cdn.example/blog/second-og.png">
<script type="application/ld+json">%s</script>
</head><body></body></html>`, blogJSONLD))

		case "/products/aurora-lamp":
			writeHTML(w, fmt.Sprintf(`<!doctype html><html><head><title>Aurora Lamp | Acme</title>
<meta property="og:image" content="https://cdn.example/products/aurora-og.png">
<script type="application/ld+json">%s</script>
</head><body></body></html>`, productJSONLD))

		case "/_debug/hits":
			w.Header().Set("Content-Type", "application/json")
			hits := srv.snapshot()
			paths := make([]string, 0, len(hits))
			for p := range hits {
				paths = append(paths, p)
			}
			sort.Strings(paths)
			_ = json.NewEncoder(w).Encode(map[string]any{"hits": hits, "paths": paths})

		default:
			http.NotFound(w, r)
		}
	})

	log.Printf("fake frontend listening on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, mux))
}

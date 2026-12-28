#!/usr/bin/env bash
# E2E: SEO (sitemap, robots) and AI endpoints (fallback mode without GEMINI_API_KEY).
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "SEO: sitemap.xml"

# Seed with a published item (noindex robots must exclude it)
SLUG="e2e-seo-$(uid)"
ROLE=Admin http POST /collections "{\"name\":\"E2E SEO\",\"slug\":\"$SLUG\"}" > /dev/null
PUB_ID=$(ROLE=Editor http POST "/content/$SLUG" '{"data":{"title":"SEO Public Post","featured":true},"status":"published","seo":{"robots":"index, follow"}}' | jq -r '.data.id')
NOINDEX_ID=$(ROLE=Editor http POST "/content/$SLUG" '{"data":{"title":"Hidden Post"},"status":"published","seo":{"robots":"noindex, nofollow"}}' | jq -r '.data.id')

SITEMAP=$(http GET /seo/sitemap.xml)
assert_contains "sitemap is XML"               "$SITEMAP" '<?xml version="1.0"'
assert_contains "sitemap has urlset"           "$SITEMAP" '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
assert_contains "published item in sitemap"    "$SITEMAP" "$SLUG"
assert_contains "featured item gets 0.9"       "$SITEMAP" '<priority>0.9</priority>'

if echo "$SITEMAP" | grep -q "hidden-post"; then
  fail "noindex item excluded from sitemap" "found noindex slug in sitemap"
else
  pass "noindex item excluded from sitemap"
fi
assert_contains "sitemap includes homepage"    "$SITEMAP" "<loc>$BASE_URL/</loc>"

# Tenant sitemap: a named workspace is served, an unknown one is 404.
assert_status "unknown workspace sitemap 404" "/seo/sitemap.xml?workspace=ws_nope" 404
assert_status "default workspace sitemap ok"  "/seo/sitemap.xml?workspace=default" 200
ROBOTS=$(http GET "/seo/robots.txt?workspace=default")
assert_contains "robots points at sitemap" "$ROBOTS" "Sitemap:"

# A canonical URL cannot inject sitemap entries.
ROLE=Editor http POST "/content/$SLUG" '{"data":{"title":"Inject Post"},"status":"published","seo":{"canonicalUrl":"https://example.com/x</loc></url><url><loc>https://evil.example/"}}' > /dev/null
SITEMAP2=$(http GET /seo/sitemap.xml)
if echo "$SITEMAP2" | grep -q '<loc>https://evil.example/</loc>'; then
  fail "canonical cannot inject sitemap entries" "injected loc present"
else
  pass "canonical cannot inject sitemap entries"
fi
assert_contains "injected markup is escaped" "$SITEMAP2" '&lt;/loc&gt;'

section "SEO: robots.txt"

ROBOTS=$(http GET /seo/robots.txt)
assert_contains "robots allows all agents"     "$ROBOTS" "User-agent: \*"
assert_contains "robots disallows admin"       "$ROBOTS" "Disallow: /admin"
assert_contains "robots links sitemap"         "$ROBOTS" "Sitemap: .*sitemap.xml"

section "AI: seo-optimize (smart fallback)"

# "Smart fallback" means no provider could be reached, which is a property of the
# shared database as much as of this shell: a stored provider would outrank the
# environment and send these calls somewhere else entirely.
clear_ai_settings

body=$(ROLE=Editor http POST /ai/seo-optimize '{"title":"Complete Guide to Headless CMS","content":"A long article about headless CMS architecture, APIs, and content modeling.","focusKeyword":"headless cms"}')
assert_json "seo fallback success"             "$body" '.success' "true"
assert_json "seo fallback source"              "$body" '.source' "smart_fallback"
assert_json "metaTitle returned"               "$body" '.data.seo.metaTitle != ""' "true"
assert_json "metaDescription returned"         "$body" '.data.seo.metaDescription != ""' "true"
assert_json "schemaType defaults to Article"   "$body" '.data.seo.schemaType' "Article"

ROLE=Viewer assert_status "viewer cannot seo-optimize" "/ai/seo-optimize" 403 POST '{"title":"X"}' Viewer

section "AI: generate-content (smart fallback)"

body=$(ROLE=Editor http POST /ai/generate-content '{"title":"Why Go Powers Modern Backends","type":"article","tone":"technical"}')
assert_json "generate-content success"         "$body" '.success' "true"
assert_json "generated title echoed"           "$body" '.data.title' "Why Go Powers Modern Backends"
assert_ne "generated content markdown"         "$(echo "$body" | jq -r '.data.content // "null"')" "null"
assert_json "generated excerpt present"        "$body" '.data.excerpt != ""' "true"
assert_json "readTime estimated"               "$body" '.data.readTime >= 1' "true"

body=$(ROLE=Editor http POST /ai/generate-content '{"title":""}')
assert_json "empty title rejected 400"         "$body" '.success' "false"

section "Cleanup"

ROLE=Admin http DELETE "/content/$SLUG/$PUB_ID" > /dev/null
ROLE=Admin http DELETE "/content/$SLUG/$NOINDEX_ID" > /dev/null
ROLE=Admin http DELETE "/collections/$SLUG" > /dev/null
summary

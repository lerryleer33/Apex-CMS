#!/usr/bin/env bash
# E2E: content CRUD, query params (status/search/sort/pagination/fields), batch ops.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "Content: create & read"

SLUG="e2e-content-$(uid)"
ROLE=Admin http POST /collections "{\"name\":\"E2E Content\",\"slug\":\"$SLUG\"}" > /dev/null

body=$(ROLE=Editor http POST "/content/$SLUG" '{"data":{"title":"First Post","excerpt":"alpha","featured":true},"status":"published"}')
assert_json "create item success"             "$body" '.success' "true"
assert_json "create returns slug from title"  "$body" '.data.slug' "first-post"
assert_json "published sets status"           "$body" '.data.status' "published"
assert_ne "publishedAt was set"               "$(echo "$body" | jq -r '.data.publishedAt // "null"')" "null"
ID1=$(echo "$body" | jq -r '.data.id')

body=$(ROLE=Editor http POST "/content/$SLUG" '{"data":{"title":"Second Post","excerpt":"beta"},"status":"draft"}')
ID2=$(echo "$body" | jq -r '.data.id')
assert_json "second item is draft"            "$body" '.data.status' "draft"

body=$(ROLE=Editor http POST "/content/$SLUG" '{"data":{"title":"Third Post","excerpt":"gamma"},"status":"archived"}')
ID3=$(echo "$body" | jq -r '.data.id')

body=$(http GET "/content/$SLUG/$ID1")
assert_json "read single by id"               "$body" '.data.id' "$ID1"
assert_json "read returns data.title"         "$body" '.data.data.title' "First Post"

body=$(http GET "/content/$SLUG/first-post")
assert_json "read single by slug"             "$body" '.data.id' "$ID1"

assert_status "unknown slug returns 404"      "/content/$SLUG/does-not-exist" 404

section "Content: unpublished is not public"
# Anonymous and Viewer readers only ever see published content, whatever
# status filter they ask for; a draft reads as missing, not forbidden.
assert_status "anon cannot read draft by id"   "/content/$SLUG/$ID2" 404
assert_status "viewer cannot read draft"       "/content/$SLUG/$ID2" 404 GET "" Viewer
assert_status "anon cannot read archived"      "/content/$SLUG/$ID3" 404
body=$(curl -s "$BASE/content/$SLUG?status=draft")
assert_json "anon draft filter returns published only" "$body" '[.data[].status] | unique | join(",")' "published"
body=$(curl -s "$BASE/content/$SLUG")
assert_json "anon list is published only"      "$body" '.meta.total' "1"
assert_status "anon cannot list revisions"     "/revisions/$SLUG/$ID1" 401
assert_status "viewer cannot list revisions"   "/revisions/$SLUG/$ID1" 403 GET "" Viewer

section "Content: query parameters"

body=$(http GET "/content/$SLUG?status=published")
assert_json "filter by status: total"         "$body" '.meta.total' "1"
assert_json "filter by status: title"         "$body" '.data[0].data.title' "First Post"

body=$(http GET "/content/$SLUG?search=second")
assert_json "search finds Second Post"        "$body" '.meta.total' "1"

body=$(http GET "/content/$SLUG?search=zzz-nothing")
assert_json "search misses gracefully"        "$body" '.meta.total' "0"

body=$(http GET "/content/$SLUG?sort=createdAt:desc")
assert_json "sort desc: newest first"         "$body" '.data[0].data.title' "Third Post"

body=$(http GET "/content/$SLUG?sort=createdAt:asc")
assert_json "sort asc: oldest first"          "$body" '.data[0].data.title' "First Post"

body=$(http GET "/content/$SLUG?limit=2&page=2&sort=createdAt:asc")
assert_json "pagination page 2: total"        "$body" '.meta.total' "3"
assert_json "pagination page 2: pageCount"    "$body" '.meta.pageCount' "2"
assert_json "pagination page 2: one item"     "$body" '.data | length' "1"

body=$(http GET "/content/$SLUG?fields=title,seo")
assert_json "field projection: title present" "$body" '.data[0].title' "Third Post"
assert_json "field projection: seo present"   "$body" '.data[0].seo.metaTitle' "Third Post"
assert_json "field projection: excerpt absent" "$body" '.data[0] | has("excerpt")' "false"

section "Content: update"

body=$(ROLE=Editor http PUT "/content/$SLUG/$ID2" '{"data":{"excerpt":"beta updated"},"status":"published"}')
assert_json "update merges data"              "$body" '.data.data.excerpt' "beta updated"
assert_json "update preserves untouched field" "$body" '.data.data.title' "Second Post"
assert_json "draft promoted to published"     "$body" '.data.status' "published"

body=$(ROLE=Editor http PUT "/content/$SLUG/$ID2" '{"seo":{"focusKeyword":"e2e keyword"}}')
assert_json "seo patch merges"                "$body" '.data.seo.focusKeyword' "e2e keyword"
assert_json "seo patch preserves metaTitle"   "$body" '.data.seo.metaTitle' "Second Post"

section "Content: batch operations"

# delete ID3 first so the archived-count assertion below is exact
body=$(ROLE=Editor http POST "/content-batch/delete" "{\"ids\":[\"$ID3\"]}")
assert_json "legacy batch delete alias works" "$body" '.deletedCount' "1"
assert_status "deleted item is 404"           "/content/$SLUG/$ID3" 404

body=$(ROLE=Editor http POST /content/batch/status "{\"ids\":[\"$ID1\",\"$ID2\"],\"status\":\"archived\"}")
assert_json "batch status: count"             "$body" '.updatedCount' "2"
body=$(http GET "/content/$SLUG?status=archived")
assert_json "batch status applied"            "$body" '.meta.total' "2"

body=$(ROLE=Editor http POST /content/batch/delete "{\"ids\":[\"$ID1\",\"$ID2\"]}")
assert_json "batch delete: count"             "$body" '.deletedCount' "2"

body=$(ROLE=Editor http POST /content/batch/status '{"ids":[],"status":"draft"}')
assert_json "empty ids rejected"              "$body" '.success' "false"

body=$(ROLE=Editor http POST /content/batch/status "{\"ids\":[\"$ID1\"],\"status\":\"bogus\"}")
assert_json "invalid status rejected"         "$body" '.success' "false"

section "Content: validation & RBAC"

body=$(ROLE=Editor http POST /content/no-such-collection-xyz '{"data":{"title":"X"}}')
assert_json "create in unknown collection"    "$body" '.success' "false"
assert_status "unknown collection returns 404" "/content/no-such-collection-xyz" 404 POST '{"data":{"title":"X"}}' Editor

ROLE=Viewer assert_status "viewer cannot create" "/content/$SLUG" 403 POST '{"data":{"title":"X"}}' Viewer
ROLE=Viewer assert_status "viewer cannot delete" "/content/$SLUG/$ID1" 403 DELETE "" Viewer

# cleanup
ROLE=Admin http DELETE "/collections/$SLUG" > /dev/null

section "Content: schema validation + slug rename + pagination cap"
VSLUG="e2e-valid-$(uid)"
ROLE=Admin http POST /collections "{\"name\":\"E2E Valid\",\"slug\":\"$VSLUG\",\"fields\":[{\"id\":\"f1\",\"name\":\"Title\",\"key\":\"title\",\"type\":\"text\",\"required\":true},{\"id\":\"f2\",\"name\":\"Price\",\"key\":\"price\",\"type\":\"number\"},{\"id\":\"f3\",\"name\":\"Category\",\"key\":\"category\",\"type\":\"select\",\"options\":[\"News\",\"Guides\"]}]}" > /dev/null
body=$(ROLE=Editor http POST "/content/$VSLUG" '{"data":{"title":"Bad Price","price":"ten"},"status":"draft"}')
assert_json "wrong-typed field rejected" "$body" '.success' "false"
body=$(ROLE=Editor http POST "/content/$VSLUG" '{"data":{"title":"Bad Cat","category":"Opinion"},"status":"draft"}')
assert_json "select outside options rejected" "$body" '.success' "false"
body=$(ROLE=Editor http POST "/content/$VSLUG" '{"data":{"price":10},"status":"published"}')
assert_json "publish without required rejected" "$body" '.success' "false"
body=$(ROLE=Editor http POST "/content/$VSLUG" '{"data":{"price":10},"status":"draft"}')
assert_json "incomplete draft allowed" "$body" '.success' "true"
body=$(ROLE=Editor http POST "/content/$VSLUG" '{"data":{"title":"Good","price":10,"category":"News"},"status":"published"}')
assert_json "valid item publishes" "$body" '.success' "true"
GOOD_ID=$(echo "$body" | jq -r '.data.id')
body=$(ROLE=Editor http POST "/content/$VSLUG" '{"data":{"title":"Bad Status"},"status":"live"}')
assert_json "invalid status rejected" "$body" '.success' "false"

# Renaming the collection slug moves its content with it.
COL_ID=$(http GET /collections | jq -r ".data[] | select(.slug==\"$VSLUG\") | .id")
NEWSLUG="$VSLUG-renamed"
body=$(ROLE=Admin http PUT "/collections/$COL_ID" "{\"slug\":\"$NEWSLUG\"}")
assert_json "collection renamed" "$body" '.data.slug' "$NEWSLUG"
body=$(http GET "/content/$NEWSLUG/$GOOD_ID")
assert_json "content followed the rename" "$body" '.data.data.title' "Good"
body=$(http GET "/content/$VSLUG")
assert_json "old slug is empty" "$body" '.meta.total' "0"

# limit is clamped, page is clamped.
body=$(http GET "/content/$NEWSLUG?limit=100000&page=-3")
assert_json "limit clamped to 200" "$body" '.meta.limit' "200"
assert_json "page clamped to 1" "$body" '.meta.page' "1"

summary

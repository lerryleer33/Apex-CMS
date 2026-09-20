#!/usr/bin/env bash
# E2E: scheduled publishing — publishAt validation, background ticker promotion,
# content.publish webhook dispatch, schedule cancellation via publish.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "10 — Scheduled Publishing"

SCHED_TITLE="Sched $(uid)"
SLUG="sched-$(uid)"
WH_ID=""

cleanup() {
  # Best-effort removal of the article + webhook created by this run.
  [ -n "$WH_ID" ] && ROLE=Admin http DELETE "/webhooks/$WH_ID" > /dev/null 2>&1 || true
  ROLE=Admin http DELETE "/content/articles/$SLUG" > /dev/null 2>&1 || true
}
trap cleanup EXIT

# 1. Validation: publishAt in the past is rejected.
PAST=$(date -u -v-1H +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date -u -d "1 hour ago" +"%Y-%m-%dT%H:%M:%SZ")
body=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"$SCHED_TITLE past\"},\"publishAt\":\"$PAST\"}")
assert_json "past publishAt rejected"        "$body" '.success' "false"

# 2. Validation: publishAt + immediate publish is rejected.
FUTURE=$(date -u -v+1H +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date -u -d "1 hour" +"%Y-%m-%dT%H:%M:%SZ")
body=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"$SCHED_TITLE combo\"},\"status\":\"published\",\"publishAt\":\"$FUTURE\"}")
assert_json "publishAt + publish rejected"   "$body" '.success' "false"

# 3. Create a draft scheduled ~8s in the future.
SOON=$(date -u -v+8S +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date -u -d "8 seconds" +"%Y-%m-%dT%H:%M:%SZ")
body=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"$SCHED_TITLE\"},\"slug\":\"$SLUG\",\"publishAt\":\"$SOON\"}")
assert_json "scheduled draft created"        "$body" '.success' "true"
assert_json "status is draft"                "$body" '.data.status' "draft"
assert_json "publishAt echoed"               "$body" '.data.publishAt != null' "true"

# 4. A scheduled webhook (event content.publish) receives the promotion.
body=$(ROLE=Admin http POST /webhooks '{"name":"E2E Sched Hook","url":"/api/webhooks/mock-receiver","events":["content.publish"],"collections":["*"]}')
assert_json "publish-hook registered"        "$body" '.success' "true"
WH_ID=$(echo "$body" | jq -r '.data.id')

# 5. Wait past the schedule (+ ticker interval headroom), then check status.
sleep 25
body=$(http GET "/content/articles/$SLUG")
assert_json "ticker promoted to published"   "$body" '.data.status' "published"
assert_json "publishedAt stamped"            "$body" '.data.publishedAt != null' "true"
assert_json "publishAt cleared after promo"  "$body" '.data.publishAt' "null"

# 6. The content.publish webhook fired for the promoted item.
sleep 2
PUB_COUNT=$(http GET /webhooks/deliveries | jq -r --arg id "$WH_ID" --arg slug "$SLUG" \
  '[.data[] | select(.webhookId==$id and .event=="content.publish" and .payload.data.slug==$slug)] | length')
assert_eq "content.publish webhook fired"    "$PUB_COUNT" "1"

# 7. Manual publish clears a pending schedule without waiting.
S2="sched-clear-$(uid)"
F2=$(date -u -v+1H +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date -u -d "1 hour" +"%Y-%m-%dT%H:%M:%SZ")
body=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"Sched clear $(uid)\"},\"slug\":\"$S2\",\"publishAt\":\"$F2\"}")
assert_json "second draft scheduled"         "$body" '.success' "true"
body=$(ROLE=Editor http PUT "/content/articles/$S2" '{"status":"published"}')
assert_json "manual publish succeeds"        "$body" '.data.status' "published"
assert_json "manual publish clears schedule" "$body" '.data.publishAt' "null"
ROLE=Admin http DELETE "/content/articles/$S2" > /dev/null

# 8. Scheduling an already-published item is rejected.
body=$(ROLE=Editor http PUT "/content/articles/$SLUG" "{\"publishAt\":\"$FUTURE\"}")
assert_json "cannot schedule published item" "$body" '.success' "false"

# 9. Explicit publishAt:null cancels a pending schedule on a draft.
S3="sched-cancel-$(uid)"
F3=$(date -u -v+1H +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date -u -d "1 hour" +"%Y-%m-%dT%H:%M:%SZ")
body=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"Sched cancel $(uid)\"},\"slug\":\"$S3\",\"publishAt\":\"$F3\"}")
assert_json "cancel-test draft scheduled"    "$body" '.success' "true"
body=$(ROLE=Editor http PUT "/content/articles/$S3" '{"publishAt":null}')
assert_json "publishAt:null cancels schedule" "$body" '.success' "true"
assert_json "schedule gone after cancel"     "$body" '.data.publishAt' "null"
body=$(http GET "/content/articles/$S3")
assert_json "cancel persisted"               "$body" '.data.publishAt' "null"
ROLE=Admin http DELETE "/content/articles/$S3" > /dev/null

summary

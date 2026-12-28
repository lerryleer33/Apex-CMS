#!/usr/bin/env bash
# E2E: webhooks — CRUD, HMAC-signed dispatch, delivery logs, mock receiver, test ping.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "Webhooks: registration & CRUD"

# remove leftovers from previously interrupted runs (they pollute delivery counts)
for id in $(http GET /webhooks | jq -r '.data[] | select(.name | startswith("E2E Hook")) | .id' 2>/dev/null); do
  ROLE=Admin http DELETE "/webhooks/$id" > /dev/null
done

WH_NAME="E2E Hook $(uid)"
SECRET="whsec_e2e_$(uid)"
body=$(ROLE=Admin http POST /webhooks "{\"name\":\"$WH_NAME\",\"url\":\"/api/webhooks/mock-receiver\",\"events\":[\"content.create\",\"content.delete\"],\"collections\":[\"*\"],\"secret\":\"$SECRET\"}")
assert_json "register webhook success"        "$body" '.success' "true"
assert_json "webhook enabled by default"      "$body" '.data.enabled' "true"
WH_ID=$(echo "$body" | jq -r '.data.id')

body=$(ROLE=Admin http PUT "/webhooks/$WH_ID" '{"enabled":false}')
assert_json "disable webhook"                 "$body" '.data.enabled' "false"

body=$(ROLE=Admin http PUT "/webhooks/$WH_ID" '{"enabled":true,"collections":["articles"]}')
assert_json "scoping narrowed to articles"    "$body" '.data.collections[0]' "articles"

ROLE=Editor assert_status "editor cannot update webhook" "/webhooks/$WH_ID" 403 PUT '{"enabled":true}' Editor

section "Webhooks: event dispatch & signature"

# restore scope to * for the dispatch tests, and start from a clean delivery log
ROLE=Admin http PUT "/webhooks/$WH_ID" '{"collections":["*"]}' > /dev/null
ROLE=Admin http DELETE /webhooks/deliveries > /dev/null

ITEM_TITLE="Hook Trigger $(uid)"
body=$(ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"$ITEM_TITLE\"}}")
ITEM_ID=$(echo "$body" | jq -r '.data.id')

sleep 1  # deliveries are async

body=$(http GET /webhooks/deliveries)
assert_json "delivery was logged"             "$body" '.meta.total > 0' "true"
# Other webhooks (seeded wildcard sample, leftovers from other suites) share
# the same delivery log — isolate THIS hook's deliveries before asserting.
mine=$(echo "$body" | jq -c --arg id "$WH_ID" '{data: [.data[] | select(.webhookId==$id)]}')
assert_json "delivery event is content.create" "$mine" '.data[0].event' "content.create"
assert_json "delivery succeeded"              "$mine" '.data[0].status' "success"
assert_json "mock receiver returned 200"      "$mine" '.data[0].statusCode' "200"
assert_ne "payload was signed (HMAC)"         "$(echo "$mine" | jq -r '.data[0].signature // "null"')" "null"

# delivery payload shape (stored in the log)
assert_json "payload contains event"          "$mine" '.data[0].payload.event' "content.create"
assert_json "payload contains collection"     "$mine" '.data[0].payload.collection' "articles"
CREATED_TITLE=$(echo "$mine" | jq -r '.data[0].payload.data.data.title')
assert_eq "payload data carries item title"   "$CREATED_TITLE" "$ITEM_TITLE"

# verify the HMAC ourselves: re-sign the exact delivered bytes with the known secret
STORED_SIG=$(echo "$mine" | jq -r '.data[0].signature')
STORED_TS=$(echo "$mine" | jq -r '.data[0].payload.timestamp')
CREATED_AT=$(echo "$mine" | jq -r '.data[0].payload.data.createdAt')
UPDATED_AT=$(echo "$mine" | jq -r '.data[0].payload.data.updatedAt')
CALC_SIG=$(python3 - "$SECRET" "$STORED_TS" "$CREATED_AT" "$UPDATED_AT" "$ITEM_TITLE" "$ITEM_ID" <<'PYEOF'
import sys, hmac, hashlib, json
secret, ts, created, updated, title, item_id = sys.argv[1:7]
payload = {
    "event": "content.create",
    "timestamp": ts,
    "collection": "articles",
    "data": {
        "id": item_id,
        "collectionSlug": "articles",
        "status": "draft",
        "slug": title.lower().replace(" ", "-"),
        "data": {"title": title},
        "seo": {"metaTitle": title, "metaDescription": "", "focusKeyword": ""},
        "createdAt": created,
        "updatedAt": updated,
    },
}
body = json.dumps(payload, separators=(",", ":")).encode()
print("sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest())
PYEOF
)
assert_eq "HMAC signature verifies" "$STORED_SIG" "$CALC_SIG"

# webhook's last-delivery status is updated after dispatch
body=$(ROLE=Admin http GET /webhooks)
LAST_STATUS=$(echo "$body" | jq -r --arg id "$WH_ID" '[.data[] | select(.id==$id)][0].lastDeliveryStatus')
assert_eq "last delivery status recorded" "$LAST_STATUS" "success"

section "Webhooks: scoping & disabled filters"

# Deliveries from ALL webhooks (incl. the wildcard sample hook) land in the
# same log, so scoping is asserted against THIS hook's deliveries only.
WH_DELIVERIES() {
  http GET /webhooks/deliveries | jq --arg id "$WH_ID" '[.data[] | select(.webhookId==$id)] | length'
}

# re-narrow the scope to articles (the dispatch section restored it to *)
ROLE=Admin http PUT "/webhooks/$WH_ID" '{"collections":["articles"]}' > /dev/null

# hook only listens to articles; create in a fresh collection — no dispatch expected.
# Assert directly: zero deliveries from this hook may reference the unscoped collection.
NSLUG="nohook-$(uid)"
ROLE=Admin http POST /collections "{\"name\":\"NoHook\",\"slug\":\"$NSLUG\"}" > /dev/null
ROLE=Editor http POST "/content/$NSLUG" '{"data":{"title":"Unhooked"}}' > /dev/null
sleep 1
UNSCOPED=$(http GET /webhooks/deliveries | jq --arg id "$WH_ID" --arg col "$NSLUG" '[.data[] | select(.webhookId==$id and .collection==$col)] | length')
assert_eq "no dispatch for unscoped collection" "$UNSCOPED" "0"

# articles deliveries still fire while an *unrelated* collection doesn't.
# Assert on payload title — unique per run, so the create cannot collide with
# leftovers from previous runs (constant titles break on shared databases).
SS_TITLE="Still Scoped $(uid)"
ROLE=Editor http POST /content/articles "{\"data\":{\"title\":\"$SS_TITLE\"}}" > /dev/null
sleep 2
SCOPED_TITLE=$(http GET /webhooks/deliveries | jq -r --arg id "$WH_ID" --arg t "$SS_TITLE" '[.data[] | select(.webhookId==$id and .collection=="articles" and .payload.data.data.title==$t)] | length')
assert_eq "scoped collection still fires" "$SCOPED_TITLE" "1"

# disabled webhook must not fire
ROLE=Admin http PUT "/webhooks/$WH_ID" '{"enabled":false}' > /dev/null
BEFORE=$(WH_DELIVERIES)
ROLE=Editor http POST /content/articles '{"data":{"title":"While Disabled"}}' > /dev/null
sleep 2
AFTER=$(WH_DELIVERIES)
assert_eq "disabled webhook does not fire"    "$AFTER" "$BEFORE"
ROLE=Admin http PUT "/webhooks/$WH_ID" '{"enabled":true}' > /dev/null

section "Webhooks: test ping"

body=$(ROLE=Admin http POST "/webhooks/$WH_ID/test")
assert_json "test ping success"               "$body" '.success' "true"
assert_json "test ping delivered"             "$body" '.delivery.status' "success"
assert_json "test ping event"                 "$body" '.delivery.event' "test.ping"

# unknown webhook id
assert_status "test ping unknown id: 404"     "/webhooks/wh_does_not_exist/test" 404 POST "" Admin

section "Webhooks: deliveries management"

body=$(http GET /webhooks/deliveries)
assert_json "deliveries list has meta"        "$body" '.success' "true"

assert_status "clear logs requires admin"     "/webhooks/deliveries" 403 DELETE "" Editor

body=$(ROLE=Admin http DELETE /webhooks/deliveries)
assert_json "clear logs success"              "$body" '.success' "true"
body=$(http GET /webhooks/deliveries)
assert_json "logs are empty after clear"      "$body" '.meta.total' "0"

section "Webhooks: validation & cleanup"

body=$(ROLE=Admin http POST /webhooks '{"name":"","url":"/api/webhooks/mock-receiver"}')
assert_json "empty name rejected"             "$body" '.success' "false"

body=$(ROLE=Admin http POST /webhooks "{\"name\":\"NoURL $(uid)\"}")
assert_json "missing URL rejected"            "$body" '.success' "false"

# Subscriptions carry signing secrets and deliveries carry payloads: both
# lists are Admin-only, and targets must be public (no SSRF into internal
# services or the cloud metadata endpoint).
assert_status "anonymous cannot list webhooks"   "/webhooks" 401
assert_status "viewer cannot list webhooks"      "/webhooks" 403 GET "" Viewer
assert_status "anonymous cannot list deliveries" "/webhooks/deliveries" 401
assert_status "viewer cannot list deliveries"    "/webhooks/deliveries" 403 GET "" Viewer
body=$(ROLE=Admin http POST /webhooks '{"name":"SSRF","url":"http://169.254.169.254/latest/meta-data/"}')
assert_json "metadata webhook URL rejected"      "$body" '.success' "false"
body=$(ROLE=Admin http POST /webhooks '{"name":"SSRF","url":"http://127.0.0.1:3000/api/auth/users"}')
assert_json "loopback webhook URL rejected"      "$body" '.success' "false"
body=$(ROLE=Admin http POST /webhooks '{"name":"SSRF","url":"/api/auth/users"}')
assert_json "relative non-mock URL rejected"     "$body" '.success' "false"

ROLE=Admin http DELETE "/webhooks/$WH_ID" > /dev/null
assert_status "deleted webhook is 404"        "/webhooks/$WH_ID/test" 404 POST "" Admin
ROLE=Admin http DELETE "/collections/$NSLUG" > /dev/null

# cleanup article created during tests
ROLE=Admin http DELETE "/content/articles/$ITEM_ID" > /dev/null
summary

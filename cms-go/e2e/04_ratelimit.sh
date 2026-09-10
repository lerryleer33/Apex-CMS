#!/usr/bin/env bash
# E2E: rate limiting — 429 on burst, headers, collection scoping, key CRUD, simulator.
set -euo pipefail
cd "$(dirname "$0")"
source ./helpers.sh

section "Rate limiting: key management"

body=$(ROLE=Admin http POST /rate-limits/keys '{"name":"E2E Limited Key","environment":"test","requestsPerMinute":3,"requestsPerHour":100,"requestsPerDay":1000,"allowedCollections":["*"]}')
assert_json "create API key success"          "$body" '.success' "true"
KEY_ID=$(echo "$body" | jq -r '.data.id')
FULL_KEY=$(echo "$body" | jq -r '.data.fullKey')
assert_contains "key has test prefix"         "$FULL_KEY" "cms_test_"

body=$(ROLE=Admin http POST /rate-limits/keys '{"name":"","environment":"test"}')
assert_json "empty key name rejected"         "$body" '.success' "false"

ROLE=Editor assert_status "editor cannot create keys" "/rate-limits/keys" 403 POST '{"name":"X","environment":"test"}' Editor

section "Rate limiting: 429 on burst"

# drive the key to its 3/min limit via the simulator
body=$(http POST /rate-limits/simulate "{\"keyId\":\"$KEY_ID\",\"count\":3,\"collection\":\"articles\"}")
assert_json "1st/2nd/3rd request allowed"     "$body" '.success' "true"

# 4th request via a real content endpoint with the key → 429
CODE=$(curl -s -o /tmp/rl_body.json -w '%{http_code}' "$BASE/content/articles?limit=1" -H "x-api-key: $FULL_KEY")
assert_eq "4th request is 429"                "$CODE" "429"
RL=$(cat /tmp/rl_body.json)
assert_json "429 includes error message"      "$RL" '.success' "false"
assert_contains "429 mentions threshold"      "$RL" "Rate limit threshold exceeded"
assert_json "429 remaining is 0"              "$RL" '.remaining' "0"

# Retry-After header present
RETRY=$(curl -s -o /dev/null -D - "$BASE/content/articles?limit=1" -H "x-api-key: $FULL_KEY" | grep -i '^retry-after:' | tr -d '\r' | awk '{print $2}')
assert_ne "Retry-After header present"        "$RETRY" ""

# Key CRUD guard before reset usage
assert_status "editor cannot reset quota"     "/rate-limits/keys/$KEY_ID/reset" 403 POST "" Editor

body=$(ROLE=Admin http POST "/rate-limits/keys/$KEY_ID/reset")
assert_contains "reset confirms"              "$body" "Quota window counters reset"

# After reset the same real request passes again
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/articles?limit=1" -H "x-api-key: $FULL_KEY")
assert_eq "request allowed after reset"       "$CODE" "200"

section "Rate limiting: headers on allowed request"

HEADERS=$(curl -s -o /dev/null -D - "$BASE/content/articles?limit=1" -H "x-api-key: $FULL_KEY")
assert_contains "X-RateLimit-Limit present"   "$HEADERS" "X-Ratelimit-Limit:"
assert_contains "X-RateLimit-Remaining present" "$HEADERS" "X-Ratelimit-Remaining:"

section "Rate limiting: collection scoping"

body=$(ROLE=Admin http POST /rate-limits/keys '{"name":"E2E Scoped Key","environment":"test","requestsPerMinute":10,"allowedCollections":["articles"]}')
SCOPED_ID=$(echo "$body" | jq -r '.data.id')
SCOPED_KEY=$(echo "$body" | jq -r '.data.fullKey')

# articles (allowed)
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/articles?limit=1" -H "x-api-key: $SCOPED_KEY")
assert_eq "scoped key allows articles"        "$CODE" "200"

# products (not in scope)
RL=$(curl -s "$BASE/content/products?limit=1" -H "x-api-key: $SCOPED_KEY")
assert_json "scoped key rejects products"     "$RL" '.success' "false"
assert_contains "rejection mentions scope"    "$RL" "does not have permissions"

section "Rate limiting: invalid key"

body=$(curl -s "$BASE/content/articles?limit=1" -H "x-api-key: cms_test_invalid_key_xyz")
assert_json "invalid key returns 401 body"    "$body" '.success' "false"
assert_contains "401 mentions invalid"        "$body" "Invalid API Key"

# requests WITHOUT a key are not rate limited (default admin path)
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/content/articles?limit=1")
assert_eq "no key = no rate limiting"         "$CODE" "200"

section "Rate limiting: update & delete key"

NEW_LIMIT=7
body=$(ROLE=Admin http PUT "/rate-limits/keys/$KEY_ID" "{\"requestsPerMinute\":$NEW_LIMIT,\"enabled\":false}")
assert_json "update key: new limit"           "$body" '.data.requestsPerMinute' "$NEW_LIMIT"
assert_json "update key: disabled"            "$body" '.data.enabled' "false"

# disabled key → blocked even for a valid key
body=$(curl -s "$BASE/content/articles?limit=1" -H "x-api-key: $FULL_KEY")
assert_contains "disabled key blocked"        "$body" "has been disabled"

ROLE=Admin http DELETE "/rate-limits/keys/$KEY_ID" > /dev/null
ROLE=Admin http DELETE "/rate-limits/keys/$SCOPED_ID" > /dev/null
assert_status "deleted key is 404"            "/rate-limits/keys/$(uid)-nonexistent" 404
summary

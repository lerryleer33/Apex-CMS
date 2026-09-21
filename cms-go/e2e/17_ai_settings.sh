#!/usr/bin/env bash
# E2E: AI provider settings (Settings → AI & Models).
#
# Proves the promise of the screen: an operator can choose the provider, the
# model and the API key in the studio, and every AI feature follows — with no
# environment variable involved. It also pins the two things that are easy to get
# wrong: the credential never travels back out of the server, and it is sealed
# with a key derived from JWT_SECRET (so a rotated secret is reported, not
# silently ignored).
#
# Servers started here, all against the suite's shared database:
#
#   3400  no AI environment at all — configured entirely through the studio
#   3401  the same database, but a different JWT_SECRET (an unreadable key)
#   3402  an AI provider from the environment only (the deploy-time default)
#   3403  points at a provider that always rejects
#   3404  a provider that takes six seconds, with a two-second heartbeat
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "17 — AI Provider Settings (OpenRouter, Gemini & Qwen)"

# A port block of its own: 9200/9400 are the schema-import and email suites.
FAKE_PORT="${FAKE_AI_PORT:-9500}"
FAKE_FAIL_PORT="${FAKE_AI_FAIL_PORT:-9501}"
# A provider that fails the way Alibaba does when a key meets the wrong region.
FAKE_REGION_PORT="${FAKE_AI_REGION_PORT:-9502}"
# A provider that takes as long as a real one does over a long draft.
FAKE_SLOW_PORT="${FAKE_AI_SLOW_PORT:-9503}"
APP_PORT="${AI_APP_PORT:-3400}"
ROTATED_PORT="${AI_ROTATED_PORT:-3401}"
ENV_PORT="${AI_ENV_PORT:-3402}"
FAIL_PORT="${AI_FAIL_PORT:-3403}"
SLOW_PORT="${AI_SLOW_PORT:-3404}"

FAKE_BIN="/tmp/e2e-fakeai"
APP_LOG="/tmp/e2e-ai-app.log"
ROTATED_LOG="/tmp/e2e-ai-rotated.log"
ENV_LOG="/tmp/e2e-ai-env.log"
FAIL_LOG="/tmp/e2e-ai-fail.log"
REGION_LOG="/tmp/e2e-ai-region.log"
SLOW_LOG="/tmp/e2e-ai-slow.log"

DB_SECRET="sk-or-db-$RANDOM$RANDOM"
ENV_SECRET="sk-or-env-$RANDOM$RANDOM"
SECOND_SECRET="sk-or-reentered-$RANDOM$RANDOM"
QWEN_SECRET="sk-qwen-db-$RANDOM$RANDOM"
MODEL="standin/alpha"
ROTATED_JWT="rotated-server-secret-$RANDOM"

APP_PIDS=()
cleanup() {
  for pid in "${APP_PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  [ -n "${FAKE_PID:-}" ] && kill "$FAKE_PID" 2>/dev/null || true
  [ -n "${FAKE_FAIL_PID:-}" ] && kill "$FAKE_FAIL_PID" 2>/dev/null || true
  [ -n "${FAKE_REGION_PID:-}" ] && kill "$FAKE_REGION_PID" 2>/dev/null || true
  [ -n "${FAKE_SLOW_PID:-}" ] && kill "$FAKE_SLOW_PID" 2>/dev/null || true
}
trap cleanup EXIT

wait_for() { # wait_for <url> <label>
  for _ in $(seq 1 60); do
    curl -s -o /dev/null "$1" && return 0
    sleep 0.3
  done
  fail "$2" "timed out waiting for $1"
  return 1
}

require_free() { # require_free <port>
  if curl -s -o /dev/null --max-time 2 "http://localhost:$1"; then
    local squatter
    squatter=$(curl -s --max-time 2 "http://localhost:$1/api/health" | head -c 160)
    fail "port $1 is free before the suite starts" \
      "something already listens on $1: ${squatter:-<no /api/health>} — stop it and rerun"
    exit 1
  fi
}
for port in "$FAKE_PORT" "$FAKE_FAIL_PORT" "$FAKE_REGION_PORT" "$FAKE_SLOW_PORT" \
  "$APP_PORT" "$ROTATED_PORT" "$ENV_PORT" "$FAIL_PORT" "$SLOW_PORT"; do
  require_free "$port"
done

# ---- 0. The provider stand-ins and the four app instances -------------------
echo "Building the fake AI provider..."
( cd "$SCRIPT_DIR/.." && go build -o "$FAKE_BIN" ./e2e/fakeai ) || {
  echo "FATAL: cannot build the fake AI provider"
  exit 1
}
PORT="$FAKE_PORT" "$FAKE_BIN" > /tmp/e2e-fakeai.log 2>&1 &
FAKE_PID=$!
wait_for "http://localhost:$FAKE_PORT/_debug/requests" "fake AI provider is up" || exit 1

PORT="$FAKE_FAIL_PORT" FAKE_AI_FAIL_WITH=401 "$FAKE_BIN" > /tmp/e2e-fakeai-fail.log 2>&1 &
FAKE_FAIL_PID=$!
wait_for "http://localhost:$FAKE_FAIL_PORT/_debug/requests" "rejecting AI provider is up" || exit 1

# Alibaba's wording, verbatim: a 401 that says the key is wrong while the real
# cause is the endpoint's region. The server has to say something better.
PORT="$FAKE_REGION_PORT" FAKE_AI_FAIL_WITH=401 \
  FAKE_AI_FAIL_MESSAGE='Incorrect API key provided' "$FAKE_BIN" > "$REGION_LOG" 2>&1 &
FAKE_REGION_PID=$!
wait_for "http://localhost:$FAKE_REGION_PORT/_debug/requests" "region-mismatch provider is up" || exit 1

# Six seconds is roughly what a real provider spends on a long draft.
PORT="$FAKE_SLOW_PORT" FAKE_AI_DELAY_MS=6000 "$FAKE_BIN" > /tmp/e2e-fakeai-slow.log 2>&1 &
FAKE_SLOW_PID=$!
wait_for "http://localhost:$FAKE_SLOW_PORT/_debug/requests" "slow AI provider is up" || exit 1

# exec: without it $! is the subshell and killing it orphans the server, which
# then keeps the port and serves the next run's assertions.
start_app() { # start_app <port> <log> [env assignments...]
  local port="$1" logfile="$2"; shift 2
  ( cd "$SCRIPT_DIR/.." && exec env PORT="$port" "$@" ./e2e/cms-server ) > "$logfile" 2>&1 &
  APP_PIDS+=($!)
  wait_for "http://localhost:$port/api/health" "app on port $port is up"
}

# The studio-configured instance: no GEMINI_API_KEY, no OPENROUTER_API_KEY.
start_app "$APP_PORT" "$APP_LOG" OPENROUTER_API_BASE="http://localhost:$FAKE_PORT" || exit 1
# The same database, a different server secret.
start_app "$ROTATED_PORT" "$ROTATED_LOG" JWT_SECRET="$ROTATED_JWT" \
  OPENROUTER_API_BASE="http://localhost:$FAKE_PORT" || exit 1
# The deploy-time default.
start_app "$ENV_PORT" "$ENV_LOG" OPENROUTER_API_KEY="$ENV_SECRET" \
  OPENROUTER_API_BASE="http://localhost:$FAKE_PORT" || exit 1
# A provider that always rejects, so the error path is exercised.
start_app "$FAIL_PORT" "$FAIL_LOG" OPENROUTER_API_KEY="sk-or-failing" \
  OPENROUTER_API_BASE="http://localhost:$FAKE_FAIL_PORT" || exit 1
# The slow provider, with the heartbeat tightened so the difference is visible
# inside a test run instead of after a hundred seconds.
start_app "$SLOW_PORT" "$SLOW_LOG" AI_HEARTBEAT_SECONDS="2" \
  OPENROUTER_API_KEY="sk-or-slow" OPENROUTER_API_BASE="http://localhost:$FAKE_SLOW_PORT" || exit 1

FAKE="http://localhost:$FAKE_PORT"
requests() { curl -s "$FAKE/_debug/requests"; }
reset_requests() { curl -s -o /dev/null "$FAKE/_debug/reset"; }
# The suite's own Admin session: the settings endpoints are Admin-only.
ADMIN_TOKEN=$(curl -s -X POST "http://localhost:$APP_PORT/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"alex.rivera@cms-studio.io","password":"demo1234"}' | jq -r '.data.token // empty')
EDITOR_TOKEN=$(curl -s -X POST "http://localhost:$APP_PORT/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"elena.rostova@cms-studio.io","password":"demo1234"}' | jq -r '.data.token // empty')
VIEWER_TOKEN=$(curl -s -X POST "http://localhost:$APP_PORT/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"marcus.chen@cms-studio.io","password":"demo1234"}' | jq -r '.data.token // empty')

api() { # api <port> <method> <path> [body] [token]
  local port="$1" method="$2" path="$3" body="${4:-}" token="${5:-$ADMIN_TOKEN}"
  if [ -n "$body" ]; then
    curl -s -X "$method" "http://localhost:$port/api$path" \
      -H 'Content-Type: application/json' -H "Authorization: Bearer $token" -d "$body"
  else
    curl -s -X "$method" "http://localhost:$port/api$path" -H "Authorization: Bearer $token"
  fi
}
status_of() { # status_of <port> <method> <path> [token]
  curl -s -o /dev/null -w '%{http_code}' -X "$2" "http://localhost:$1/api$3" \
    -H "Authorization: Bearer ${4:-$ADMIN_TOKEN}"
}

# ---- 0b. Start from a clean slate ------------------------------------------
# The suite's first phase is about a deployment nobody has configured, and the
# database is shared with every other suite and with earlier runs. A leftover row
# would make "nothing is stored" false and would let a save without a key succeed
# by reusing the key from that row.
curl -s -o /dev/null -X DELETE "http://localhost:$APP_PORT/api/settings/ai" -H "Authorization: Bearer $ADMIN_TOKEN"
LEFT=$(api "$APP_PORT" GET /settings/ai)
assert_json "the suite starts with no stored configuration" "$LEFT" '.data.stored' "null"

# ---- 1. Nothing configured anywhere yet ------------------------------------
setup=$(api "$APP_PORT" GET /settings/ai)
assert_json "an unconfigured deployment names no provider" "$setup" '.data.active.provider' "none"
assert_json "and says so plainly"                          "$setup" '.data.active.source' "none"
assert_json "with nothing stored in the database"          "$setup" '.data.stored' "null"
assert_json "and nothing in the environment"               "$setup" '.data.environment.provider' "none"
assert_json "every provider is offered"                    "$setup" '.data.providers | length' "3"
assert_json "OpenRouter is one of them"                    "$setup" '.data.providers[] | select(.id=="openrouter") | .id' "openrouter"
assert_json "Gemini is one of them"                        "$setup" '.data.providers[] | select(.id=="gemini") | .id' "gemini"
assert_json "and Alibaba Qwen is one of them"              "$setup" '.data.providers[] | select(.id=="qwen") | .id' "qwen"
assert_json "with the endpoint it will call"               "$setup" '.data.providers[] | select(.id=="qwen") | .defaultBase' "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"
assert_contains "and the warning that the endpoint is part of the key" \
  "$setup" "bound to the region"
assert_json "nothing is reported as in effect yet"         "$setup" '.data.active.base' ""
assert_json "health reports AI as unavailable" \
  "$(curl -s "http://localhost:$APP_PORT/api/health")" '.capabilities.aiOptimization' "false"

# An unconfigured deployment still answers — locally, and it says so. This is the
# difference that matters: text that merely looks wrong is indistinguishable from
# a bad model, whereas a named reason is something an operator can act on.
unconfigured=$(api "$APP_PORT" POST /ai/generate-content '{"title":"tutorial golang pemula","type":"article"}')
assert_json   "an unconfigured deployment answers locally, not with an error" "$unconfigured" '.source' "smart_fallback"
assert_json   "and names the reason"                        "$unconfigured" '.reason' "not_configured"
assert_json   "with no provider to blame"                  "$unconfigured" '.provider' "none"
assert_contains "the reason names the screen that fixes it" "$unconfigured" "Settings"
# The regression an operator reported as "the AI result is wrong": an Indonesian
# brief produced an English article because the brief was misread as English.
assert_contains "and the local draft stays in the brief's language" \
  "$unconfigured" "## Mengenal tutorial golang pemula"
assert_contains "with its section headings in that language too" \
  "$unconfigured" "Yang perlu disepakati lebih dulu"

# ---- 2. Admin only: a credential is not an Editor's to manage ---------------
# No Authorization header at all — and a header that carries an empty token:
# both must read as "no identity", not as the Admin session this shell holds.
ANON=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT/api/settings/ai")
EMPTY_BEARER=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$APP_PORT/api/settings/ai" -H "Authorization: Bearer ")
assert_eq "an anonymous request is refused (got $ANON)"                 "$ANON" "401"
assert_eq "an empty bearer token is not a session (got $EMPTY_BEARER)"  "$EMPTY_BEARER" "401"
assert_eq "a Viewer is refused"              "$(status_of "$APP_PORT" GET /settings/ai "$VIEWER_TOKEN")" "403"
assert_eq "an Editor is refused too"         "$(status_of "$APP_PORT" GET /settings/ai "$EDITOR_TOKEN")" "403"
assert_eq "an Editor cannot write it either" \
  "$(curl -s -o /dev/null -w '%{http_code}' -X PUT "http://localhost:$APP_PORT/api/settings/ai" \
     -H 'Content-Type: application/json' -H "Authorization: Bearer $EDITOR_TOKEN" \
     -d '{"provider":"openrouter","apiKey":"sk-or-editor"}')" "403"

# ---- 3. Validating input before it is stored -------------------------------
assert_contains "an unknown provider is rejected" \
  "$(api "$APP_PORT" PUT /settings/ai '{"provider":"someone-elses-api","apiKey":"x"}')" "unknown provider"
assert_contains "a key is required, not optional" \
  "$(api "$APP_PORT" PUT /settings/ai '{"provider":"openrouter","model":"x"}')" "API key is required"

# "none" is the sentinel the settings payload uses for "nothing configured
# yet". It is not a provider a client may write, and a client that sends it
# (a form left on the sentinel) has to be told what it may send instead —
# otherwise the operator only learns that something was wrong.
sentinel=$(api "$APP_PORT" PUT /settings/ai '{"provider":"none","apiKey":"x"}')
assert_contains "the 'none' sentinel is not a provider to write" "$sentinel" "unknown provider"
assert_contains "and the error names Gemini as valid"      "$sentinel" "gemini"
assert_contains "and OpenRouter too"                        "$sentinel" "openrouter"

absent=$(api "$APP_PORT" PUT /settings/ai '{"apiKey":"x"}')
assert_contains "a missing provider is named as missing, not as unknown" "$absent" "no provider given"
assert_contains "and it still lists the valid ids"                     "$absent" "openrouter"

# ---- 4. Storing a provider from the studio, with no environment variable ----
reset_requests
saved=$(api "$APP_PORT" PUT /settings/ai \
  "{\"provider\":\"openrouter\",\"model\":\"$MODEL\",\"apiKey\":\"$DB_SECRET\"}")
assert_json "the save is accepted"            "$saved" '.success' "true"
assert_json "and reports the provider in use" "$saved" '.data.provider' "openrouter"
assert_json "with the model that was chosen"  "$saved" '.data.model' "$MODEL"
assert_json "sourced from the database"       "$saved" '.data.source' "database"
assert_eq "the save response never repeats the key" \
  "$(printf '%s' "$saved" | grep -c "$DB_SECRET" || true)" "0"
assert_json "only a short hint of the key is kept" "$saved" '.data.keyHint' "${DB_SECRET: -4}"

stored=$(api "$APP_PORT" GET /settings/ai)
assert_eq "and the key is never in the settings response either" \
  "$(printf '%s' "$stored" | grep -c "$DB_SECRET" || true)" "0"
assert_json "the stored key is reported as usable"  "$stored" '.data.stored.keyState' "ok"
assert_json "the key is marked as set"             "$stored" '.data.stored.keySet' "true"
assert_json "the configuration is now in effect"   "$stored" '.data.active.source' "database"
assert_json "with no environment fallback involved" "$stored" '.data.environment.provider' "none"
assert_json "health now reports AI as available" \
  "$(curl -s "http://localhost:$APP_PORT/api/health")" '.capabilities.aiOptimization' "true"
assert_json "the audit trail records who changed it" "$stored" '.data.stored.updatedBy' "alex.rivera@cms-studio.io"

# ---- 5. The AI endpoints actually go to that provider ----------------------
seo=$(api "$APP_PORT" POST /ai/seo-optimize \
  '{"title":"Setting up a headless CMS","content":"Body copy for the test.","focusKeyword":"headless"}')
assert_json "the SEO endpoint reports the configured provider" "$seo" '.source' "openrouter"
# One shape for both answers. The studio reads data.seo.*, so a provider answer
# that arrived flat was applied to nothing while the fallback's was applied —
# a working model looked like a dead button.
assert_json "and returns what the provider answered, under the same key the fallback uses" \
  "$seo" '.data.seo.metaTitle' "Drafted by the stand-in provider"
assert_json "with the rest of the metadata beside it" \
  "$seo" '.data.seo.schemaType' "Article"

SENT=$(requests)
assert_json "exactly one request reached the provider"     "$SENT" '.count' "1"
assert_json "as an OpenRouter call"                        "$SENT" '.requests[0].shape' "openrouter"
assert_json "bearing the key stored in the studio"         "$SENT" '.requests[0].authorization' "Bearer $DB_SECRET"
assert_json "for the model chosen in the studio"           "$SENT" '.requests[0].model' "$MODEL"
assert_contains "and carrying the prompt"                  "$SENT" "headless"

alt=$(api "$APP_PORT" POST /media/ai-alt-text '{"filename":"hero.jpg","title":"Hero image"}')
assert_json "the media endpoint uses the same provider"    "$alt" '.source' "openrouter"
assert_json "with the provider's alt text"                 "$alt" '.data.altText' "A described image from the stand-in provider"

# ---- 6. The model picker follows the provider ------------------------------
models=$(api "$APP_PORT" GET "/settings/ai/models?provider=openrouter")
assert_json "the catalogue is live, not a guess" "$models" '.data.live' "true"
assert_json "and lists what the provider offers" "$models" '.data.models | length' "2"
assert_json "sorted for the picker"              "$models" '.data.models[0].id' "standin/alpha"

unknown_models=$(api "$APP_PORT" GET "/settings/ai/models?provider=nope")
assert_contains "an unknown provider is refused" "$unknown_models" "unknown provider"

# ---- 7. Testing the connection before and after storing it -----------------
reset_requests
probe=$(api "$APP_PORT" POST /settings/ai/test "")
assert_json "a connection test against the live config succeeds" "$probe" '.data.ok' "true"
assert_json "and names the provider"                             "$probe" '.data.provider' "openrouter"
assert_json "and the model"                                      "$probe" '.data.model' "$MODEL"
assert_ne   "with a measured latency" "$(printf '%s' "$probe" | jq -r '.data.latencyMs')" ""

assert_json "a rejected key is reported as a failure, not a crash" \
  "$(api "$FAIL_PORT" POST /settings/ai/test "")" '.data.ok' "false"
assert_contains "with the provider's own words" \
  "$(api "$FAIL_PORT" POST /settings/ai/test "")" "rejected on purpose"

# ---- 8. The configuration survives a restart, because it is in the database -
# Kill just this suite's studio-configured instance and bring it back with the
# same (empty) environment. Nothing in the process was carrying the key.
OLD_PID="${APP_PIDS[0]}"
kill "$OLD_PID" 2>/dev/null || true
sleep 1
start_app "$APP_PORT" "$APP_LOG" OPENROUTER_API_BASE="http://localhost:$FAKE_PORT" || exit 1

after_restart=$(api "$APP_PORT" GET /settings/ai)
assert_json "after a restart the provider is still the stored one" "$after_restart" '.data.active.source' "database"
assert_json "and the stored key is still readable"                 "$after_restart" '.data.stored.keyState' "ok"
after_restart_ai=$(api "$APP_PORT" POST /ai/seo-optimize '{"title":"After restart","content":"x"}')
assert_json "so AI still works with no environment variable" "$after_restart_ai" '.source' "openrouter"

# ---- 9. Stored settings win over the environment ---------------------------
# Start from nothing stored: phases 4-8 stored a configuration, and this phase is
# about what happens before any of that.
curl -s -o /dev/null -X DELETE "http://localhost:$ENV_PORT/api/settings/ai" -H "Authorization: Bearer $ADMIN_TOKEN"
env_before=$(api "$ENV_PORT" GET /settings/ai)
assert_json "a deployment with an env key reports the environment" "$env_before" '.data.active.source' "environment"
assert_json "and stores nothing"                                   "$env_before" '.data.stored' "null"

reset_requests
env_ai=$(api "$ENV_PORT" POST /ai/seo-optimize '{"title":"Env only","content":"x"}')
assert_json "whose key is what the provider sees" "$(requests)" '.requests[0].authorization' "Bearer $ENV_SECRET"

db_ai=$(api "$ENV_PORT" PUT /settings/ai \
  "{\"provider\":\"openrouter\",\"model\":\"$MODEL\",\"apiKey\":\"$DB_SECRET\"}")
assert_json "a stored configuration is accepted" "$db_ai" '.success' "true"
override=$(api "$ENV_PORT" GET /settings/ai)
assert_json "and now overrides the environment" "$override" '.data.active.source' "database"
assert_json "while the environment is still reported" "$override" '.data.environment.provider' "openrouter"
reset_requests
void=$(api "$ENV_PORT" POST /ai/seo-optimize '{"title":"Overridden","content":"x"}')
assert_json "the override is the key the provider receives" "$(requests)" '.requests[0].authorization' "Bearer $DB_SECRET"

# ---- 10. Rotating JWT_SECRET is reported, never hidden ---------------------
rotated_token=$(curl -s -X POST "http://localhost:$ROTATED_PORT/api/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"alex.rivera@cms-studio.io","password":"demo1234"}' | jq -r '.data.token // empty')
rotated=$(api "$ROTATED_PORT" GET /settings/ai "" "$rotated_token")
assert_json "a server with another JWT_SECRET cannot read the stored key" "$rotated" '.data.stored.keyState' "unreadable"
assert_contains "and says why"                                            "$rotated" "JWT_SECRET"
assert_json "so nothing is in effect on that server"                      "$rotated" '.data.active.source' "none"
assert_json "and it does not pretend to have a key"                       "$rotated" '.data.active.ready' "false"
rotated_ai=$(api "$ROTATED_PORT" POST /ai/seo-optimize '{"title":"Rotated","content":"x"}' "$rotated_token")
assert_json "AI falls back locally instead of failing the request" "$rotated_ai" '.source' "smart_fallback"
assert_json "and reports that no provider could be reached"       "$rotated_ai" '.reason' "not_configured"
assert_contains "naming the rotated secret, not the quality of the draft" \
  "$rotated_ai" "JWT_SECRET"
assert_contains "saving without a key is refused, not silently kept broken" \
  "$(api "$ROTATED_PORT" PUT /settings/ai '{"provider":"openrouter","model":"x"}' "$rotated_token")" \
  "cannot be decrypted"

reentered=$(api "$ROTATED_PORT" PUT /settings/ai \
  "{\"provider\":\"openrouter\",\"model\":\"$MODEL\",\"apiKey\":\"$SECOND_SECRET\"}" "$rotated_token")
assert_json "entering the key again on that server works" "$reentered" '.data.keyState' "ok"
assert_json "and it becomes usable there"                 "$reentered" '.data.source' "database"

# The seal is bound to the secret: the original server can no longer read what
# the rotated one wrote, which is the documented cost of deriving the key.
original_now=$(api "$APP_PORT" GET /settings/ai)
assert_json "the other server now reports that key as unreadable" "$original_now" '.data.stored.keyState' "unreadable"

# ---- 11. Removing the stored configuration ---------------------------------
removed=$(api "$ENV_PORT" DELETE /settings/ai)
assert_json "the stored configuration can be removed" "$removed" '.data.removed' "true"
fallback=$(api "$ENV_PORT" GET /settings/ai)
assert_json "and the deployment falls back to its environment" "$fallback" '.data.active.source' "environment"
assert_json "with nothing left stored"                         "$fallback" '.data.stored' "null"

nothing=$(api "$APP_PORT" DELETE /settings/ai)
assert_json "removing on a deployment that stored nothing is honest about it" "$nothing" '.data.removed' "false"
assert_json "health goes back to reporting no AI provider" \
  "$(curl -s "http://localhost:$APP_PORT/api/health")" '.capabilities.aiOptimization' "false"

# ---- 13. Qwen: the endpoint is part of the credential -----------------------
# Alibaba issues API keys per region, and a key from one region answered by
# another region's endpoint returns 401 "Incorrect API key provided" — which
# reads as a bad key. That is why the endpoint is a setting here rather than a
# deployment variable: an operator can correct it without a redeploy.
reset_requests
qwen_saved=$(api "$APP_PORT" PUT /settings/ai \
  "{\"provider\":\"qwen\",\"model\":\"qwen-plus\",\"apiKey\":\"$QWEN_SECRET\",\"baseUrl\":\"http://localhost:$FAKE_PORT\"}")
assert_json "Qwen can be chosen from the studio"  "$qwen_saved" '.data.provider' "qwen"
assert_json "with an endpoint stored beside it"    "$qwen_saved" '.data.base' "http://localhost:$FAKE_PORT"
assert_eq "and the key is still not echoed back" \
  "$(printf '%s' "$qwen_saved" | grep -c "$QWEN_SECRET" || true)" "0"

qwen_ai=$(api "$APP_PORT" POST /ai/seo-optimize '{"title":"Qwen draft","content":"Body for the test."}')
assert_json "every AI feature follows the chosen provider" "$qwen_ai" '.source' "qwen"
assert_json "and gets the provider's answer"               "$qwen_ai" '.data.seo.metaTitle' "Drafted by the stand-in provider"

SENT=$(requests)
assert_json "exactly one request reached the endpoint" "$SENT" '.count' "1"
assert_json "at the OpenAI-compatible path"            "$SENT" '.requests[0].path' "/chat/completions"
assert_json "bearing the key stored for Qwen"          "$SENT" '.requests[0].authorization' "Bearer $QWEN_SECRET"
assert_json "for the model chosen for Qwen"            "$SENT" '.requests[0].model' "qwen-plus"
# Model Studio rejects JSON-object mode unless the messages say "json"; the
# request has to arrive with both, or every feature would fall back silently.
assert_json "asking for a JSON object"                 "$SENT" '.requests[0].format' "json_object"
assert_contains "with the prompt carrying that word"   "$SENT" "json"

in_effect=$(api "$APP_PORT" GET /settings/ai)
assert_json "the endpoint in effect is shown, not left to be guessed" \
  "$in_effect" '.data.active.base' "http://localhost:$FAKE_PORT"
assert_json "and it is the one stored beside the key" "$in_effect" '.data.stored.base' "http://localhost:$FAKE_PORT"

reset_requests
qwen_probe=$(api "$APP_PORT" POST /settings/ai/test "")
assert_json "the connection test uses that endpoint too" "$qwen_probe" '.data.ok' "true"
assert_json "and names Qwen"                              "$qwen_probe" '.data.provider' "qwen"

# An endpoint is a URL this server will call, so what may be stored is narrower
# than what a URL parser accepts.
assert_contains "a non-http endpoint is refused" \
  "$(api "$APP_PORT" PUT /settings/ai '{"provider":"qwen","model":"qwen-plus","apiKey":"sk-q","baseUrl":"file:///etc/passwd"}')" \
  "must start with http"
assert_contains "an endpoint with no host is refused" \
  "$(api "$APP_PORT" PUT /settings/ai '{"provider":"qwen","model":"qwen-plus","apiKey":"sk-q","baseUrl":"https://"}')" \
  "must include a host"
assert_contains "credentials inside the endpoint are refused" \
  "$(api "$APP_PORT" PUT /settings/ai '{"provider":"qwen","model":"qwen-plus","apiKey":"sk-q","baseUrl":"https://user:pass@example.com/v1"}')" \
  "must not embed credentials"
assert_contains "and something that is not a URL at all" \
  "$(api "$APP_PORT" PUT /settings/ai '{"provider":"qwen","model":"qwen-plus","apiKey":"sk-q","baseUrl":"dashscope-intl.aliyuncs.com"}')" \
  "base URL"

after_bad=$(api "$APP_PORT" GET /settings/ai)
assert_json "a refused endpoint leaves the working configuration alone" \
  "$after_bad" '.data.stored.base' "http://localhost:$FAKE_PORT"
assert_json "and its key is still readable" "$after_bad" '.data.stored.keyState' "ok"

# Now the failure this whole feature exists for: a good key against the wrong
# region's endpoint.
api "$APP_PORT" PUT /settings/ai \
  "{\"provider\":\"qwen\",\"model\":\"qwen-plus\",\"apiKey\":\"$QWEN_SECRET\",\"baseUrl\":\"http://localhost:$FAKE_REGION_PORT\"}" > /dev/null
region_probe=$(api "$APP_PORT" POST /settings/ai/test "")
assert_json "a key meeting the wrong region is a failure, not a crash" "$region_probe" '.data.ok' "false"
assert_contains "the refusal is kept in the provider's own words"      "$region_probe" "Incorrect API key provided"
assert_contains "and explained as a region mismatch, not a bad key"    "$region_probe" "region"

reset_requests
api "$APP_PORT" PUT /settings/ai \
  "{\"provider\":\"qwen\",\"model\":\"qwen-plus\",\"apiKey\":\"$QWEN_SECRET\",\"baseUrl\":\"http://localhost:$FAKE_PORT\"}" > /dev/null
recovered=$(api "$APP_PORT" POST /ai/seo-optimize '{"title":"After the detour","content":"x"}')
assert_json "correcting the endpoint needs no redeploy" "$recovered" '.source' "qwen"
assert_json "and the request reaches the right place"   "$(requests)" '.requests[0].model' "qwen-plus"

# ---- 14. When the provider refuses, the answer says so ----------------------
# A rejected call still returns a draft, because failing the request would only
# lose the operator's work. What it must not do is present that draft as the
# model's answer: the reason, the provider and the provider's own words travel
# with it, which is the whole difference between "the AI is bad" and "the AI
# could not be reached".
#
# The refusing provider is installed through the studio rather than started as
# another app instance: a stored configuration outranks the environment, so a
# second deployment would have used this suite's own stored Qwen instead — which
# is exactly the trap this section is meant to catch, not repeat.
api "$APP_PORT" PUT /settings/ai \
  "{\"provider\":\"openrouter\",\"model\":\"$MODEL\",\"apiKey\":\"sk-or-failing\",\"baseUrl\":\"http://localhost:$FAKE_FAIL_PORT\"}" > /dev/null
refused=$(api "$APP_PORT" POST /ai/generate-content '{"title":"panduan deploy aplikasi","type":"article"}')
assert_json   "a refused call still returns a draft"        "$refused" '.source' "smart_fallback"
assert_json   "but reports the provider as the cause"       "$refused" '.reason' "provider_error"
assert_json   "and names which provider refused"            "$refused" '.provider' "openrouter"
assert_contains "with the status it returned"               "$refused" "401"
assert_contains "and its own words, kept intact"            "$refused" "rejected on purpose by the stand-in provider"
assert_contains "while the draft still follows the brief"   "$refused" "## Mengenal panduan deploy aplikasi"

# A provider that does answer carries no reason at all: the field means "this was
# produced locally", so its absence is what tells the studio the model spoke.
api "$APP_PORT" PUT /settings/ai \
  "{\"provider\":\"qwen\",\"model\":\"qwen-plus\",\"apiKey\":\"$QWEN_SECRET\",\"baseUrl\":\"http://localhost:$FAKE_PORT\"}" > /dev/null
healthy=$(api "$APP_PORT" POST /ai/generate-content '{"title":"Set up scheduled publishing","type":"article"}')
assert_json "a provider that answers is not labelled as a fallback" "$healthy" '.source' "qwen"
assert_json "and reports no reason for falling back" \
  "$healthy" 'has("reason") | not' "true"

# ---- 15. A slow generation stays a live connection --------------------------
# A draft takes about thirty seconds, and the provider sends nothing until it is
# finished — so for that whole time the origin is silent. Cloudflare, and most
# proxies, read silence as a dead origin: at 100 seconds it drops the request and
# answers the browser with its own HTML error page, which the studio can only
# report as "Unexpected token '<'". A healthy generation then looks like a
# failure. The server therefore writes a newline every heartbeat while it waits
# (valid JSON padding, so the client parses the real answer unchanged).
#
# The stand-in provider is slowed to six seconds and one instance's heartbeat is
# tightened to two, so what a hundred seconds would prove is measurable here.
#
# First the other half of the promise: an answer that arrives quickly is not
# padded at all, so it keeps its own status code, its Content-Length and its
# caching. That request uses the fast provider section 14 left configured.
fast_body=/tmp/e2e-fast-ai-body.json
curl -s -o "$fast_body" -X POST "http://localhost:$APP_PORT/api/ai/generate-content" \
  -H 'Content-Type: application/json' -H "Authorization: Bearer $ADMIN_TOKEN" \
  -d '{"title":"A quick answer","type":"article"}' > /dev/null
assert_eq "a quick answer starts with JSON, with no heartbeat in front of it" \
  "$(head -c 1 "$fast_body" | od -An -tx1 | tr -d ' \n')" "7b"

# Now the slow one. The configuration is overwritten rather than removed, so the
# suite still leaves the row behind that its last assertion expects to delete.
api "$APP_PORT" PUT /settings/ai \
  "{\"provider\":\"openrouter\",\"model\":\"$MODEL\",\"apiKey\":\"sk-or-slow\",\"baseUrl\":\"http://localhost:$FAKE_SLOW_PORT\"}" > /dev/null
slow_setup=$(api "$APP_PORT" GET /settings/ai)
assert_json "the six-second provider is the one now configured" \
  "$slow_setup" '.data.stored.base' "http://localhost:$FAKE_SLOW_PORT"

slow_body=/tmp/e2e-slow-ai-body.json
timing=$(curl -s -o "$slow_body" -w '%{time_starttransfer} %{time_total}' \
  -X POST "http://localhost:$SLOW_PORT/api/ai/generate-content" \
  -H 'Content-Type: application/json' -H "Authorization: Bearer $ADMIN_TOKEN" \
  -d '{"title":"Why a slow model must not look dead","type":"article"}')
first_byte="${timing%% *}"
total="${timing##* }"

assert_eq "the wait is visible: the first byte is a heartbeat, not the answer" \
  "$(head -c 1 "$slow_body" | od -An -tx1 | tr -d ' \n')" "0a"
if awk "BEGIN{exit !($first_byte < 4)}"; then
  pass "bytes reach the client ${first_byte}s in, while the provider is still writing"
else
  fail "bytes reach the client before the provider finishes" \
    "first byte at ${first_byte}s, provider answers at ~6s — the wait was silent, which is what a proxy kills"
fi
if awk "BEGIN{exit !($total > 5)}"; then
  pass "and the request did wait for the slow provider (${total}s total)"
else
  fail "the request waited for the slow provider" "total ${total}s, expected more than 5s"
fi
assert_json "the slow answer is the provider's, not a local fallback" \
  "$(cat "$slow_body")" '.source' "openrouter"
assert_json "with no reason attached to it" \
  "$(cat "$slow_body")" 'has("reason") | not' "true"
assert_contains "and it carries the draft that took so long" \
  "$(cat "$slow_body")" "Draft from the stand-in provider"
assert_json "the slow provider is the one that was asked" \
  "$(curl -s "http://localhost:$FAKE_SLOW_PORT/_debug/requests")" '.count >= 1' "true"

# Leave the shared database as this suite found it: a stored configuration that
# points at a stand-in provider would follow every later suite around.
left_behind=$(api "$APP_PORT" DELETE /settings/ai)
assert_json "the suite leaves no stored provider behind" "$left_behind" '.data.removed' "true"

summary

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
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "17 — AI Provider Settings (OpenRouter & Gemini)"

# A port block of its own: 9200/9400 are the schema-import and email suites.
FAKE_PORT="${FAKE_AI_PORT:-9500}"
FAKE_FAIL_PORT="${FAKE_AI_FAIL_PORT:-9501}"
APP_PORT="${AI_APP_PORT:-3400}"
ROTATED_PORT="${AI_ROTATED_PORT:-3401}"
ENV_PORT="${AI_ENV_PORT:-3402}"
FAIL_PORT="${AI_FAIL_PORT:-3403}"

FAKE_BIN="/tmp/e2e-fakeai"
APP_LOG="/tmp/e2e-ai-app.log"
ROTATED_LOG="/tmp/e2e-ai-rotated.log"
ENV_LOG="/tmp/e2e-ai-env.log"
FAIL_LOG="/tmp/e2e-ai-fail.log"

DB_SECRET="sk-or-db-$RANDOM$RANDOM"
ENV_SECRET="sk-or-env-$RANDOM$RANDOM"
SECOND_SECRET="sk-or-reentered-$RANDOM$RANDOM"
MODEL="standin/alpha"
ROTATED_JWT="rotated-server-secret-$RANDOM"

APP_PIDS=()
cleanup() {
  for pid in "${APP_PIDS[@]:-}"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  [ -n "${FAKE_PID:-}" ] && kill "$FAKE_PID" 2>/dev/null || true
  [ -n "${FAKE_FAIL_PID:-}" ] && kill "$FAKE_FAIL_PID" 2>/dev/null || true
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
for port in "$FAKE_PORT" "$FAKE_FAIL_PORT" "$APP_PORT" "$ROTATED_PORT" "$ENV_PORT" "$FAIL_PORT"; do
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
assert_json "both providers are offered"                   "$setup" '.data.providers | length' "2"
assert_json "OpenRouter is one of them"                    "$setup" '.data.providers[] | select(.id=="openrouter") | .id' "openrouter"
assert_json "health reports AI as unavailable" \
  "$(curl -s "http://localhost:$APP_PORT/api/health")" '.capabilities.aiOptimization' "false"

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
assert_json "and returns what the provider answered"           "$seo" '.data.metaTitle' "Drafted by the stand-in provider"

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

summary

#!/usr/bin/env bash
# Shared helpers for the CMS end-to-end test suite.

# --- counters ---
PASS=0
FAIL=0
FAILED_TESTS=()

pass() { PASS=$((PASS+1)); printf '  %b✓%b %s\n' "$GREEN" "$NC" "$1"; }
fail() { FAIL=$((FAIL+1)); FAILED_TESTS+=("$1"); printf '  %b✗%b %s\n' "$RED" "$NC" "$1"; printf '      %b→ %s%b\n' "$RED" "$2" "$NC"; }

section() { echo; printf '%b━━━ %s ━━━%b\n' "$BOLD" "$1" "$NC"; }

summary() {
  echo
  echo "${BOLD}════════════════════════════════════${NC}"
  echo "  ${GREEN}$PASS passed${NC}, ${RED}$FAIL failed${NC}"
  if [ ${#FAILED_TESTS[@]} -gt 0 ]; then
    echo
    echo "Failed tests:"
    for t in "${FAILED_TESTS[@]}"; do echo "  ${RED}•${NC} $t"; done
  fi
  echo "${BOLD}════════════════════════════════════${NC}"
  [ "$FAIL" -eq 0 ]
}

# --- colors ---
if [ -t 1 ]; then
  GREEN='\033[0;32m'; RED='\033[0;31m'; BOLD='\033[1m'; NC='\033[0m'
else
  GREEN=''; RED=''; BOLD=''; NC=''
fi

BASE="${BASE:-http://localhost:3000/api}"
BASE_URL="${BASE_URL:-http://localhost:3000}"

# --- HTTP helpers ---
# jq availability is assumed; asserted by the runner.
http() { # method path [json-body] [extra-header...]
  local method="$1" path="$2" body="${3:-}"; shift 3 2>/dev/null || shift "$#"
  if [ -n "$body" ]; then
    curl -s -X "$method" "$BASE$path" -H 'Content-Type: application/json' \
      ${ROLE:+-H "x-user-role: $ROLE"} "$@" -d "$body"
  else
    curl -s -X "$method" "$BASE$path" \
      ${ROLE:+-H "x-user-role: $ROLE"} "$@"
  fi
}

# assert_eq <description> <actual> <expected>
assert_eq() {
  if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "expected '$3', got '$2'"; fi
}

# assert_contains <description> <haystack> <needle>
assert_contains() {
  if echo "$2" | grep -q "$3"; then pass "$1"; else fail "$1" "'$3' not found in: $(echo "$2" | head -c 200)"; fi
}

# assert_json <description> <json> <jq-filter> <expected>
assert_json() {
  local actual
  actual=$(echo "$2" | jq -r "$3" 2>/dev/null)
  assert_eq "$1" "$actual" "$4"
}

# assert_ne <description> <actual> <not-expected>
assert_ne() {
  if [ "$2" != "$3" ]; then pass "$1"; else fail "$1" "value should not be '$3'"; fi
}

# assert_status <description> <path> <expected-status> [method] [body] [role]
assert_status() {
  local desc="$1" path="$2" want="$3" method="${4:-GET}" body="${5:-}" role="${6:-}"
  local args=(-s -o /dev/null -w '%{http_code}' -X "$method" "$BASE$path")
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' -d "$body")
  [ -n "$role" ] && args+=(-H "x-user-role: $role")
  local got; got=$(curl "${args[@]}")
  assert_eq "$desc" "$got" "$want"
}

# Wait until the API answers on /health (up to ~12s).
wait_for_server() {
  for _ in $(seq 1 40); do
    if curl -s -o /dev/null "$BASE/health"; then return 0; fi
    sleep 0.3
  done
  echo "server failed to start"; return 1
}

# unique suffix for test data
uid() { echo "$(date +%s)$RANDOM" | sha256sum | head -c 8; }

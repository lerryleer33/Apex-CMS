#!/usr/bin/env bash
# E2E suite runner: builds the server, optionally serves dist/, runs all suites
# (with a restart before the persistence suite), and reports pass/fail.
#
# Usage:  ./run.sh [--with-dist]
#   --with-dist  build the frontend, serve it from the binary, and test SPA routes
set -uo pipefail
cd "$(dirname "$0")"

GREEN='\033[0;32m'; RED='\033[0;31m'; BOLD='\033[1m'; NC='\033[0m'
printf '%b━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━%b\n' "$BOLD" "$NC"
printf '%b Modern Headless CMS — E2E Test Suite %b\n' "$BOLD" "$NC"
printf '%b━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━%b\n\n' "$BOLD" "$NC"

for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "missing dependency: $tool"; exit 1; }
done

WITH_DIST=0
[ "${1:-}" = "--with-dist" ] && WITH_DIST=1

# --- preflight: PostgreSQL must be reachable --------------------------------
if ! pg_isready -h localhost -p "${PGPORT:-5432}" >/dev/null 2>&1; then
  echo "PostgreSQL is not running (pg_isready failed)."
  echo "Start it with: brew services start postgresql@16"
  exit 1
fi

# --- build ------------------------------------------------------------------
echo "Building server..."
(cd .. && go build -o e2e/cms-server .) || exit 1
# The MCP suites launch this as a real subprocess, the way Claude Desktop would.
(cd .. && go build -o e2e/cms-mcp ./cmd/cms-mcp) || exit 1

if [ "$WITH_DIST" = 1 ]; then
  if [ ! -f ../dist/index.html ]; then
    echo "dist/ not found — building frontend first..."
    (cd .. && npm run build) || exit 1
  fi
  export SERVE_DIST=1
  export RESTART_CMD="( cd .. && PORT=3000 ./e2e/cms-server > /tmp/e2e-server.log 2>&1 ) & sleep 1"
fi

# The server refuses to boot on the published development JWT secret, so the
# suites sign with their own test-only one (09_auth forges tokens with it).
export JWT_SECRET="${JWT_SECRET:-e2e-test-signing-secret-not-for-production}"
# Demo personas are off by default; the suites log in as them, so opt in.
export SEED_DEMO_USERS="${SEED_DEMO_USERS:-1}"

# --- server lifecycle --------------------------------------------------------
SERVER_PID=""
wait_for_server() {
  for _ in $(seq 1 40); do
    if curl -s -o /dev/null "http://localhost:3000/api/health"; then return 0; fi
    sleep 0.3
  done
  echo "server failed to start"; tail -20 /tmp/e2e-server.log 2>/dev/null; return 1
}

start_server() {
  # Pin the port: the ambient environment may carry PORT (some dev harnesses
  # export PORT=0), and these suites all address localhost:3000.
  ( cd .. && PORT=3000 ./e2e/cms-server > /tmp/e2e-server.log 2>&1 ) &
  SERVER_PID=$!
  wait_for_server || exit 1
}

stop_server() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  pkill -f "e2e/cms-server" 2>/dev/null
  sleep 0.5
  pkill -9 -f "e2e/cms-server" 2>/dev/null
}
trap stop_server EXIT

start_server

# --- run suites ---------------------------------------------------------------
# Suite 07 (persistence/SPA) restarts the server itself via RESTART_CMD;
# the restart kills the pkill-tracked process, so re-arm afterwards.
SUITES=(01_system_collections.sh 02_content.sh 03_webhooks.sh 04_ratelimit.sh 05_media.sh 06_seo_ai.sh 08_media_upload.sh 09_auth.sh 10_scheduled.sh 11_versioning.sh 12_trash.sh 13_s3_storage.sh 14_introspect.sh 15_password_reset.sh 16_password_reset_email.sh 17_ai_settings.sh 18_mcp.sh 19_boot_config.sh 20_web_reader.sh)
[ "$WITH_DIST" = 1 ] && SUITES+=(07_persistence_spa.sh)

FAILED_SUITES=()
for suite in "${SUITES[@]}"; do
  echo
  printf '%b▶ %s%b\n' "$BOLD" "$suite" "$NC"
  if bash "$suite"; then
    :
  else
    FAILED_SUITES+=("$suite")
  fi
done

echo
printf '%b━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━%b\n' "$BOLD" "$NC"
if [ ${#FAILED_SUITES[@]} -eq 0 ]; then
  printf '  %b✓ ALL SUITES PASSED%b\n' "$GREEN" "$NC"
  exit 0
else
  printf '  %b✗ FAILED SUITES:%b\n' "$RED" "$NC"
  for s in "${FAILED_SUITES[@]}"; do printf '    %b•%b %s\n' "$RED" "$NC" "$s"; done
  exit 1
fi

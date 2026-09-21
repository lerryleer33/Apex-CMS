#!/usr/bin/env bash
# E2E: the studio's reading of an API reply.
#
# The bug this guards: a generation outlived the edge's patience, Cloudflare
# answered 524 with its own HTML page, and every screen could only report
# "Unexpected token '<', \"<!DOCTYPE \"... is not valid JSON" — a sentence about
# the parser that hid both the cause and the fix. The reader in
# src/utils/apiResponse.ts names the cause instead, and this suite runs its
# checks so the message cannot quietly regress.
#
# It needs node (with the project's tsx), so it skips with a visible reason
# rather than passing silently on a machine that cannot run it.
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"
ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
TSX="$ROOT/node_modules/.bin/tsx"

section "20 — Studio: reading replies that are not JSON"

if [ ! -x "$TSX" ]; then
  echo "  (skipped) node_modules/.bin/tsx is missing — run npm install to enable this suite"
  summary
  exit $?
fi

out=$( cd "$ROOT" && "$TSX" src/utils/apiResponse.test.ts 2>&1 )
echo "$out"

# The script prints its own ✓/✗ lines; only the tally is asserted here so a
# failure cannot be mistaken for a suite that did not run.
tally=$(echo "$out" | grep -E '[0-9]+ passed, [0-9]+ failed' | tail -1)
if [ -z "$tally" ]; then
  fail "the reader checks ran" "no tally in the output — the script did not finish"
else
  assert_eq "the reader explains every non-JSON reply it meets" \
    "$(echo "$tally" | grep -oE '[0-9]+ failed')" "0 failed"
fi

summary

#!/usr/bin/env bash
# E2E: boot-time configuration reporting.
#
# The thing being tested is the shape of the failure, not a feature. Boot used to
# stop at the first broken setting, so an operator with three problems diagnosed
# them one rebuild at a time: remove the placeholder DATABASE_URL, redeploy, hit
# a missing S3_BUCKET, redeploy again.
#
# This suite pins the replacement — one boot, the whole set — and, just as
# importantly, that the new checks did not turn warnings into outages: a
# published signing secret and a placeholder Admin login still let the server
# start, because refusing to boot over them would trade a security problem for
# downtime.
#
# Every failing case runs with `env -i`, so nothing leaks in from the runner's
# environment or the developer's shell. Without that, "the output names six
# problems" would depend on which variables happened to be set.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/helpers.sh"

section "19 — Boot-time configuration report"

# A port block of its own; 3xxx belongs to the other suites, 9xxx to the
# stand-in services.
BOOT_PORT="${BOOT_CONFIG_PORT:-3500}"
WARN_PORT="${BOOT_WARN_PORT:-3501}"
WARN_LOG="/tmp/e2e-boot-warn.log"

BOOT_OUT=""
BOOT_CODE=0

# boot [env assignments...] — runs the server to completion in an isolated
# environment and captures everything it said. The exit code is the point for
# the failing cases, so it is captured rather than allowed to abort the suite.
boot() {
  local log
  log="$(mktemp "/tmp/e2e-boot.XXXXXX")"
  set +e
  ( cd "$SCRIPT_DIR/.." && exec env -i PATH="$PATH" HOME="${HOME:-/tmp}" PORT="$BOOT_PORT" "$@" ./e2e/cms-server ) > "$log" 2>&1
  BOOT_CODE=$?
  set -e
  BOOT_OUT="$(cat "$log")"
  rm -f "$log"
}

# ---- 1. Every documented placeholder at once --------------------------------
# The shape of a deployment that copied the example environment wholesale — and
# the exact situation that produced one rebuild per problem.
boot DATABASE_URL="postgres://cms:THE_PASSWORD@THE_DB_HOST:5432/cms?sslmode=disable" \
  STORAGE_DRIVER=s3 \
  RESEND_API_KEY="re_kunci_resend_anda" MAIL_FROM="Nama Studio" \
  ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="ganti-dengan-yang-kuat" \
  JWT_SECRET="hasil_openssl_rand_hex_32" \
  AI_PROVIDER=openrouter OPENROUTER_API_KEY="sk-or-v1-..."

assert_eq "a broken deployment refuses to start" "$BOOT_CODE" "1"
assert_contains "the block is labelled as a configuration check" "$BOOT_OUT" "configuration check:"
assert_contains "and says nothing was started" "$BOOT_OUT" "Nothing was started"
assert_contains "and tells the operator to deploy once" "$BOOT_OUT" "then deploy once"

# The headline claim: six areas, one boot. A checker that returned early would
# fail at least one of the next six assertions.
assert_contains "the database problem is reported" "$BOOT_OUT" "\[fatal\] postgres"
assert_contains "the storage problem is reported" "$BOOT_OUT" "\[fatal\] storage"
assert_contains "the mail problem is reported" "$BOOT_OUT" "\[fatal\] mail"
assert_contains "the placeholder Admin login is reported" "$BOOT_OUT" "\[warning\] admin"
assert_contains "the published signing secret is reported" "$BOOT_OUT" "\[fatal\] auth"
assert_contains "the placeholder AI key is reported" "$BOOT_OUT" "\[warning\] ai"

# Both wrong values in the DSN are named in one message: fixing only the host
# would send the operator back for a second round.
assert_contains "the DSN reports its host placeholder" "$BOOT_OUT" "THE_DB_HOST"
assert_contains "and its password placeholder" "$BOOT_OUT" "THE_PASSWORD"
assert_contains "the signing secret comes with its fix" "$BOOT_OUT" "openssl rand -hex 32"

# ---- 2. Independent subsystems fail together --------------------------------
# A database that is down says nothing about whether the media bucket exists.
# Before this change the second failure was invisible until the first was fixed.
boot DATABASE_URL="postgres://cms:real@127.0.0.1:5999/cms?sslmode=disable" \
  STORAGE_DRIVER=s3 S3_ENDPOINT="127.0.0.1:5998" S3_BUCKET=media \
  S3_ACCESS_KEY=k S3_SECRET_KEY=s S3_USE_SSL=false S3_CREATE_BUCKET=false \
  JWT_SECRET="5b1f8c2d9e3a7b4f6c0d2e8a1b3f5c7d9e1a3b5c7d9f1a3b5c7e9d1f3a5b7c9d"

assert_eq "an unreachable deployment refuses to start" "$BOOT_CODE" "1"
assert_contains "the phase is named as startup" "$BOOT_OUT" "startup:"
assert_contains "the database failure is reported" "$BOOT_OUT" "\[fatal\] postgres:"
assert_contains "the storage failure is reported in the same boot" "$BOOT_OUT" "\[fatal\] storage:"
assert_contains "and the storage one is a real reachability error" "$BOOT_OUT" "unreachable"
assert_contains "the count covers both" "$BOOT_OUT" "2 problems (2 fatal)"

# ---- 3. A single problem is still a clean, single report --------------------
# The signing secret is set for real here on purpose: this case is about the
# singular wording of a one-problem report, and an unset JWT_SECRET is a problem
# of its own (case 1 above), which would make the count two and the assertion
# meaningless.
boot DATABASE_URL="postgres://cms:real@THE_DB_HOST:5432/cms" \
  JWT_SECRET="5b1f8c2d9e3a7b4f6c0d2e8a1b3f5c7d9e1a3b5c7d9f1a3b5c7e9d1f3a5b7c9d"

assert_eq "a single misconfiguration still refuses to start" "$BOOT_CODE" "1"
assert_contains "it is reported on its own" "$BOOT_OUT" "1 problem (1 fatal)"
assert_contains "with the placeholder named" "$BOOT_OUT" "THE_DB_HOST"
assert_eq "and no other area is invented alongside it" \
  "$(echo "$BOOT_OUT" | grep -cE '^  [0-9]+\. \[' || true)" "1"

# ---- 4. Warnings never become an outage -------------------------------------
# A placeholder Admin login only warns (no account is seeded), and the
# published signing secret warns instead of stopping the boot only when the
# operator explicitly allows it for local development. This instance reads
# the same database as the rest of the suite.
( cd "$SCRIPT_DIR/.." && exec env PORT="$WARN_PORT" ALLOW_DEV_JWT_SECRET=1 \
    JWT_SECRET="hasil_openssl_rand_hex_32" \
    ADMIN_EMAIL="you@example.com" ADMIN_PASSWORD="ganti-dengan-yang-kuat" \
    ./e2e/cms-server ) > "$WARN_LOG" 2>&1 &
WARN_PID=$!
cleanup_warn() { kill "$WARN_PID" 2>/dev/null || true; }
trap cleanup_warn EXIT

WARN_UP=0
for _ in $(seq 1 40); do
  if curl -s -o /dev/null "http://localhost:$WARN_PORT/api/health"; then WARN_UP=1; break; fi
  sleep 0.3
done
WARN_OUT="$(cat "$WARN_LOG")"

assert_eq "a deployment with warnings only still serves traffic" "$WARN_UP" "1"
assert_contains "and reports the warnings on the way up" "$WARN_OUT" "\[warning\] auth"
assert_contains "including the placeholder Admin login" "$WARN_OUT" "\[warning\] admin"
assert_contains "while saying the boot continues" "$WARN_OUT" "Boot continues"
assert_eq "and never claims nothing started" \
  "$(echo "$WARN_OUT" | grep -c 'Nothing was started' || true)" "0"

# The health endpoint is the outside view of the same state, so it must agree
# with the log: sessions are signed with a secret published in the repository.
assert_json "health agrees the signing secret is not configured" \
  "$(curl -s "http://localhost:$WARN_PORT/api/health")" '.capabilities.jwtSecret' "development"

cleanup_warn
trap - EXIT

summary

# ---- 5. The published signing secret refuses without the opt-in ------------
boot JWT_SECRET=hasil_openssl_rand_hex_32

assert_eq "a placeholder JWT_SECRET refuses to start" "$BOOT_CODE" "1"
assert_contains "and is reported as fatal" "$BOOT_OUT" "\[fatal\] auth"
assert_contains "with the local-development opt-in named" "$BOOT_OUT" "ALLOW_DEV_JWT_SECRET"

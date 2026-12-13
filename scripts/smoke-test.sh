#!/usr/bin/env bash
# Mock Ninja deploy smoke test.
# Usage: ./scripts/smoke-test.sh https://mockninja.com
# Exits non-zero on any failure so Coolify marks the deploy as FAILED.
set -euo pipefail

BASE_URL="${1:-http://localhost:8063}"
FAILURES=0

check() {
  local name="$1"; shift
  if "$@"; then
    echo "PASS: $name"
  else
    echo "FAIL: $name"
    FAILURES=$((FAILURES + 1))
  fi
}

# 1. Home page loads
http_code=$(curl -sL -o /dev/null -w "%{http_code}" "$BASE_URL/")
check "Home page returns 200 (got $http_code)" [ "$http_code" = "200" ]

# 2. Deep link works (SPA fallback)
http_code=$(curl -sL -o /dev/null -w "%{http_code}" "$BASE_URL/login")
check "Deep link /login returns 200 (got $http_code)" [ "$http_code" = "200" ]

# 3. Health endpoint
body=$(curl -s "$BASE_URL/healthz")
check "Health endpoint returns ok (got $body)" [ "$body" = "ok" ]

# 4. A hashed JS asset loads with a JavaScript content type
asset=$(curl -s "$BASE_URL/" | grep -oE '/assets/[^"]+\.js' | head -1)
if [ -n "$asset" ]; then
  ct=$(curl -s -o /dev/null -w "%{content_type}" "$BASE_URL$asset")
  check "Bundled asset $asset loads as JavaScript (got $ct)" echo "$ct" | grep -qi "javascript"
else
  echo "FAIL: no bundled JS asset found in home page HTML"
  FAILURES=$((FAILURES + 1))
fi

# 5. Bundle must not reference localhost APIs
bundle="$html"
bundle=""
for f in $(curl -s "$BASE_URL/" | grep -oE '/assets/[^"]+\.js' | head -3); do
  bundle="$bundle$(curl -s "$BASE_URL$f")"
done
if echo "$bundle" | grep -qE "https?://(localhost|127\\.0\\.0\\.1)"; then
  echo "FAIL: bundle contains hardcoded localhost URLs"
  FAILURES=$((FAILURES + 1))
else
  echo "PASS: no hardcoded localhost URLs in bundle"
fi

if [ "$FAILURES" -gt 0 ]; then
  echo "SMOKE TEST FAILED: $FAILURES check(s) failed"
  exit 1
fi
echo "SMOKE TEST PASSED"

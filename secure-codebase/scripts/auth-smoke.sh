#!/usr/bin/env bash
# Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
# Prompt Summary: "PA3 D2: end-to-end check of the running compose stack with real tokens from the mock issuer"
# AI Contribution: 100% AI generated / 0% human refactored
# Human Modifications: none yet
# Verification: run by hand after "docker compose up --build" (output in SECURITY_NOTES.md)
# Confidence: Medium
#
# Usage: ISSUER_DIR=~/cs763-mock-token-issuer ./scripts/auth-smoke.sh
set -euo pipefail
API=${API:-http://127.0.0.1:3000}
ISSUER_DIR=${ISSUER_DIR:-$HOME/cs763-mock-token-issuer}
PY=python3; [ -x "$ISSUER_DIR/.venv/bin/python" ] && PY="$ISSUER_DIR/.venv/bin/python"
token() { (cd "$ISSUER_DIR" && "$PY" mock_issuer.py issue --sub "$1" --roles "$2"); }
check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "PASS $1 ($3)"; else echo "FAIL $1 (expected $2, got $3)"; FAILED=1; fi
}
FAILED=0
ALICE=$(token alice student); BOB=$(token bob student); CAROL=$(token carol faculty_instructor)
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

check "health without token" 200 "$(code "$API/health")"
check "no token" 401 "$(code "$API/api/v1/projects")"
check "alice token" 200 "$(code -H "Authorization: Bearer $ALICE" "$API/api/v1/projects")"

PROJECT=$(curl -s -H "Authorization: Bearer $ALICE" -H 'Content-Type: application/json' -X POST "$API/api/v1/projects" \
  -d '{"title":"Smoke test","members":[{"name":"Alice","email":"alice@example.edu","role":"student"}],"unit_ids":["lab-sail"]}')
PID=$(echo "$PROJECT" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["id"])')
check "alice creates project" 1 "$([ -n "$PID" ] && echo 1 || echo 0)"
AID=$(curl -s -H "Authorization: Bearer $ALICE" -H 'Content-Type: application/json' -X POST "$API/api/v1/projects/$PID/artifacts/manuscripts" \
  -d '{"title":"Paper"}' | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["id"])')

printf '%%PDF-1.4\nsmoke test manuscript\n' > /tmp/smoke.pdf
F="$API/api/v1/projects/$PID/artifacts/manuscripts/$AID/file"
check "bob upload (not a member)" 403 "$(code -H "Authorization: Bearer $BOB" -F file=@/tmp/smoke.pdf -X POST "$F")"
check "alice uploads a pdf" 201 "$(code -H "Authorization: Bearer $ALICE" -F file=@/tmp/smoke.pdf -X POST "$F")"
printf 'MZ not a pdf' > /tmp/smoke.exe
check "alice uploads an exe" 415 "$(code -H "Authorization: Bearer $ALICE" -F file=@/tmp/smoke.exe -X POST "$F")"
check "alice downloads" 200 "$(code -H "Authorization: Bearer $ALICE" "$F")"
check "carol (instructor) downloads" 200 "$(code -H "Authorization: Bearer $CAROL" "$F")"
check "bob downloads (not a member)" 403 "$(code -H "Authorization: Bearer $BOB" "$F")"
check "bob zip" 403 "$(code -H "Authorization: Bearer $BOB" "$API/api/v1/projects/$PID/artifacts/manuscripts/download")"
check "bob deletes project" 403 "$(code -H "Authorization: Bearer $BOB" -X DELETE "$API/api/v1/projects/$PID")"
curl -sD - -o /dev/null "$API/health" | grep -qi '^x-powered-by' && { echo "FAIL x-powered-by present"; FAILED=1; } || echo "PASS no x-powered-by"

# negative tokens from the mock issuer (accept = 2xx, reject = 401)
(cd "$ISSUER_DIR" && "$PY" mock_issuer.py negative --out /tmp/negative-tokens.json)
"$PY" - "$API" <<'PY' || FAILED=1
import json, sys, urllib.request, urllib.error
api = sys.argv[1]
data = json.load(open("/tmp/negative-tokens.json"))
bad = 0
for name, item in data.items():  # {"valid": {"expect": "accept", "token": "..."}, ...}
    if not isinstance(item, dict) or "token" not in item: continue
    req = urllib.request.Request(api + "/api/v1/projects", headers={"Authorization": "Bearer " + item["token"]})
    try: status = urllib.request.urlopen(req).status
    except urllib.error.HTTPError as e: status = e.code
    ok = (status == 200) if item.get("expect") == "accept" else (status == 401)
    print(("PASS" if ok else "FAIL"), name, status); bad += (not ok)
sys.exit(1 if bad else 0)
PY
exit $FAILED

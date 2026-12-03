#!/usr/bin/env bash
# Tool: Claude Code (claude-sonnet-5-5), autonomous developer agent
# Prompt Summary: "PA4: mint the valid and negative attack tokens into the git-ignored dast/tokens folder"
# AI Contribution: 100% AI generated / 0% human refactored
# Human Modifications: none yet
# Verification: run by hand; tokens checked against the secure stack (results in .ai_logs/agent_task_log.md)
# Language/Stack: Bash / Python 3 (CS763 mock token issuer)
# Confidence: Medium
#
# Usage: ./dast/mint-tokens.sh   (tokens live 1 hour, so re-run it before each test session)
set -euo pipefail
umask 077
ISSUER_DIR=${ISSUER_DIR:-$HOME/cs763-mock-token-issuer}
OUT="$(cd "$(dirname "$0")" && pwd)/tokens"
PY="$ISSUER_DIR/.venv/bin/python"
mkdir -p "$OUT"
# Step 1: we pin issuer, audience and lifetime so shell variables cannot change what we mint.
unset ISSUER AUDIENCE TOKEN_TTL KEYS_DIR
cd "$ISSUER_DIR"

# Step 2: the three real users, each with a correctly signed token.
"$PY" mock_issuer.py issue --sub alice --roles student            > "$OUT/valid_alice.jwt"
"$PY" mock_issuer.py issue --sub bob   --roles student            > "$OUT/valid_bob.jwt"
"$PY" mock_issuer.py issue --sub carol --roles faculty_instructor > "$OUT/valid_carol.jwt"

# Step 3: the issuer's labelled bad tokens, split into one file per token.
"$PY" mock_issuer.py negative --sub alice --other-sub bob | "$PY" -c '
import json, pathlib, sys
out = pathlib.Path(sys.argv[1])
for name, item in json.load(sys.stdin).items():
    prefix = "control" if item["expect"] == "accept" else "neg"
    (out / f"{prefix}_{name}.jwt").write_text(item["token"] + "\n")
' "$OUT"
echo "Minted $(ls "$OUT"/*.jwt | wc -l | tr -d ' ') tokens at $(date -u +%FT%TZ) into $OUT"

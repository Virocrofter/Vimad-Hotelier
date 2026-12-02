#!/bin/bash
# scripts/gp-token.sh <confirmationNumber> <lastName>
# Mints a guest-portal token through the §9.2 challenge flow.
# Dev/test servers return devCode in the challenge response; production
# delivers the code by email, so this helper only works where devCode exists.
set -euo pipefail
CONF="${1:?usage: gp-token.sh <confirmationNumber> <lastName>}"
LN="${2:?usage: gp-token.sh <confirmationNumber> <lastName>}"
API="${VIMAD_API:-http://localhost:3001}"

CH=$(curl -s -X POST "$API/v1/guest-portal/challenge" \
  -H 'Content-Type: application/json' \
  -d "{\"confirmationNumber\":\"$CONF\",\"lastName\":\"$LN\"}")
CID=$(printf '%s' "$CH" | python3 -c 'import sys,json; print(json.load(sys.stdin)["data"]["challengeId"])')
CODE=$(printf '%s' "$CH" | python3 -c 'import sys,json; print(json.load(sys.stdin)["data"].get("devCode") or "")')
if [ -z "$CODE" ]; then
  echo "no devCode in challenge response — production mode delivers codes by email" >&2
  exit 1
fi
V=$(curl -s -X POST "$API/v1/guest-portal/verify" \
  -H 'Content-Type: application/json' \
  -d "{\"confirmationNumber\":\"$CONF\",\"lastName\":\"$LN\",\"challengeId\":\"$CID\",\"code\":\"$CODE\"}")
printf '%s' "$V" | python3 -c 'import sys,json; print(json.load(sys.stdin)["data"]["token"])'

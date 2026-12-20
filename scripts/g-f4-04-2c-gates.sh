#!/usr/bin/env bash
set -u
ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
cd "$ROOT" || exit 1
PASS=0
FAIL=0
gate() {
  local name="$1"
  shift
  echo "--- GATE: $name"
  if "$@"; then
    echo "PASS: $name"
    PASS=$((PASS + 1))
  else
    echo "FAIL: $name"
    FAIL=$((FAIL + 1))
  fi
}

gate "Global Create files and registry complete" bash -c "test -f apps/api/src/modules/guest-portal/comms.send.service.ts && test -f apps/api/tests/integration/p94-global-create-contracts.test.ts && test -f apps/web/src/components/create/GuestMessageDialog.tsx && test -f apps/web/src/lib/propertyQueryReset.ts && grep -q 'GuestMessageDialog' apps/web/src/lib/actionRegistry.ts && grep -q 'createActions' apps/web/src/components/layout/CommandPalette.jsx"
gate "No deferred Create controls or double-wrapped apiGet params" bash -c "! grep -R -n -E 'DEFERRED to 2c|params: \{' apps/web/src/components/create --include='*.tsx'"
gate "Prisma schema validates" bash -c "cd apps/api && npx prisma validate"
gate "API TypeScript" bash -c "cd apps/api && npx tsc --noEmit"
gate "Web TypeScript" npm run typecheck --workspace=apps/web
gate "Web lint" npm run lint --workspace=apps/web
gate "Shared package build" npm run build --workspace=@unified-pms/shared
gate "API build" npm run build --workspace=apps/api
gate "Web build" npm run build --workspace=apps/web
gate "Web unit tests including registry and property reset" npm run test --workspace=apps/web -- --run
gate "P94 and related API contracts" bash -c "cd apps/api && NODE_ENV=test RATE_LIMIT_ENABLED=false npx vitest run tests/integration/p94-global-create-contracts.test.ts tests/integration/p34-charge-to-room.test.ts tests/integration/p71-task-space-block.test.ts tests/integration/p15-consent-gate.test.ts tests/integration/p51-comms-maturity.test.ts tests/integration/p88-minor-unit-money.test.ts tests/integration/p3c-rate-reflection.test.ts src/modules/sms/sms.service.test.ts"
gate "Capability manifests" bash -c "git fetch origin main >/dev/null 2>&1 || true; find .vimad-evidence/production-finish -name '*.manifest.md' -print0 | while IFS= read -r -d '' manifest; do node scripts/manifest-check.mjs \"\$manifest\" || exit 1; done"
if curl -sf -m 2 http://localhost:3001/health/live >/dev/null && curl -sf -m 2 http://localhost:5173/ >/dev/null; then
  gate "Four-viewport keyboard and focus evidence" node scripts/f4-04-create-evidence.mjs
else
  echo "FAIL: Four-viewport keyboard and focus evidence — API :3001 and web :5173 must both be running"
  FAIL=$((FAIL + 1))
fi
gate "Whitespace and conflict markers" git diff --check

echo "F4-04-2C RESULT: PASS=$PASS FAIL=$FAIL"
test "$FAIL" -eq 0

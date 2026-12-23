replaces:

- apps/api/prisma/schema.prisma
- apps/api/src/modules/stock/stock.service.ts
- apps/api/src/modules/stock/stock.routes.ts
- apps/api/src/modules/till/till.service.ts
- apps/api/tests/integration/9d-stock.test.ts
- apps/web/src/app/app/stock/page.jsx
- apps/web/src/app/app/stock/counts/page.jsx
- apps/web/src/app/app/stock/purchasing/page.jsx
- apps/web/src/router.tsx
- docs/design-system/hygiene-baseline.json

# 9D Capability & Endpoint Manifest — Stock count sheets + purchasing

Spec: `docs/amendment-2/backend-map.md` — "9D — Stock: Missing count sheets,
variance workflow, purchasing documents and offline client-ID idempotency
contract … DUP-RISK: no second stock ledger."

## A. Files touched

- `apps/api/prisma/schema.prisma` — `StockCountSheet`, `StockCountSheetLine`,
  `StockPurchaseOrder`, `StockPurchaseOrderLine` (+ Q04 migration, committed
  separately as the first commit on this branch).
- `apps/api/src/modules/stock/stock.service.ts` — 9D service functions
  appended; `adjust()` gains an optional transaction client so approvals and
  receives post movements inside the same transaction. No direct
  `prisma.stockMovement.create` in the new code.
- `apps/api/src/modules/stock/stock.routes.ts` — 10 new routes (see table).
- `apps/api/src/modules/till/till.service.ts` — one-word change: `export` on
  the existing private `verifyManagerPin` (reused, not duplicated).
- `apps/api/tests/integration/9d-stock.test.ts` — 7 red-first tests on the
  p56 buildTestApp/registerTestAgent pattern. p56 unchanged.
- `apps/web/src/app/app/stock/{counts,purchasing}/page.jsx` + stock page
  links + router entries. 10s polling as floor/KDS.
- `docs/design-system/hygiene-baseline.json` — ratchet baseline for the two
  new JSX pages.

## B. Capability table

| ID    | Capability                   | Route                                                      | States                                                 | Ledger path                                                                                                | Test     |
| ----- | ---------------------------- | ---------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | -------- |
| C-001 | Count sheet create (draft)   | `POST /v1/stock/count-sheets`                              | draft                                                  | none                                                                                                       | C1/C3/C4 |
| C-002 | Count sheet list/detail      | `GET /v1/stock/count-sheets[/{id}]`                        | —                                                      | —                                                                                                          | C1       |
| C-003 | Submit freeze                | `POST /v1/stock/count-sheets/:id/submit`                   | draft→submitted                                        | expectedQty = Σ quantityDelta snapshot; varianceQty = counted − expected                                   | C1       |
| C-004 | Approve with manager PIN     | `POST /v1/stock/count-sheets/:id/approve`                  | submitted→approved                                     | each non-zero variance → `adjust(kind:'adjustment')` in one tx; auditLog `stock_count_approved`            | C2       |
| C-005 | PO create (draft)            | `POST /v1/stock/purchase-orders`                           | draft                                                  | none                                                                                                       | P1       |
| C-006 | PO send/receive/cancel       | `POST /v1/stock/purchase-orders/:id/{send,receive,cancel}` | draft/sent/partially_received/fully_received/cancelled | receive → `adjust(kind:'purchase', unitCost)` per line, claim-first updateMany guard → 409 on over-receive | P1/P2/P3 |
| C-007 | Client-requestId idempotency | both create routes                                         | 200 + original row on replay                           | —                                                                                                          | C3, P1   |
| C-008 | Tenancy on every create      | both create routes                                         | 404 foreign property / 400 foreign item                | —                                                                                                          | C4       |

## C. Contract notes

- **Variance reason threshold** (documented constant in stock.service.ts):
  `VARIANCE_REASON_THRESHOLD_UNITS = 5`,
  `VARIANCE_REASON_THRESHOLD_RATIO = 0.1` — a line only stores the approval
  `reason` when `abs(variance) > max(5, 10% of expected)`.
- **No second ledger**: all quantity changes flow through the existing
  `adjust()`; count approvals and PO receives run inside `prisma.$transaction`
  via the new optional tx parameter on `adjust()`.
- **Idempotency**: `@@unique([tenantId, requestId])` on both parents; P2002
  caught and the original row refetched (race-safe).
- Decimal(10,3) quantity math throughout; Decimal(10,2) unit costs.

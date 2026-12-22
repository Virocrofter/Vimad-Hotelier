replaces:

- apps/api/src/modules/reservations/reservations.routes.ts
- apps/api/src/modules/reservations/reservations.service.ts
- apps/api/prisma/schema.prisma

# F6-02 Capability & Endpoint Manifest — Reservation date-change quote/commit

## A. Files read

- `apps/api/src/modules/reservations/reservations.routes.ts` — 676 lines — git blob `3bd0b33fd074731e708945ff715fbb480e7d7b50`
- `apps/api/src/modules/reservations/reservations.service.ts` — 1563 lines — git blob `203784bc7e4880c8dd3dd1ec233eae773be3aa17`
- `apps/api/prisma/schema.prisma` — 4738 lines — git blob `69a2ce0fbf8b13f516e3f2dc1a969003df363357`
- `apps/api/src/modules/rates/pricing-rules.service.ts` — 667 lines — git blob `d3a56cec28cee5bcb7210053e805486ab55336e6`
- `apps/api/src/modules/inventory/inventory.service.ts` — 644 lines — git blob `ba6224aac14d99387cb68a7fa18416389ef1028c`
- `apps/api/src/modules/folios/folios.service.ts` — 325 lines — git blob `e933ac78557146373357cbd3e6c3e59d616cbe84`
- `apps/api/tests/integration/p1-inventory-race.test.ts` — 361 lines — git blob `c86ef860080dbfaae589e31df15906706bf0980e`
- `docs/amendment-2/backend-map.md` — 110 lines — git blob `05c708b459b134fbcb022db98141e872add35072`
- `scripts/manifest-check.mjs` — 25 lines — git blob `03e853cd9c286c0fd761a7a7d7c3cf8b2ed6a538`

## B. Capability table

| ID    | Capability                                    | Source                                                                                                | Trigger                                                                | Permission guard                                | API/hook                                                                                | States                                                                                              | New location                                                 | Test ID               | Disposition |
| ----- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | --------------------- | ----------- |
| C-001 | Date-change quote creation                    | Reservation date-change preview currently uses generic reservation mutation and no server quote truth | Staff requests a date move from ReservationWorkspace DateChangePreview | `reservation read` plus tenant/property scope   | `POST /v1/reservations/:id/date-change/quote`                                           | Open quote with `quoteId`, `version`, `expiresAt`; availability/conflicts/restrictions; no mutation | Additive reservation service functions + route               | f6-02/quote-contract  | Additive    |
| C-002 | Server-persisted quote identity               | No persisted date-change quote/version model exists                                                   | Every quote request                                                    | Tenant-scoped record                            | Additive `ReservationDateChangeQuote` model                                             | `open`, `committed`, `stale/superseded`; no historical backfill                                     | `apps/api/prisma/schema.prisma`                              | f6-02/quote-model     | Additive    |
| C-003 | Server-side minor-unit pricing                | Existing `getQuote` returns major-unit nightly total only                                             | Quote build                                                            | Existing rate-plan and property guards          | Reuse `getQuote` / effective rates; property currency                                   | Integer cents only for `rateCents`, `subtotalCents`, `taxCents`, `totalCents`, `folioImpactCents`   | Reservation quote builder using pricing service              | f6-02/minor-units     | Additive    |
| C-004 | Availability, conflict and restriction truth  | `assertSellable`, reservation stays, room conflicts and inventory restrictions already exist          | Quote build and commit recheck                                         | Existing property/tenant guards                 | Reuse inventory services, no second stay ledger                                         | Available, conflict list, stop-sell/CTA/CTD/min-stay restrictions                                   | Quote response plus commit guard                             | f6-02/availability    | Additive    |
| C-005 | Quote commit                                  | No exact commit route exists                                                                          | Staff accepts quote                                                    | `reservation update` plus tenant/property scope | `POST /v1/reservations/:id/date-change/commit` with `{ quoteId, version }`              | Success updates dates/stays/totals/audit/cache atomically; failure returns named code               | Additive route/service path                                  | f6-02/commit-contract | Additive    |
| C-006 | Stale quote revalidation                      | Existing generic PATCH has no quote-version binding                                                   | Commit with old quote/version or changed inputs                        | Same commit guard                               | Recompute fresh quote server-side                                                       | `409 QUOTE_STALE` with fresh quote payload; no partial mutation                                     | Commit service guard                                         | f6-02/stale           | Additive    |
| C-007 | Inventory conflict on commit                  | Existing room conflict and advisory-lock behavior                                                     | Commit recheck                                                         | Same commit guard                               | Transactional recheck before mutation                                                   | `409 CONFLICT`/named conflict payload when room unavailable; no partial stay rewrite                | Commit service guard                                         | f6-02/conflict        | Additive    |
| C-008 | Folio impact without folio ledger duplication | Existing folio/items/stays remain canonical                                                           | Quote build and successful commit                                      | Existing folio guards                           | Compute delta from stay rows and current folio totals; commit uses existing totals sync | `folioImpactCents`; successful commit leaves folio/items consistent                                 | Reservation totals sync path                                 | f6-02/folio-impact    | Additive    |
| C-009 | Audit, event and cache lifecycle              | Reservation audit/broadcast/cache refresh already exist                                               | Successful commit only                                                 | Existing actor attribution                      | Reuse audit helper and reservation updated broadcast                                    | Durable audit row + live event + inventory cache refresh                                            | Commit success path                                          | f6-02/audit           | Preserved   |
| C-010 | Contract/race coverage                        | P1 already tests generic date-change races                                                            | Quote/commit contract and stale/conflict paths                         | Existing test auth pattern                      | Supertest integration contract                                                          | Quote success; commit success; stale; conflict                                                      | `apps/api/tests/integration/f6-02-date-change-quote.test.ts` | f6-02/integration     | Additive    |

## C. Routes and deep links

- Add exactly `POST /v1/reservations/:id/date-change/quote`.
- Add exactly `POST /v1/reservations/:id/date-change/commit`.
- Existing routes remain mounted: `PATCH /v1/reservations/:id`, `PATCH /v1/reservations/stays/:stayId`, guest modify and central move are not repurposed or removed.

## D. Permission matrix

- Quote: `authMiddleware`, `tenantScope`, `attachPropertyScope`, `requirePropertyScope()`, `requirePermission('reservation', 'read')`.
- Commit: same auth/tenant/property chain with `requirePermission('reservation', 'update')`.
- No guest or operator permission is added in F6-02.

## E. Dispositions

- Additive only: new persisted quote model, quote/commit service functions, two reservation routes, one additive migration and one integration contract test.
- Existing `PATCH /v1/reservations/:id`, reservation creation, generic rate quote, folio models, stay ledger and inventory services are Preserved. No second stay ledger and no historical quote backfill.
- If a quote is stale or conflicted, the API returns named `QUOTE_STALE`/`CONFLICT` behavior and leaves reservation rows unchanged.

## F. Data and money boundary

- Quote identity is server-generated (`quoteId`), versioned (`version`) and short-lived (`expiresAt`).
- Monetary quote fields are integer minor units (`*Cents`) in the property currency. The client must not submit or recompute date-change totals.
- Commit revalidates dates, room/inventory availability, restrictions and server price inside one transaction before changing reservation/stay rows.

## Mechanical tokens

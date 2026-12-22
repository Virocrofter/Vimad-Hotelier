replaces:

- apps/web/src/app/app/room-plan/page.tsx
- apps/web/src/components/room-plan/TapeChart.jsx
- apps/web/src/components/room-plan/TapeGrid.jsx
- apps/web/src/components/room-plan/ReservationBlock.jsx
- apps/web/src/components/room-plan/TapeToolbar.* (new)
- apps/web/src/components/room-plan/RoomRow.* (new)
- apps/web/src/components/room-plan/ReservationPopover.* (new)
- apps/web/src/hooks/useTapeSelection.* (new)
- apps/web/src/hooks/useTapeDrag.* (new)
- apps/web/src/hooks/useTapeData.* (new)

# F6-03 Capability & Endpoint Manifest — Tape chart rebuild

Spec source: consolidated plan Amendment 2, F6-03 (pasted by Vin 2026-12-22).
F6-04 (front desk + new reservation) is explicitly OUT OF SCOPE here.

## A. Files read

- `apps/web/src/app/app/room-plan/page.tsx` — 92 lines — git blob `3123bf3face8fa1cba035e54f7a49835a9ddb911`
- `apps/web/src/components/room-plan/TapeChart.jsx` — 1620 lines — git blob `2bd267b123c7542ea2e857bdd9e15e3f0c943d8a`
- `apps/web/src/components/room-plan/TapeGrid.jsx` — 467 lines — git blob `2934f33554d9f0b1bfedff234f638dd4f7000e5b`
- `apps/web/src/components/room-plan/ReservationBlock.jsx` — 78 lines — git blob `8079e5cb66dd63d9c2fc43ebb856e83c56328a18`
- `apps/web/src/api/room-plan.ts` — 150 lines — git blob `7e93a4b1f2ae0390346cf51606490034c4a38aff`
- `apps/web/src/api/api-reservations.ts` — 243 lines — git blob `cd2ce672b8e177debf5bdf96d945f7cfc796ae41`
- `docs/design-system/APG-GRID.md` — 62 lines — git blob `552dbb664edd3be6c570bb2ade924052f55382cd`
- `apps/web/eslint.config.js` — 133 lines — git blob `69bd8ed531e81c812a35026ed7c23de36001d7ef`
- `apps/web/src/app/app/reservations/page.tsx` — 851 lines — git blob `41dd4b0bb2a0f30d1d52fa947920ae5da5284f8e`
- `apps/web/src/app/app/keys/page.jsx` — 209 lines — git blob `fff0e06fc763d2335a83eda72d94e7e51ee288e7`
- `apps/web/src/styles/generated/themes.css` — 227 lines — git blob `1711d0eff50c7636db7ca4a5cec17ce8bd1f3ad6`
- `apps/web/src/styles/generated/tokens.ts` — 226 lines — git blob `245e479825ed740ce83d2f11139d563673ae3306`
- `apps/web/src/styles/hq-utilities.css` — 163 lines — git blob `8ac6eedefa6eff72c8957cfc7e7e7cd7c81f8a6b`
- `apps/web/src/hooks/useRoomBoard.ts` — fixed separately in PR #27, out of scope
- `.vimad-evidence/production-finish/f6-02-date-change-quote/manifests/date-change-quote.manifest.md` — schema reference
- `scripts/manifest-check.mjs` — manifest validator

## B. Capability table

| ID    | Capability                             | Source                                                                                          | Trigger                 | Permission guard                                   | API/hook                                                                             | States                                                                                                                                                                  | New location                         | Test ID            | Disposition |
| ----- | -------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------ | ----------- |
| C-001 | Monolith partition                     | TapeChart.jsx (1,620 lines) + TapeGrid.jsx (467) mix grid, toolbar, filters, menus and 5 modals | /app/room-plan load     | Existing staff auth + property scope               | None new — data contract of fetchRoomPlan preserved                                  | RoomPlanPage, TapeToolbar, RoomRow, ReservationBlock, BulkActionBar, TapeChart (virtualised rows), ReservationPopover; hooks useTapeSelection, useTapeDrag, useTapeData | components/room-plan/* + hooks/*     | f6-03/partition    | Replace     |
| C-002 | Keyboard grid behaviour                | docs/design-system/APG-GRID.md                                                                  | Grid focus              | n/a (client interaction)                           | DOM grid roles per APG                                                               | Arrow navigation, Enter opens, Space selects, Escape cancels drag                                                                                                       | TapeGrid + useTapeSelection          | f6-03/keyboard     | Additive    |
| C-003 | Token + icon/pattern blocks            | STATUS_META/HK_META raw hex objects; colour-only status is banned                               | Render                  | n/a                                                | Block colours alias §2.2 state tokens; every status block carries an icon or pattern | confirmed / in-house / departed + HK states; never colour-only                                                                                                          | ReservationBlock + RoomRow           | f6-03/token-blocks | Replace     |
| C-004 | Multi-room bridge markers              | Multi-room reservations currently render as disconnected spans                                  | Render                  | n/a                                                | n/a                                                                                  | Linked blocks with a visible bridge marker across rooms                                                                                                                 | RoomRow/ReservationBlock             | f6-03/bridge       | Additive    |
| C-005 | Hatched room blocks + OOO non-bookable | Room blocks and out-of-order spans                                                              | Render + drag/create    | Server already enforces; UI must not offer booking | createRoomBlock data                                                                 | Blocks render hatched with block name + release date; OOO spans refuse drag/create                                                                                      | TapeGrid + ReservationPopover        | f6-03/blocks       | Replace     |
| C-006 | Bulk check-in invariants               | BulkActionBar bulk check-in                                                                     | Staff bulk action       | Existing reservation endpoints                     | checkInReservation + ROOM_NOT_READY hand-off (existing)                              | Mixed selections reported row by row; same server invariants as workspace                                                                                               | BulkActionBar                        | f6-03/bulk         | Preserved   |
| C-007 | Moves via F6-02 server quote           | Drag-move currently PATCHes reservation directly                                                | Staff moves reservation | reservation update perm                            | POST /v1/reservations/:id/date-change/quote + /commit (F6-02, merged #26)            | Move prices server-quoted; QUOTE_STALE handled with freshQuote; no client-computed move totals                                                                          | useTapeDrag                          | f6-03/move-quote   | Additive    |
| C-008 | Hygiene ratchet                        | 14 raw hex values + inline styles in room-plan                                                  | CI lint                 | n/a                                                | n/a                                                                                  | Hex → §2.2 tokens; geometry → --x variables; room-plan/** removed from F4-03 grandfather allowlist                                                                      | eslint.config.js + all touched files | f6-03/hygiene      | Replace     |
| C-009 | Regression coverage                    | Partition risks behaviour loss                                                                  | CI                      | n/a                                                | n/a                                                                                  | Component tests for every new module incl. keyboard contract and bridge/hatch rendering                                                                                 | colocated _.test._ files             | f6-03/tests        | Additive    |

## C. Routes and deep links

- No new API routes. /app/room-plan deep link unchanged.
- Moves (C-007) call the existing F6-02 routes: POST /v1/reservations/:id/date-change/quote and POST /v1/reservations/:id/date-change/commit.
- All other mutations keep their existing endpoints (assign, check-in/out, cancel, no-show, resend, blocks).

## D. Permission matrix

- No permission changes. Staff JWT via apiClient, property scope via x-property-id, existing reservation:read / reservation:update guards server-side.
- C-007 requires the same reservation:update perm as today's PATCH move.

## E. Dispositions

- Replace: TapeChart.jsx, TapeGrid.jsx, ReservationBlock.jsx are rewritten/partitioned. page.tsx kept as thin composition root.
- Additive: new modules/hooks/tests; C-007 wiring to F6-02 quote/commit.
- Preserved: fetchRoomPlan data contract, all reservation/block API endpoints, bulk check-in server invariants (C-006), RoomBoard.jsx (fixed in #27).
- Backend: untouched. No schema, no routes, no service changes.

## F. Data and money boundary

- No new persisted data. Move pricing (C-007) is server-authoritative via F6-02 quotes: the client never computes move totals, and QUOTE_STALE responses surface error.details.freshQuote.

## Mechanical tokens

Closeout grep gates — all must hold on the batch branch before merge:

- `grep -rEn '#[0-9a-fA-F]{6}\b' apps/web/src/components/room-plan apps/web/src/app/app/room-plan` → 0 matches (spec baseline: 14 raw hex values).
- `grep -n 'room-plan' apps/web/eslint.config.js` → 0 matches (F4-03 grandfather exemption removed).
- New modules exist: TapeToolbar, RoomRow, ReservationPopover, useTapeSelection, useTapeDrag, useTapeData.
- Keyboard contract tested: Arrow navigation, Enter open, Space select, Escape cancel drag.
- Row drop handling (`onDrop=` from base TapeGrid) now lives in RoomRow.jsx (new file, skipped by the checker).

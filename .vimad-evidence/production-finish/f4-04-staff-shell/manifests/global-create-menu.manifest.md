# Manifest — GlobalCreateMenu (link menu → real Create)

Batch: F4-04 · Amendment 2 §5.1 · Base: main@f7e33a4
replaces:

- apps/web/src/components/layout/GlobalCreateMenu.tsx

## A. Files read

| Path                                                | Lines | Blob SHA                                 |
| --------------------------------------------------- | ----- | ---------------------------------------- |
| apps/web/src/components/layout/GlobalCreateMenu.tsx | 81    | b8f415cea86c88e92d23d70bc294ae2141e5a432 |
| apps/web/src/lib/dashLinks.js (LINKS source)        | 119   | 8b093200f591383b55f7cc889d7f826ab1efe25d |

## B. Capability table

| ID    | Capability                                           | Source                     | Trigger | Permission         | API                                       | Keyboard   | States                      | New location                                         | Test                     | Disposition              |
| ----- | ---------------------------------------------------- | -------------------------- | ------- | ------------------ | ----------------------------------------- | ---------- | --------------------------- | ---------------------------------------------------- | ------------------------ | ------------------------ |
| C-001 | Create button (Plus) + dropdown; outside-click close | GlobalCreateMenu.tsx:37-49 | click   | none (shell)       | —                                         | none today | empty after filter → null   | kept; +Arrow/Home/End/Enter/Esc, roving focus        | f4-04/create-shell       | Preserved                |
| C-002 | New reservation                                      | :20                        | click   | reservation:create | availability + quote + create [V §F]      | Enter      | loading/errors              | NewReservationDialog; /app/reservations/new fallback | f4-04/create-reservation | Elevated (link → dialog) |
| C-003 | Add guest                                            | :21                        | click   | guest:create       | POST /v1/guests + dup check + consent [V] | Enter      | dup warning                 | NewGuestDialog; /app/guests fallback                 | f4-04/create-guest       | Elevated                 |
| C-004 | Create task                                          | :22                        | click   | task:create        | POST /v1/tasks [V]                        | Enter      | template/dueAt              | NewTaskDialog; /app/tasks fallback                   | f4-04/create-task        | Elevated                 |
| C-005 | Record payment                                       | :23                        | click   | folio:payment      | payment kernel only [V]                   | Enter      | never writes folio directly | TakePaymentDialog; /app/billing fallback             | f4-04/create-payment     | Elevated                 |
| C-006 | Charge to room                                       | :24                        | click   | folio:create       | charge-to-room (A5 rules) [V]             | Enter      | in-house/open-folio guard   | RoomChargeDialog; /app/charge-to-room fallback       | f4-04/create-charge      | Elevated                 |
| C-007 | Message guest                                        | :25                        | click   | ticket:update      | generic comms send [V — additive]         | Enter      | WhatsApp consent gate       | GuestMessageDialog; /app/comms fallback              | f4-04/create-message     | Elevated                 |

## C. Routes

Links: LINKS.newReservation/tasks/billing/chargeToRoom/comms, /app/guests. Post-dialog: navigate to created record; full pages stay deep-linkable.

## D. Permission matrix

Hidden when !can(perm) (UI filter; API authoritative). Five-role parity test: owner/front-desk/housekeeper/finance/guest.

## E. Dispositions

C-001 Preserved. C-002..C-007 Elevated — same six capabilities, same permissions; navigation-only becomes contextual dialog with prefilled property/record + success invalidation + toast link. No capability Removed.

## F. Backend-derived additions ([V] per docs/amendment-2/backend-map.md §5.1)

Availability: reuse GET /v1/inventory/grid (no second engine). Quote: GET /v1/rates/quote EXISTS-DIFFERS — bind reservation create to server quote truth. Guest: add duplicate orchestration + GuestConsent write. Task: dueAt/template + relation-scope checks. Payment: all tenders through kernel chokepoint. Charge-to-room: scoped item/folio + minor units. Comms: additive tenant-safe recipient-resolution route. SECURITY/MONEY rows fixed at the service, not bypassed.

## §4.2 mechanical tokens (verbatim)

`onClick=` — no keydown/usePermission literal (uses usePermissionChecker — not a §4.2 token)/navigate/api-literal tokens in base.

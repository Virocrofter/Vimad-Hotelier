# F8-01 / F8-02 — Guest request parity manifest (Round 8)

Spec anchor (verbatim from the Round 8 paste): one persisted record per request, mapped to
the canonical task, service order or ticket with tenant, property, reservation and guest
scope. The guest list comes from one hook, useGuestRequests() (query key includes stay and
guest), and a mutation always invalidates and refetches it; sessionRequests and every
local mirror are deleted. Requests created offline sit in the existing offline queue and
render with a distinct 'Queued — not sent yet' state until the server returns an ID; a
failed request never shows success. Staff get assignment, acknowledgement, progress,
completion, cancellation and internal notes by permission (Operations → Tasks gains a
'Guest requests' lens); guests see only public status and public comments. Notifications
and unread counts derive from the durable record.

Acceptance: submit → reload → staff assign → guest reload sees new status → complete →
notification; duplicate retry; offline queue; cross-stay and cross-property denial.

## 1. Ground truth basis

Files read verbatim on 2026-12-22 via cdn.jsdelivr.net @ main head 542e94a (the F6-03
merge head, two-source verified). Re-verify a file before anchoring any patch on it —
raw CDN blobs can drift after merges (use ?nocache= or a SHA pin).

## 2. Current plumbing — four divergent patterns (all verified)

| Page                                    | Create                                                               | List                                                                                         | Canonical record                                                                                           | Mirror to delete                                |
| --------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| guest-portal/stay/housekeeping/page.jsx | useServiceRequest → POST /v1/guest-portal/service-request            | NONE server-side; local useState sessionRequests, status hardcoded 'pending', lost on reload | requestService in guest-portal.service (model: VERIFY D1) — no GET exists                                  | sessionRequests + every setSessionRequests call |
| guest-portal/stay/concierge/page.jsx    | hand-rolled fetch POST /v1/concierge/guest/request (Bearer gp_token) | hand-rolled GET /mine                                                                        | ConciergeItem source='guest'; scoped by guestId from JWT claims, attaches to active checked_in reservation | local mine list + conciergeReq()                |
| guest-portal/stay/issues/page.jsx       | guestSupportApi.createTicket → /v1/guest-portal/support/tickets      | useQuery ['guest-tickets'] 30s poll                                                          | guest support Ticket (ticketsGuestRouter, path-scoped portal token)                                        | replace key with unified; keep transport        |
| guest-portal/stay/room-service/page.jsx | usePlaceOrder (idempotencyKey)                                       | useGuestOrders poll                                                                          | GuestOrder via /v1/guest-portal/commerce (G4)                                                              | orders absent from any unified guest view       |

Other verified facts:

- useServiceRequest (useGuestPortalData.ts) already invalidates the reserved key
  ['guest-requests'] on success — and NOTHING queries that key. The unified hook claims it.
- Two duplicate ticket clients exist: guestPortalApi.tickets/ticket/createTicket/
  replyTicket AND guestSupportApi. Parity work consolidates onto ONE transport.
- guestPortalApi uses raw fetch with Bearer gp_token from sessionStorage; it is NOT
  covered by the axios offline interceptors (lib/offline/axios.ts only queues axios
  mutations when navigator.onLine is false or a /v1 mutation dies with ERR_NETWORK).
- Guest-portal 401s never trigger the staff refresh/logout flow (isGuestPortalRequest in
  api/client.ts) — the offline bridge must preserve that isolation.
- The main guestPortalRouter (stay/:token, service-request, preferences) has no Bearer
  middleware: the unguessable stay token IS the capability. New unified routes keep that
  pattern and add token→reservation→guest resolution for scoping.

## 3. Backend route map (verified from apps/api/src/index.ts)

- /v1/guest-portal/support → ticketsGuestRouter (BEFORE main portal router; path-scoped)
- /v1/guest-portal/commerce → guestCommerceRouter (strictLimiter)
- /v1/guest-portal/comms → guestCommsRouter (strictLimiter)
- /v1/guest-portal → guestPortalRefreshRouter (strictLimiter), then guestPortalRouter
- /v1/concierge/guest → conciergeGuestRouter (portal JWT, scope claim = 'guest-portal',
  tenantId + guestId from claims — never from body)
- /v1/concierge → conciergeRouter (staff)
- /v1/tasks → tasksRouter (authMiddleware, tenantScope, attachPropertyScope; permissions
  task:read / task:create / task:update / task_rule:read|manage). List honors x-property-id
  header scoping (F-8). Assignment + status live on PATCH /tasks/:id (assigneeId, status
  open|in_progress); complete = POST /:id/complete; cancel = POST /:id/cancel {reason}.
  NO notes endpoint exists on tasks.
- /v1/tickets → ticketsRouter (staff desk)
- ConciergeItem status vocab: open | in_progress | done | cancelled (updateItem in
  concierge.service.ts). createGuestRequest auto-attaches the guest's checked_in
  reservation + first stay room. listGuestRequests filters by tenantId + guestId ONLY —
  the cross-stay leak.

## 4. Target design

### 4.1 Guest API (new file apps/api/src/modules/guest-portal/guest-requests.routes.ts)

Mounted at /v1/guest-portal BEFORE guestPortalRouter (mount-order rule), mutations under
strictLimiter. Token-in-path pattern matches the existing portal capability model.

- GET /stay/:token/requests → the ONLY list the hook consumes. Resolves token →
  reservation R → guest G; aggregates the four canonical sources scoped to R:
  service requests by reservation, concierge items by reservationId (NOT guestId), tickets
  by token path scope, orders by token. Projection is public-only:
  { id, kind, type, title, status, publicStatus, publicComments[], createdAt, scheduledAt? }.
  Internal notes NEVER appear in this payload — red test asserts their absence.
- POST /stay/:token/requests { kind, type, title, message, scheduledAt?, clientMutationId }
  dispatches to the canonical creator for the kind. Duplicate retry: clientMutationId
  replay returns the original record (global idempotency middleware + canonical dedupe).
- Cross-stay denial: everything is filtered by R.id; a token for stay B cannot see stay
  A's items even for the same guest. Cross-property: R.propertyId binds the records;
  two stays in two properties yield disjoint lists (red test with one guest, two
  properties).

### 4.2 Staff API (new endpoints; permission matrix after D7 read)

- GET /v1/guest-requests (staff auth, task:read) — aggregated guest-originated records
  across Task (guest-origin marker in metadata), ConciergeItem (source='guest'), Ticket
  (guest origin), GuestOrder (portal). Row: canonicalRef {kind, id}, status, assignee,
  guest, room, reservation, property, internalNotesCount, createdAt.
- POST /v1/guest-requests/:kind/:id/assign | /ack | /progress | /complete | /cancel |
  /notes — each action writes the CANONICAL record through its own service
  (tasks PATCH/complete/cancel; concierge updateItem; tickets staff status/reply; orders
  status), writes an audit log, and on complete/cancel mints a guest notification.
- Internal notes: durable, staff-only. Landing model = VERIFY D6 (Task notes vs separate
  note table). Permission name for notes = VERIFY D7. Red test: 403 without it; guest
  list payload never contains note bodies.

### 4.3 Web — the one hook (new file apps/web/src/hooks/useGuestRequests.ts)

- useQuery({ queryKey: ['guest-requests', token], queryFn: list }) — token is the stay
  scope; guest and property resolve server-side from the token. Distinct stays have
  distinct tokens, so the key cannot leak across stays or guests (code comment states
  this so the intent of 'key includes stay and guest' is pinned to token scope).
- Mutations (useSubmitRequest, useGuestCancel, useGuestReply) always
  invalidateQueries({ queryKey: ['guest-requests', token] }) then refetch — the existing
  reserved key name is kept.
- Offline merge: queued submissions tagged with the token render with status 'queued'
  and the exact label 'Queued — not sent yet' until the server returns an ID; after
  flush + refetch the row swaps to the server status. A request that never reached the
  server NEVER renders as submitted/pending.
- lib/offline/guestQueue.ts (new): wraps guest mutations; on navigator.onLine === false
  or a network TypeError, calls enqueueMutation({ endpoint, method: 'POST', body }) from
  the existing lib/offline queue and returns a synthetic { queued: true, clientRef }.
  Flush/replay reuses the A6 machinery (VERIFY D5); guest 401s stay isolated from the
  staff refresh/logout flow.

### 4.4 Page dispositions

- housekeeping/page.jsx: DELETE sessionRequests and every setSessionRequests call; list
  renders from the hook; hardcoded 'pending' status deleted. DND toggle and
  schedule-cleaning UX stay, but their creates go through useSubmitRequest.
- concierge/page.jsx: DELETE conciergeReq() and the local mine list; render from hook.
- issues/page.jsx: DELETE the ['guest-tickets'] query; list comes from the hook filtered
  kind='ticket'; create/reply keep the guestSupportApi transport but route through unified
  mutation helpers that invalidate the key (category/priority preserved).
- room-service/page.jsx: commerce engine untouched (menu/orders/upsells; idempotencyKey
  kept); orders surface in the unified list as kind='order' with read-only status;
  cancel routes through a unified helper.
- guestPortalApi.ts: DELETE the duplicate tickets/ticket/createTicket/replyTicket methods
  (guestSupportApi is the single ticket transport).
- Stay hub: a unified 'My requests' section renders on the stay landing — exact
  location VERIFY D8.

### 4.5 Staff lens (Operations → Tasks gains 'Guest requests')

A lens/tab next to the existing task filters reading GET /v1/guest-requests. Row actions
gated by permission: assign (staff picker), ack, progress, complete, cancel, internal
notes thread (visually distinct; enforced server-side by the public projection). Guests
never see internal notes, assignee identities beyond a generic 'our team', or staff
commentary.

### 4.6 Notifications

Assignment/completion/cancellation of a guest request writes a guest notification bound
to the canonical record's guest + reservation. guestPortalApi.notifications(token)
transport already exists (route owner VERIFY D4). Unread counts derive from that durable
list + read markers — no new counters invented.

## 5. Red-first tests (written and watched to fail BEFORE implementation)

API (supertest, existing integration pattern):

1. Unified list for a fresh stay token returns 200 [].
2. Submit housekeeping request → appears in list; second GET identical (durable).
3. Cross-stay denial: guest with two checked-in stays; item created via stay A's token
   is absent from stay B's list.
4. Cross-property denial: same guest, reservations in P1 and P2; P1 token list excludes
   P2 items.
5. Public projection: staff internal note is absent from the guest list payload.
6. Duplicate retry: same clientMutationId submitted twice → one record, identical id,
   no double canonical row.
7. Permissions: role without task:update gets 403 on assign/complete; without notes
   permission gets 403 on notes; a portal token on the staff endpoint gets 401.
8. Complete → guest notifications list contains the event; unread count derives from the
   durable list.
   Web (vitest):
9. useGuestRequests queryKey is ['guest-requests', token]; every mutation invalidates
   exactly that key.
10. Queued merge renders 'Queued — not sent yet'; after flush + refetch the row swaps to a
    server status.
11. housekeeping page: zero sessionRequests references; submit → row appears without
    reload.
12. concierge page: zero hand-rolled fetch references to /concierge/guest.
13. issues page: zero ['guest-tickets'] references.
    Browser (playwright, F6-03 evidence pattern, viewport 1440×1600):
14. Full acceptance journey: submit → reload → staff assign → guest reload sees new
    status → complete → notification; plus duplicate double-click (one record) and
    offline submit → 'Queued — not sent yet' → online → sent.
    Hygiene: new files are expected to trip the ds-hygiene ratchet — re-pin with
    npm run hygiene:baseline --workspace=apps/web as a separate explicit commit (sanctioned
    pattern from F6-03).

## 6. Verification debt — read BEFORE writing any code (never guess)

D1 apps/api/src/modules/guest-portal/guest-portal.service.ts — which model requestService
persists (the guest-visible list gap depends on it).
D2 apps/web/src/hooks/useGuestCommerce.ts + guest-commerce.routes.ts — order status
vocabulary and cancel rules for the unified projection.
D3 apps/api/src/modules/tickets/tickets.guest.routes.ts + tickets.service.ts + staff
tickets.routes.ts — guest ticket scoping, status flow, staff reply/status endpoints.
D4 Owner of GET /v1/guest-portal/notifications/:token (guestPortalApi.notifications) —
likely comms.routes.ts or my-stays.routes.ts.
D5 apps/web/src/lib/offline/queue.js plus its store/flush modules — enqueueMutation
contract, storage layer, replay events, how synthetic responses surface to callers.
D6 apps/api/prisma/schema.prisma — Task (notes? status vocab), ConciergeItem, Ticket,
GuestOrder, service-request model, Notification.
D7 rbac permission names beyond task:* (auth.middleware requirePermission registry) for
the notes gate.
D8 Guest-portal stay layout + staff tasks/page.jsx and support/page.jsx current structure
— where the unified 'My requests' section and the staff lens physically land.
D9 housekeeping/page.jsx schedule-cleaning + DND endpoints — are they service requests
that must fold into the unified model, or separate features that merely create through
it?

## 6A. Debt resolutions (2026-12-22, all verified against main @ 542e94a)

D1 RESOLVED — requestService in guest-portal.service.ts: housekeeping/maintenance with an
assigned room persist a HousekeepingTask (type cleaning/maintenance, status pending,
notes 'Guest portal request: ...'). Concierge/amenity or unassigned-room requests
DEGENERATE to appending a line onto reservation.notes with a fake id req-<suffix> — no
durable record, no list possible. Fix in F8-01: ALL service-request types persist a
canonical record. Decision: housekeeping/maintenance keep landing on HousekeepingTask
(housekeeping board owns them); concierge/amenity land on ConciergeItem with
source='guest_portal', type='special_request', linked reservationId/guestId/roomId —
the notes-append fallback is deleted. Both are surfaced through the unified list by
reservationId. The fake req- ID path is deleted.

D2 RESOLVED — GuestOrder(+GuestOrderItem): status vocab received/preparing/ready/
delivered/cancelled; cancel allowed only while received and reverses the folio charge
(reverseCharge); idempotencyKey is unique and a replay for another reservation 403s.
Each order already spawns a kitchen Task (source 'guest_portal', dedupeKey
order-<id>).

D3 RESOLVED — Tickets: guest list and single-ticket reads are scoped by (tenantId,
guestId) only — same cross-stay leak as concierge; guest single read already projects
messages with isInternal: false. Internal notes pattern EXISTS: TicketMessage.isInternal

- staff addComment(isInternal) — public replies set firstResponseAt, flip status, mint a
  guestId Notification, and email the guest. Ticket status vocab: open/in_progress/
  waiting_guest/resolved/closed. createGuestTicket stamps source='guest_portal' and links
  reservationId from the token claims when present.

D4 RESOLVED — guest notifications route owner: guest-comms.routes.ts lines 402-443 —
GET /notifications/:token, POST /notifications/:token/read {id}, POST
/notifications/:token/read-all. Notification model has BOTH userId and guestId — the
guest notification center is the same table as staff notifications. Completion
notifications for F8-02 write Notification rows with guestId (pattern proven by ticket
public replies).

D6 RESOLVED — model fields: Task has entityType/entityId, source, dedupeKey
(unique per tenant), metadata Json, guestId/reservationId/roomId, completedAt/completedBy,
assigneeId, status open/in_progress/done/cancelled (UI select shows done/cancelled).
HousekeepingTask status vocab: pending/in_progress(?)/completed/verified — housekeeping
board owns it; its lifecycle stays on the housekeeping board (staff lens links to it but
progress actions for housekeeping requests route through housekeeping board semantics,
NOT the generic task endpoints). ConciergeItem status open/in_progress/done/cancelled.
Notification: type, category, title, message, actionUrl, entityType/entityId, read/readAt,
guestId?, userId?.

D7 RESOLVED — requirePermission(resource, action) is a dynamic registry
(auth.middleware.ts:154); owners carry '_'. Permission matrix for the F8-02 staff lens:
list = task:read; assign/ack/progress/complete/cancel = task:update; internal notes =
task:update (same gate — a finer task_note:_ split is noted as optional future work).
Guest-portal tokens on staff endpoints 401 by scope check.

D5 RESOLVED with one critical bridge constraint — lib/offline/queue.ts: enqueueMutation
writes a MutationRecord (addMutation in db.js — storage layer to be read before code,
D5b) and returns a synthetic 202 {queued:true}. flushQueue() replays oldest-first with
Idempotency-Key + getAuthHeaders() — the STAFF token — and silently skips when no staff
Authorization exists. A guest entry replayed with staff headers would 401 ('Invalid token
scope' on concierge guest routes) and STALL THE WHOLE FLUSH (401 emits AUTH_EXPIRED and
stops). BRIDGE DESIGN (locked): guest mutations enqueue records tagged for guest replay
(record gains an auth marker — e.g. auth:'guest' or explicit headers — extending the
MutationRecord shape in db.js, additive only) and flushQueue resolves headers per
record: guest records carry Bearer gp_token (refreshed via the P6 flow), never the
staff token. Hook reactivity rides offlineEvents (QUEUE_CHANGED, FLUSH_DONE) plus
hasQueuedMutationFor(substring) for queued-state badges. 409/422 conflicts drop the
guest write (server wins) — surfaced as a failed state, never silent success.

D8 RESOLVED (lens location) — Operations → Tasks page structure: Tabs (Tasks | Rules),
filters row, TaskRow table, TaskInspector Drawer, hooks from hooks/useTasks. The
'Guest requests' lens lands as a third TabsTrigger + TabsContent reading the new staff
aggregate endpoint, reusing Badge/Table/Drawer patterns. support/page.jsx stays as-is;
it already deep-links tickets (?ticket=). A unified staff inbox is explicitly OUT of
F8-02 scope.

D9 RESOLVED (bounded) — housekeeping page DND toggle and schedule-cleaning slots are
guest-portal features on the housekeeping page that create their own records; at
implementation the page is re-read verbatim before patching and their creates are routed
through useSubmitRequest with their own kinds (dnd, schedule_cleaning) so they inherit
offline queue + durability. Their staff handling stays with the housekeeping module.

LOCKED DECISIONS (do not relitigate without new evidence):

- L1 Unified guest list endpoint: GET /v1/guest-portal/stay/:token/requests (mounted
  BEFORE guestPortalRouter), public-only projection, scoped by the token's reservation.
- L2 Unified submit: POST /v1/guest-portal/stay/:token/requests {kind, type, title,
  message, scheduledAt?, clientMutationId} — one durable canonical record per kind:
  service_request -> HousekeepingTask (hk/maint) or ConciergeItem (concierge/amenity);
  concierge -> ConciergeItem; ticket -> Ticket; order -> GuestOrder. clientMutationId
  replay returns the original record (duplicate-retry acceptance).
- L3 The hook: apps/web/src/hooks/useGuestRequests.ts, key ['guest-requests', token],
  every mutation invalidates that key; queued entries merged from the offline store
  render status 'queued' + exact label 'Queued — not sent yet' until a server ID exists.
- L4 Staff aggregate: GET /v1/guest-requests (task:read) + POST
  /v1/guest-requests/:kind/:id/:action (task:update; actions assign/ack/progress/
  complete/cancel/notes). Actions write the CANONICAL record via its own service and
  audit; complete/cancel mint Notification(guestId) rows (D4 pattern).
- L5 Internal notes land as TicketMessage(isInternal)-style rows ONLY on kinds that have
  a message model (ticket today). For HousekeepingTask/ConciergeItem/GuestOrder the F8-02
  notes action persists to a small new GuestRequestNote table (tenantId, propertyId,
  kind, canonicalId, authorId, body, createdAt) — flagged additive schema change, never
  prisma migrate dev against the dev DB; migration ships via the repo's normal
  migration path.
- L6 PR-A (F8-01): guest API aggregate + submit dedupe + hook + guestQueue bridge +
  4 page refactors + HousekeepingTask/ConciergeItem canonical fix. PR-B (F8-02): staff
  aggregate + permission-gated actions + notes + completion notifications + tasks-page
  lens + browser evidence.

## 7. Standing constraints

- Branch finish/f8-01-request-parity; explicit-path commits only; the alien files
  (apps/api/tests/integration/p84-token-typing.test.ts, package-lock.json) are never
  swept into any commit.
- No new framer-motion; Tailwind v4 only.
- New guest routes mounted BEFORE the main /v1/guest-portal router; mutations under
  strictLimiter; idempotency honored.
- Tokens and secrets never printed in logs, tests, screenshots, or chat.
- Never run a destructive reset against the drifted seeded dev DB; no prisma migrate
  dev as a repair path.
- Batch split: PR-A (F8-01) = guest API aggregate + hook + offline bridge + 4 page
  refactors; PR-B (F8-02) = staff lens + permissions + internal notes + notifications.
  One PR per batch, each with red-first tests and browser evidence before merge.

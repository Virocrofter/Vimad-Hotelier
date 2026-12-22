# F8-02 — Staff "Guest requests" lens manifest (Round 8 / PR-B)

Spec anchor (verbatim from the Round 8 paste): "Staff get assignment, acknowledgement,
progress, completion, cancellation and internal notes by permission (Operations → Tasks
gains a 'Guest requests' lens); guests see only public status and public comments."
Acceptance journey: submit → reload → staff assign → guest reload sees new status →
complete → notification.

PR-B scope (locked in L6): staff aggregate + permission-gated actions + internal notes +
completion notifications + tasks-page lens + browser evidence. NOTHING guest-side changes
in PR-B; the guest API from PR-A is consumed read-only.

## 1. Ground truth (all read verbatim 2026-12-22 @ main, two-source where noted)

- apps/web/src/app/app/tasks/page.jsx — staff Tasks page, full structure: Tabs
  (Tasks | Rules) via components/ui/tabs, filters row (Selects), TaskRow table
  (Table/TableHeader/...), TaskInspector Drawer (components/ui/drawer), KPI cards,
  CreateTaskDialog/CreateRuleDialog, `extractList(res) = res?.data?.data ?? res?.data`,
  EmptyState/LoadingSkeleton/ErrorState, toast from hooks/use-toast, staff picker via
  useHousekeepingStaff. THE LENS LANDS HERE as a third TabsTrigger + TabsContent.
- apps/web/src/hooks/useTasks.ts — hook conventions: KEY='tasks', staleTime 10s,
  refetchInterval 30s, mutations invalidate [KEY] on success.
- apps/api/src/modules/tasks/tasks.routes.ts — /v1/tasks (authMiddleware+tenantScope):
  GET list (task:read, filters status/department/priority/assigneeId/ruleId/q +
  propertyId), PATCH /:id {assigneeId?, status open|in_progress} (task:update),
  POST /:id/complete (task:update), POST /:id/cancel {reason} (task:update).
  Task status vocab: open|in_progress|done|cancelled (D6, manifest Round 8).
- apps/api/src/modules/tickets/tickets.routes.ts — staff desk: GET / (ticket:read),
  POST /:id/assign (ticket:update), POST /:id/comments {message, isInternal}
  (ticket:update), POST /:id/close, PUT /:id. Ticket status vocab:
  open|in_progress|waiting_guest|resolved|closed. addComment mints guest EMAIL on public
  replies; audit(req,'ticket.comment',...). createGuestTicket stamps source
  'guest_portal' (F8-01 uses it).
- apps/api/src/modules/concierge/concierge.routes.ts — staff: GET /board (task:read),
  PATCH /:id {assigneeId?, status open|in_progress|done|cancelled} (task:update).
  ConciergeItem status vocab: open|in_progress|done|cancelled. NOTE the concierge router
  already proves the task:* permission strings are seeded and live — no RBAC seed
  change needed for task:read / task:update.
- apps/api/src/modules/housekeeping/housekeeping.routes.ts — staff board owns the
  HousekeepingTask lifecycle: POST /:id/assign (housekeeping:assign), /:id/start,
  /:id/complete, /:id/skip {reason} (housekeeping:update). Round-8 manifest D6 LOCKED:
  housekeeping-originated guest requests route their progress actions through
  housekeeping-board semantics, NOT the generic /v1/tasks endpoints. The staff lens
  DEEP-LINKS to the housekeeping board for hk/maintenance kinds rather than duplicating
  its lifecycle (row action = open board; assign/ack/complete buttons hidden for
  kind service_request with hk/maint subtype — VERIFY exact subtype handling at code
  time from the claim.type field).
- apps/api/src/modules/auth/auth.middleware.ts — requirePermission(resource, action)
  string-matches `${resource}:${action}` against role-resolved permissions, wildcard
  '*'. D7 (locked Round 8): list = task:read; ALL actions incl. notes = task:update.
- apps/api/src/modules/guest-portal/guest-comms.routes.ts — VERIFIED VIA JSDELIVR; the
  raw.githubusercontent blob was STALE (shorter old copy — F6-03 CDN lesson again).
  Guest notification centre: GET /notifications/:token, POST /notifications/:token/read
  {id}, POST /notifications/:token/read-all. Read state is guest-owned + durable.
  Notification mint shape (from tickets.service + comms): prisma.notification.create
  {tenantId, guestId, type, category, title, message, actionUrl, entityType, entityId}.
- apps/api/src/modules/tickets/tickets.service.ts — audit() pattern:
  prisma.auditLog.create {tenantId, userId, action, entity, entityId,
  propertyId: await resolveAuditPropertyId(tenantId, entity, id), metadata, ipAddress,
  userAgent} — copy verbatim shape for guest_request actions.
- F8-01 seam (PR-A, on main): GuestRequestClaim {id, tenantId, propertyId, reservationId,
  guestId, kind, type?, title, canonicalId, clientMutationId?, createdAt};
  @@unique([tenantId, clientMutationId]); guest list GET /v1/guest-portal/stay/:token/
  requests merges claims + legacy concierge + orders. The staff aggregate READS claims
  (not the four canonical tables directly) + joins live canonical status — one query
  surface, no drift between guest and staff views.

## 2. Target design

### 2.1 Backend (new module apps/api/src/modules/guest-requests/)

- guest-requests.routes.ts — staff router, authMiddleware + tenantScope inside
  (tickets pattern). Mounted at /v1/guest-requests in index.ts AFTER the housekeeping
  mount, BEFORE nothing special (staff routers have no order constraint; VERIFY the
  exact index.ts anchor at code time from a verbatim read).
- GET / — requirePermission('task','read'). Query: status?, kind?, propertyId? (honor
  x-property-id the same way the tasks page filters — plain query param, view preference
  not authorization), q? (title contains), openOnly?. Aggregate: prisma.guestRequestClaim
  .findMany (tenant, filters, orderBy createdAt desc, take 100) then per-kind live
  status + assignee joins from the canonical row (ticket/housekeepingTask/conciergeItem/
  guestOrder by canonicalId). Row: {claimId, canonicalRef {kind, id}, title, type?,
  status, guest {firstName,lastName}, roomNumber?, confirmationNumber?, propertyName?,
  assigneeName?, internalNotesCount, createdAt, scheduledAt?}. Orders count as kind
  'order' rows read-only (no actions except deep-link).
- POST /:kind/:id/:action — requirePermission('task','update'); action enum
  assign|ack|progress|complete|cancel|notes. Body per action: assign {assigneeId},
  cancel {reason}, notes {body}. Each action:
  1. Loads the claim row by (tenantId, canonicalId= id, kind) — 404 GUEST_REQUEST_NOT_FOUND
     if absent; loads canonical row scoped tenantId — 404 if absent (never cross-tenant).
  2. Dispatches to the CANONICAL writer:
     - ticket: assign→svc.assignTicket; ack/progress→svc.updateTicket status
       in_progress; complete→svc.updateTicket status resolved; cancel→svc.closeTicket
       (guest-visible 'cancelled'); notes→svc.addComment(isInternal=true).
     - concierge: assign/ack/progress→concierge updateItem {assigneeId, status
       in_progress}; complete→status done; cancel→status cancelled; notes→GuestRequestNote.
     - service_request (hk/maint canonical = HousekeepingTask): assign→housekeeping
       assignTask; ack→startTask; complete→completeTask; cancel→skipTask(reason);
       notes→GuestRequestNote. (per D6 lock above; subtype verified from claim.type.)
     - order: ALL actions 409 INVALID_ACTION (kitchen flow owns orders; the lens row is
       read-only).
  3. audit(req, `guest_request.${action}`, canonicalId, {kind, ...}) — tickets.service
     audit() shape, entity 'guest_request'.
  4. complete/cancel → prisma.notification.create {tenantId, guestId: claim.guestId,
     type 'guest_request', category 'service', title e.g. `Request ${past tense}:
${claim.title}`, message: claim.title, actionUrl: `/guest-portal/stay`, entityType
     kind, entityId: id}. Guest reads via the existing /notifications/:token centre —
     acceptance "complete → notification" asserts THIS row.
  5. Idempotent: ack/progress on already-in_progress → 200 no-op (guest double-tap
     safe); assign same assignee → 200.
- guest-requests.service.ts — the dispatch + aggregate live here; routes file stays thin
  (tickets.routes/service split precedent).

### 2.2 Schema (additive only, L5 locked)

model GuestRequestNote { id, tenantId, propertyId, kind, canonicalId, authorId, body,
createdAt, @@index([tenantId, kind, canonicalId]) } → migration ships via the repo's
normal migration path; on the drifted dev DB apply with `npx prisma db execute --file`
(additive SQL, IF NOT EXISTS) — NEVER prisma migrate dev as a repair path.
Notes for tickets do NOT use this table (TicketMessage.isInternal is the durable
notes model there — L5).

### 2.3 Web

- apps/web/src/api/guestRequests.ts — listGuestRequests(params), guestRequestAction(kind,
  id, action, body) — axios instance the other api/* clients use.
- apps/web/src/hooks/useGuestRequestsStaff.ts — key ['guest-requests-staff', params];
  mutations invalidate that key. mirror the useTasks conventions.
- app/tasks/page.jsx — third tab: <TabsTrigger value="guest-requests">Guest
  requests</TabsTrigger> + <TabsContent> with GuestRequestsTable (kind Badge, title,
  guest/room/conf, status Badge, notes count, assignee, createdAt; row click →
  GuestRequestInspector Drawer: meta grid, action buttons gated by trying the mutation
  (server enforces; hide on error is NOT assumed — buttons render, 403s toast), notes
  thread (staff-only, visually distinct bordered block; for kind ticket the thread reads
  TicketMessage isInternal via the existing ticket transport), assign staff picker
  (useHousekeepingStaff)). hk/maint rows render a "Open housekeeping board" deep-link
  instead of inline lifecycle buttons (D6 lock).
- NO guest-side file changes. NO new framer-motion. Tailwind v4 only. ds-hygiene: page.jsx
  edits can trip the ratchet — re-baseline as a separate explicit commit if it fires
  (sanctioned F6-03 pattern).

### 2.4 Red-first tests (fail before implementation)

API — apps/api/tests/integration/f8-02-guest-requests-staff.test.ts (supertest,
helpers/server.js, own-tenant seeding, tenant.delete cleanup; extend the f8-01 seed
with one claim per kind via real guest POSTs + staff login):

1. GET /v1/guest-requests empty tenant → 200 {data: []}.
2. After guest submits concierge item → staff list row: kind concierge, title, guest
   name join, status open, internalNotesCount 0.
3. No Authorization → 401; staff role lacking task:update → 403 on assign AND notes;
   lacking task:read → 403 on GET.
4. assign concierge {assigneeId} → ConciergeItem.assigneeId set + auditLog row action
   guest_request.assign.
5. ack ticket → status in_progress; complete concierge → status done + Notification
   row {guestId, type guest_request} + guest GET /notifications/:token lists it.
6. cancel housekeeping claim → HousekeepingTask cancelled/skipped + Notification row.
7. notes concierge → GuestRequestNote row persisted; guest GET /stay/:token/requests
   payload contains NO note body (red-test the public projection).
8. notes ticket → TicketMessage isInternal=true row; guest ticket read shows no body.
9. complete on kind order → 409 INVALID_ACTION.
10. cross-tenant: other tenant's token on /v1/guest-requests sees zero rows; action on
    other tenant's canonical id → 404.
    Web — apps/web/src/hooks/useGuestRequestsStaff.test.tsx (jsdom pragma, mock api):
11. queryKey ['guest-requests-staff', params]; every mutation invalidates it.
    Browser — .vimad-evidence/production-finish/f8-02-staff-lens/f802-ev1.mjs
    (playwright, f801-ev1.mjs pattern, viewport 1440×1600, staff login + property store +
    guest token via addInitScript, tokens never printed):
12. Full acceptance journey: guest concierge submit (API) → staff lens lists it →
    assign → ack → guest list status in_progress after reload → complete → guest
    notifications centre contains the completion row (poll ≤30s). Screenshots to
    viewports/ + REPORT.json.

## 3. Constraints (carried from Round 8 + F8-01)

- Branch finish/f8-02-staff-lens from origin/main; explicit-path commits only; alien
  files (apps/api/tests/integration/p84-token-typing.test.ts, package-lock.json) NEVER
  swept into any commit.
- Tokens/secrets never printed in logs, tests, screenshots, or chat.
- One PR (PR-B), CI green + browser evidence before merge; two-source verify on main
  after squash-merge; branch cleanup after.
- Local gates before EVERY push: api tsc + api unit (vitest run src/ — the F8-01 CI
  failure was unit-only) + changed-file web eslint + integration suites for touched
  areas.

## 4. Verification debt to clear AT CODE TIME (read verbatim before writing that part)

V1 apps/api/src/index.ts — exact mount anchor + surrounding routers for the new staff
router.
V2 apps/api/src/modules/tasks/tasks.service.ts — completeTask/cancelTask/updateTask
semantics + return shapes the dispatch relies on.
V3 apps/api/src/modules/housekeeping/housekeeping.service.ts — assignTask/startTask/
completeTask/skipTask signatures + permission shape (housekeeping:assign vs update).
V4 apps/api/src/modules/concierge/concierge.service.ts — updateItem signature + status
transitions it permits.
V5 apps/web/src/api/tasks.ts + axios client shape — the new api client mirrors it.
V6 apps/web/src/hooks/guestPortalApi.ts — confirm notifications(token) transport for
the evidence runner's guest-side check.

replaces:

- apps/web/src/components/layout/AlertCluster.tsx
- apps/web/src/components/patterns/NeedsAttention.tsx

# F5-02 Capability & Endpoint Manifest — Unified alert model

## A. Files read

- `apps/web/src/components/layout/AlertCluster.tsx` — 86 lines — git blob `84fc4a24c7d98ce9576e0942e455c47c12095a9e`
- `apps/web/src/components/patterns/NeedsAttention.tsx` — 102 lines — git blob `4d6bbfb820bc14ce7cfa92101ae85f20d25daf33`
- `apps/web/src/components/layout/Topbar.tsx` — 202 lines — git blob `3690d1f2ce5fcd61acac45c25e5d9e22be028d44`
- `apps/web/src/components/layout/Topbar.jsx` — absent in tree (checked path)
- `apps/web/src/lib/dashLinks.js` — 119 lines — git blob `8b093200f591383b55f7cc889d7f826ab1efe25d`
- `apps/web/src/api/exceptions.ts` — 45 lines — git blob `f27bec23f7742eb9b8d8a0bb5917a38485530c90`
- `apps/web/src/hooks/useDashboard.ts` — 150 lines — git blob `89146a772f0aef7123a2dd47c444aca4d313cb41`
- `apps/web/src/app/app/dashboard/compositions/models.ts` — 364 lines — git blob `753118b468efe88cb91dcc0389841686b4f637be`
- `apps/web/src/app/app/dashboard/compositions/useDashboardBundle.ts` — 189 lines — git blob `d34b7068a13e43c5a99d084c12c1909c5227dedc`
- `apps/api/src/modules/exceptions/exceptions.routes.ts` — 700 lines — git blob `e3f76f48ef0d913734976cbf477ea0b17cb326b4`
- `apps/api/prisma/schema.prisma` — 4738 lines — git blob `69a2ce0fbf8b13f516e3f2dc1a969003df363357`

## B. Capability table

| ID    | Capability                                                    | Source                                               | Trigger                         | Permission guard                                                             | API/hook                                                                   | Keyboard                              | States                                            | New location                                                             | Test ID                   | Disposition |
| ----- | ------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------- | ----------- |
| C-001 | Topbar Needs Attention count and link                         | AlertCluster.tsx:33 listExceptions open; counts.open | Topbar alert chip               | Auth session and exception read when permitted                               | GET /v1/exceptions?status=open&propertyId via useExceptionQueue shared key | Link keyboard                         | Loading/visible count/empty                       | Unified model visible count (same builder and hidden store as dashboard) | alert/topbar-count.test   | Elevated    |
| C-002 | Topbar Inbox unread link and count                            | AlertCluster.tsx:48-87 commsApi.getUnreadCount       | Inbox icon chip                 | Auth session                                                                 | Existing commsApi unread polling (separate from alert model)               | Link keyboard; aria-label             | Unread count 0/N                                  | Preserved Inbox chip                                                     | alert/inbox.test          | Preserved   |
| C-003 | Needs Attention items from canonical open exceptions          | AlertCluster base and F5-02 shared source            | Topbar and dashboard queue      | exception read for exception query; dashboard alert endpoint guard unchanged | Shared useExceptionQueue query key and propertyId                          | Links to actionUrl or /app/exceptions | Open exceptions only; never ack writes            | buildUnifiedAlertItems exception inputs                                  | model/exceptions.test     | Elevated    |
| C-004 | Needs Attention dashboard alert stream items                  | NeedsAttention via useDashboardAlerts                | Both surfaces                   | Existing dashboard alert endpoint guard                                      | useDashboardAlerts shared React Query key                                  | Links to actionUrl when safe          | Alert severities/info                             | buildUnifiedAlertItems dashboard input                                   | model/alerts.test         | Elevated    |
| C-005 | Cross-source dedupe and severity ordering                     | New alertModel.ts                                    | Both surfaces                   | Same data for both                                                           | Pure buildUnifiedAlertItems                                                | Consistent tab order                  | Duplicate titles; critical/warning/info/success   | Deterministic sort and dedupe                                            | model/dedupe.test         | Elevated    |
| C-006 | Needs Attention row links                                     | NeedsAttention item links                            | Visible items                   | Item href safe internal or undefined                                         | Router Link; no raw anchor                                                 | Keyboard link                         | Href present/absent                               | Preserved in rewritten NeedsAttention                                    | ui/links.test             | Preserved   |
| C-007 | Individual local dismissal/hiding                             | NeedsAttention Hide on this device                   | Hide button per item            | Local device state only                                                      | No API call; never Exception /ack                                          | Button keyboard                       | Item hidden on both surfaces immediately          | Shared device hide store                                                 | store/share.test          | Elevated    |
| C-008 | Show hidden / restore hidden items                            | NeedsAttention Show hidden                           | Show hidden and unhide controls | Local device state only                                                      | No API call                                                                | Buttons keyboard                      | Hidden count; show hidden; unhide one; unhide all | Shared store and current-item-aware count                                | store/restore.test        | Elevated    |
| C-009 | One alert surface in dashboard and one count source in topbar | F5-01 models and AlertCluster                        | Dashboard + topbar              | Role visibility and shared permission-gated sources                          | Same builder, query keys and device store                                  | DOM order stable                      | No second AlertsPanel                             | Shared model across AlertCluster and NeedsAttention                      | ui/one-model.test         | Elevated    |
| C-010 | Property switch changes data and local hide scope             | usePropertyStore currentPropertyId                   | Property selection              | Server property access authoritative                                         | Property-scoped exception query and device storage key                     | Property switcher unchanged           | Pending queries/property change                   | Property-scoped keys                                                     | model/property-scope.test | Elevated    |
| C-011 | Explicit non-authoritative disclosure                         | F5-02 contract                                       | Needs Attention footer          | None                                                                         | Visible text                                                               | Readable text                         | Always shown with hiding                          | Device-local hiding only — never an organisation acknowledgement         | ui/honesty.test           | Elevated    |

## C. Routes and deep links

- `/app/exceptions` remains the topbar exception queue link target. Item links use server `actionUrl` when it begins with `/` and fall back to `/app/exceptions` for exceptions. Dashboard alert `actionUrl` used only when internal, otherwise item is non-link text.
- Inbox link `/app/comms` remains unchanged. No new route and no old route removal.

## D. Permission matrix

| Capability                                     | Role with exception read                       | Role without exception read                | Server Exception /ack       | Local hide store                                          |
| ---------------------------------------------- | ---------------------------------------------- | ------------------------------------------ | --------------------------- | --------------------------------------------------------- |
| Open Exception items                           | Queried property-scoped and shared             | Query disabled; dashboard alerts only      | Never called by alert model | Local only                                                |
| Dashboard alert items                          | Included subject to existing endpoint response | Same existing endpoint guard               | Never called                | Local only                                                |
| Topbar visible count and Needs Attention items | Identical for same property and hidden set     | Identical for same property and hidden set | N/A                         | Shared instantly in tab and across tabs via storage event |

## E. Dispositions

- All rows Preserved, Elevated or Relocated; no capability Removed.
- Inbox unread is explicitly separate and preserved. Old `dashLinks` alert dismissal helpers remain on disk for other callers but are not used by the unified surfaces.

## F. Backend and acknowledgement boundary

- Verified current schema: no `AlertAcknowledgement` model exists, so F5-02 uses the specified local non-authoritative default.
- `Exception` lifecycle (`open` → `acknowledged`) belongs to `/v1/exceptions/:id/ack` and exception work queues, not generic dashboard alert hiding. Alert model never calls `/ack`, `/resolve`, or `/dismiss`.
- `ops.exceptions` remains available to F5-01 blocker counts but is removed from `getAttentionItems` so dashboard and topbar consume one canonical exception source rather than three overlapping lists.
- Shared device store stores item keys per propertyId and broadcasts `vimad:alert-hide-changed` in-tab plus `storage` cross-tab. Both surfaces filter with the same pure visibility function.

## Mechanical tokens

- Base handler tokens include `onClick=`, `onClick`, `useQuery(`, and `usePermission(`. Each remains present in the rewritten components or this manifest.

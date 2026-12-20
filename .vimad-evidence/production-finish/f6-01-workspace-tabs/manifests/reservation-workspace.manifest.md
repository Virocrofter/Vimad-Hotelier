replaces:

- apps/web/src/app/app/reservations/detail/ReservationWorkspace.jsx
- apps/web/src/components/ui/tabs.tsx

# F6-01 Capability & Endpoint Manifest — Reservation workspace tabs

## A. Files read

- `apps/web/src/app/app/reservations/detail/ReservationWorkspace.jsx` — 909 lines — git blob `334dd3853cceb728fc46d005e7076f4f753b46d1`
- `apps/web/src/app/app/reservations/detail/page.jsx` — 1240 lines — git blob `b1e6e1f2d1059f24971c024dba04359515da6c2d`
- `apps/web/src/components/ui/tabs.tsx` — 212 lines — git blob `0e25945eb70deacd8905b243921c3c39ee3f2939`
- `apps/web/src/components/ui/dialog.tsx` — 228 lines — git blob `8dba5805aa7cf5e12ad79d980708650c6ec66a15`
- `apps/api/src/modules/reservations/reservations.workspace.routes.ts` — 192 lines — git blob `f861525b502b0e7aaa4e7dece97686b294c76c3a`

## B. Capability table

| ID    | Capability                                                      | Source                                                                      | Trigger                   | Permission guard                    | API/hook                                  | Keyboard                                          | States                                                                 | New location                                                  | Test ID                  | Disposition          |
| ----- | --------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------- | ----------------------------------- | ----------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------ | -------------------- |
| C-001 | Workspace query and mutation invalidation                       | ReservationWorkspace data hooks and runAction invalidation                  | Load and action success   | Existing API guards                 | Unchanged hooks once per body mount       | Automatic                                         | Loading/error/data                                                     | Single body instance below controlled tabs                    | workspace/data.test      | Preserved            |
| C-002 | Action bar, validActions, guarded modal and confirmations       | Header actions and action modal                                             | Always visible above tabs | Server validActions and permissions | Existing lifecycle endpoints              | Dialog keyboard/confirmations                     | Status guards, error text                                              | Preserved outside panels                                      | actions/lifecycle.test   | Preserved            |
| C-003 | Guests and companions                                           | ws-guests section                                                           | Overview tab              | Existing guards                     | Existing workspace data                   | Links                                             | Data/empty                                                             | Overview forceMount panel                                     | tabs/overview.test       | Preserved            |
| C-004 | Group context and GroupSection links                            | GroupSection / group content                                                | Overview tab              | Existing group guards               | Existing group queries                    | Links                                             | Group present/absent                                                   | Overview panel                                                | tabs/group.test          | Preserved            |
| C-005 | Documents upload and mark signed                                | Documents section                                                           | Overview tab              | Existing file/document guards       | Upload/PATCH endpoints                    | File input and buttons                            | Pending input survives hidden                                          | Overview forceMount panel                                     | tabs/docs.test           | Elevated             |
| C-006 | DateChangePreview                                               | DateChangePreview component                                                 | Stay tab                  | Existing guards                     | Current preview API unchanged until F6-02 | Inputs and buttons                                | Quote preview/conflicts                                                | Stay panel                                                    | tabs/stay.test           | Preserved            |
| C-007 | Room & operations and task/assignment controls                  | Room & operations section                                                   | Stay tab                  | Existing guards                     | Existing move/room/task endpoints         | Inputs/buttons                                    | Form state survives switch                                             | Stay forceMount panel                                         | tabs/room.test           | Elevated             |
| C-008 | Folio, charges, payments, PaymentRequestsPanel and AddItemPanel | Folio section and panels                                                    | Folio/Payments tab        | Existing folio guards               | Existing folio/payment endpoints          | Inputs/buttons/links                              | Unsaved item form survives hidden                                      | Folio/Payments forceMount panel                               | tabs/folio.test          | Elevated             |
| C-009 | Messages and communication data                                 | Messages section                                                            | Tasks/Communication tab   | Existing comms guards               | Existing comms endpoints                  | Links/inputs                                      | Threads and unread                                                     | Tasks/Communication panel                                     | tabs/comms.test          | Preserved            |
| C-010 | Traces & flags                                                  | ws-traces section                                                           | Stay tab                  | Existing guards                     | Workspace traces data                     | Read                                              | Flags list                                                             | Stay panel                                                    | tabs/traces.test         | Preserved            |
| C-011 | Timeline / audit                                                | ws-history section                                                          | Audit tab                 | Existing guards                     | Workspace timeline                        | Scroll                                            | Audit rows/empty                                                       | Audit forceMount panel                                        | tabs/audit.test          | Preserved            |
| C-012 | Compound tabs primitive and legacy tabs API                     | components/ui/tabs.tsx Tabs, TabsList, TabsTrigger, TabsContent, LegacyTabs | Consumers and workspace   | Presentational                      | No API and no new package dependency      | ArrowLeft/Right/Home/End; roving tabindex         | Legacy array API unchanged; compound controlled/uncontrolled unchanged | Extended TabsList prop forwarding and forceMount content only | ui/tabs-compat.test      | Elevated             |
| C-013 | forceMount inactive panels remain mounted with hidden           | TabsContent forceMount                                                      | Five workspace panels     | Same content mounted once           | No remount side effects                   | Hidden attribute semantics                        | Unsaved input persists and hidden=true when inactive                   | TabsContent forceMount + hidden                               | ui/force-mount.test      | Elevated             |
| C-014 | URL ?tab=overview                                               | stay                                                                        | folio                     | tasks                               | audit and hash aliases                    | workspaceTabs.ts and ReservationWorkspaceTabs.tsx | Direct link, select and browser history                                | Detail route guard unchanged                                  | Router search navigation | Browser back/forward | Invalid tab fallback; #folio and legacy hash mapping | Typed URL wrapper | url/tab-state.test | Elevated |
| C-015 | Old sticky scroll-to-section navigation removed from body       | Old sticky nav replaced by TabsList/TabsTrigger                             | Workspace navigation      | Same section destinations mapped    | Controlled tabs                           | Accessible tab roles                              | Exact five labels                                                      | TabsList + five TabsTriggers                                  | tabs/labels.test         | Elevated             |

## C. Routes and deep links

- Route `/app/reservations/detail?id=<id>` unchanged. Query `?tab=overview|stay|folio|tasks|audit` stores selected tab and pushes browser history so back/forward restores tabs.
- Hash mappings: overview/ws-guests/guests/group → overview; stay/ws-stay/dates/rooms/ws-rooms → stay; folio/billing/payments/ws-folio → folio; tasks/messages/communication/ws-messages → tasks; audit/timeline/history/ws-history → audit. Initial hash maps without tab query then canonicalizes to `?tab=...` with replace.
- Detail page non-flag legacy fallback and all internal links to sections/records remain registered.

## D. Permission matrix

- Existing API permissions, `validActions` and modal guards apply exactly as before. Tabs do not alter role visibility and do not make API calls themselves. Hidden panels stay mounted but are marked `hidden` for assistive and visual semantics.

## E. Dispositions

- All rows Preserved, Elevated or Relocated; none Removed. Legacy `Tabs` array API and compound uncontrolled/controlled modes are preserved. Sticky nav is Elevated to five URL-controlled tabs.

## F. Primitive and implementation boundary

- Existing custom `components/ui/tabs.tsx` is extended only with `forceMount` and `TabsList` prop forwarding. `TabsContent` with `forceMount` never unmounts inactive children and applies `hidden` plus `hidden` class. Without forceMount, legacy unmount behavior stays unchanged.
- `ReservationWorkspace.jsx` stays ONE body instance with `activeTab` and `onTabChange` props. Its five `<TabsContent forceMount>` blocks partition the existing sections without duplicating components. New typed `ReservationWorkspaceTabs.tsx` handles router state and detail page imports it.
- No `@radix-ui/react-tabs` dependency and no package.json/package-lock change. DateChangePreview stays for F6-02.

## Mechanical tokens

- `onClick=`, `onChange=`, `onKeyDown=`, `useState(`, `useEffect(` remain in extended/new files or in this manifest.

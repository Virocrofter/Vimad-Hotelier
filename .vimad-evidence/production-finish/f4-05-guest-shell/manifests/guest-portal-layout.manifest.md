---
replaces:
  - apps/web/src/app/guest-portal/layout.tsx
---

# F4-05 Capability & Endpoint Manifest — Guest shell

Batch: `F4-05` · Screen: guest portal shell · Plan authority: Amendment 2 §4, §5.2 and §3.5.

## A. Files read

- `apps/web/src/app/guest-portal/layout.tsx` — 289 lines — git blob `2e01f20d090fd54d6c5832f4c8728e0e15190151`
- `apps/web/src/app/guest-portal/components.jsx` — 1326 lines — git blob `034dd5a3526932a777cb972314857149900151f6`
- `apps/web/src/hooks/useGuestPortalData.ts` — 245 lines — git blob `0dcd779aedcc41aac0ebb6be57da903dbcc8e620`
- `apps/web/src/hooks/guestPortalApi.ts` — 738 lines — git blob `b2679674452e0b9626308a2e5ceaafd69804ed21`
- `apps/web/src/components/router/GuestAuthGuard.tsx` — 28 lines — git blob `0cc93aa61467c00b0f93a35699757698b870c993`
- `apps/web/src/router.tsx` — 570 lines — git blob `8d6b42b8547dd247271ade2d4d20cc25c87303af`
- `docs/amendment-2/backend-map.md` — 110 lines — git blob `05c708b459b134fbcb022db98141e872add35072`
- `scripts/manifest-check.mjs` — 25 lines — git blob `03e853cd9c286c0fd761a7a7d7c3cf8b2ed6a538`

## B. Capability table

| ID    | Capability                                   | Source file:line                | Trigger                                     | Permission guard                      | API/hook and endpoint                               | Keyboard                                  | States covered                       | New location                                | Test ID                  | Disposition |
| ----- | -------------------------------------------- | ------------------------------- | ------------------------------------------- | ------------------------------------- | --------------------------------------------------- | ----------------------------------------- | ------------------------------------ | ------------------------------------------- | ------------------------ | ----------- |
| C-001 | Desktop dashboard link                       | layout.tsx:54 onClick/NavLink   | Sidebar link                                | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Current/default active               | Desktop primary Home                        | nav/home.test            | Relocated   |
| C-002 | My bookings links and location               | layout.tsx:59; onClick=         | Sidebar and mobile links                    | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Current/default active               | More My Bookings plus preserved URL         | nav/bookings.test        | Relocated   |
| C-003 | Digital key access gated by server readiness | layout.tsx:64; onClick=         | Sidebar and mobile links                    | Guest session; server digitalKeyReady | GET guest-portal/stay/:token via useStayDetails     | Enter/Space; Tab                          | Ready/unavailable; old URL resolves  | More Digital Key conditional                | nav/key.test             | Elevated    |
| C-004 | In-stay home navigation                      | layout.tsx:68; onClick=         | Nav links                                   | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Active state                         | Primary Stay destination                    | nav/stay.test            | Preserved   |
| C-005 | Billing destination                          | layout.tsx:73; onClick=         | Nav links                                   | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Active state; aria-current           | Primary Billing destination                 | nav/billing.test         | Preserved   |
| C-006 | Loyalty destination                          | layout.tsx:78; onClick=         | Nav link                                    | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Active state                         | More Loyalty and desktop secondary item     | nav/loyalty.test         | Relocated   |
| C-007 | Messages destination                         | layout.tsx:82; onClick=         | Nav links                                   | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Active state                         | Primary Messages destination                | nav/messages.test        | Preserved   |
| C-008 | Profile destination and user menu link       | layout.tsx:87,225; onClick=     | Nav and header links                        | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Active state                         | More Profile and header profile link        | nav/profile.test         | Relocated   |
| C-009 | Bottom help and settings links               | layout.tsx:106,110; onClick=    | Sidebar footer links                        | Guest session                         | Router navigation                                   | Enter/Space; Tab                          | Default                              | More Help and Settings                      | nav/more.test            | Relocated   |
| C-010 | Sign-out lifecycle                           | layout.tsx:51,128; navigate(    | Sign out buttons and links                  | Guest session clear                   | useGuestSignOut; navigate(/guest-portal/auth/login) | Enter/Space; Tab                          | Sign out navigation                  | Desktop and More Sign out                   | nav/logout.test          | Preserved   |
| C-011 | Sidebar open/collapse toggle                 | layout.tsx:114; onClick=        | Top header button                           | Staff shell none; guest local state   | Local sidebarOpen state                             | Enter/Space; Tab; aria-label              | Open/closed                          | Desktop accessible collapse button          | shell/collapse.test      | Elevated    |
| C-012 | Mobile More bottom trigger                   | layout.tsx:193; onClick=        | Mobile More button                          | Guest session                         | Local sheet open state                              | Enter/Space; Escape                       | Open/closed                          | The single More trigger                     | shell/more-trigger.test  | Preserved   |
| C-013 | Mobile top More trigger and overlay          | layout.tsx:136,242; onClick=    | Duplicate mobile triggers and overlay       | Guest session                         | Local mobileMenu state                              | Click; Escape absent                      | Overlay open/close                   | Consolidated into the one More dialog       | shell/more-dialog.test   | Elevated    |
| C-014 | Mobile raw-anchor navigation                 | layout.tsx:162-193 raw <a href> | Mobile bottom navigation                    | Guest session                         | Full page anchors replaced by NavLink               | Tab/Enter                                 | Deep-link navigation                 | NavLink five destinations; zero raw anchors | shell/navlink.test       | Elevated    |
| C-015 | Notifications header link                    | layout.tsx:216 onClick/Link     | Header bell link                            | Guest session                         | Router navigation to messages/notifications         | Enter/Space; Tab                          | Accessible link name                 | Header Notifications link                   | shell/header.test        | Preserved   |
| C-016 | Outlet and route composition                 | layout.tsx:254 Outlet           | Shell child routes                          | GuestAuthGuard or legacy guest route  | React Router Outlet                                 | Browser tab order                         | Nested page content retained         | Outlet below session banner                 | shell/outlet.test        | Preserved   |
| C-017 | Stay data loading for shell context          | useStayDetails in layout.tsx    | Shell property and digital-key state        | Guest token; backend scope            | useStayDetails -> guestPortalApi.getStayDetails     | Retry button when retryable               | Loading/error/data; digitalKeyReady  | Typed shell context and state banners       | shell/stay-state.test    | Elevated    |
| C-018 | Five destination mobile geometry             | New F4-05 contract              | Five equal-width items                      | None beyond session                   | No additional API                                   | One-word labels; >=11px; >=44px targets   | 320/360/390 and desktop              | Five-item mobile grid                       | browser/geometry.test    | Elevated    |
| C-019 | More Radix dialog behaviour                  | New F4-05 contract              | GuestMoreSheet.tsx                          | Same as contained links               | No new API                                          | Focus trap; Escape; outside; focus return | Bottom sheet <768px; centred >=768px | GuestMoreSheet.tsx                          | browser/more-a11y.test   | Elevated    |
| C-020 | Designed session error states                | New F4-05 contract              | Sign-in, expired, wrong-stay, retry banners | No private data                       | Status from useStayDetails error                    | Action Link/button                        | 401/403/404/other/no token           | getGuestSessionBanner                       | shell/session-state.test | Elevated    |

## C. Routes and deep links

- Preserved and never redirected away: `/guest-portal`, `/guest-portal/stay`, `/guest-portal/billing`, `/guest-portal/messages`, `/guest-portal/messages/notifications`, `/guest-portal/profile`, `/guest-portal/profile/documents`, `/guest-portal/profile/preferences`, `/guest-portal/loyalty`, `/guest-portal/my-stays`, `/guest-portal/booking`, `/guest-portal/keys`, `/guest-portal/support`, `/guest-portal/check-in/digital-key`.
- New primary canonical links: Home `/guest-portal` (exact/end match), Stay `/guest-portal/stay`, Billing `/guest-portal/billing`, Messages `/guest-portal/messages`. Query strings and hashes remain handled by the destination routes.
- More links: My Bookings `/guest-portal/my-stays`, Loyalty `/guest-portal/loyalty`, Profile `/guest-portal/profile`, Documents `/guest-portal/profile/documents`, Help `/guest-portal/support`, Settings `/guest-portal/profile/preferences`. Digital Key `/guest-portal/check-in/digital-key` is included only when server availability is true.
- Legacy shell and deep links remain registered by `router.tsx`: `/guest/*`, `/guest-portal/keys` and `/guest-portal/booking` are not deleted. `/guest-portal/keys` and old booking URLs keep resolving even though the shell moves their primary presentation.

## D. Permission matrix

| Capability                                          | Verified guest                              | Unauthenticated/no token                                       | Expired token (401/403)                                          | Wrong-stay token (404)                           | API-denied staff/foreign tenant                   |
| --------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------- |
| Primary navigation and Outlet                       | Allowed within route guard                  | Legacy shell renders sign-in banner; protected guard redirects | Designed expired banner and verify action; backend still 401/403 | Designed wrong-stay banner; backend still denies | API-denied; never exposed as success              |
| Digital Key More item                               | Shown only when server availability is true | Hidden/no verified availability                                | Hidden; token denied                                             | Hidden; stay denied                              | Hidden and API-denied                             |
| My Bookings/Loyalty/Profile/Documents/Help/Settings | Allowed when routes are accessible          | Links do not bypass guards; sign-in state explains             | Session re-verification banner                                   | Wrong-stay banner                                | Server permission/stay scope authoritative        |
| Sign out                                            | Allowed                                     | Allowed local session clear                                    | Allowed local session clear                                      | Allowed local session clear                      | Local token clear only; no cross-user data access |

## E. Dispositions

- All rows above use Preserved, Elevated or Relocated only. No route, module or record capability is Removed.
- The two mobile More triggers and local overlay state are Elevated into one accessible dialog trigger; mobile raw anchors are Elevated to NavLink. Sidebar collapse and sign-out are Preserved/Elevated.

## F. Backend-derived additions and Rule V adaptations

- Current backend field is `stay.digitalKeyReady` (verified in `guestPortalApi.ts`). F7-01 will add structured `stay.digitalKey.available`; F4-05 therefore gates on the server-provided current boolean without inventing a new API or schema.
- F4-05 does not call preauth, split, invoice or POPIA admin projections. Those screen dependencies belong to F7-03 and their §8 backend work, not shell navigation.
- Per Amendment 2 §3.5, `guest-portal/**/*.jsx` migration belongs to Round 7; per §5.2 `StayBanner.jsx` retirement belongs to F7. `components.jsx` and `StayBanner.jsx` are therefore untouched and their capabilities remain mapped above.

## Mechanical token register

| Token       | Source                                   | Disposition                                             |
| ----------- | ---------------------------------------- | ------------------------------------------------------- |
| `navigate(` | Base layout.tsx handler/navigation token | Preserved or represented by capability rows C-001–C-020 |
| `onClick=`  | Base layout.tsx handler/navigation token | Preserved or represented by capability rows C-001–C-020 |

---
replaces:
  - apps/web/src/router.tsx
---

# F4-06 Capability & Endpoint Manifest — Operator shell

## A. Files read

- `apps/web/src/router.tsx` — 570 lines — git blob `8d6b42b8547dd247271ade2d4d20cc25c87303af`
- `apps/web/src/app/app/agent/page.jsx` — 253 lines — git blob `2b56df3778c5d4d9bbf7749962a3a86617cbaecb`
- `apps/web/src/stores/authStores.ts` — 90 lines — git blob `53c96cfb8b08917bc74bfbbc8da31dd5932afca0`
- `apps/web/src/api/client.ts` — 506 lines — git blob `4996d120c53be100c3ab0373a0f6507eede52cab`
- `apps/web/src/api/flags.ts` — 29 lines — git blob `3bd7a0d54221273997dcf4e4ab91032262c52beb`
- `apps/web/src/components/FlagsProvider.tsx` — 49 lines — git blob `b89ea0ae568171e8e2ea424bf7970b3f555abbd4`
- `apps/api/src/modules/agents/agents.routes.ts` — 69 lines — git blob `5ce66f2818694e2f289cfb461f766129cfa3185e`
- `apps/api/src/modules/agents/agents.service.ts` — 347 lines — git blob `04c2abecc57377f936f850bfeff6b5929a350970`
- `docs/amendment-2/backend-map.md` — 110 lines — git blob `05c708b459b134fbcb022db98141e872add35072`

## B. Capability table

| ID    | Capability                              | Source                                           | Trigger                 | Permission guard                                      | API/hook                                                                 | Keyboard                                | States                                | New location                                                           | Test ID                   | Disposition |
| ----- | --------------------------------------- | ------------------------------------------------ | ----------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------- | ------------------------- | ----------- |
| C-001 | Operator shell isolation                | New F4-06 layout                                 | /operator route tree    | operator_portal flag plus operator session            | Operator store and operator api only                                     | Keyboard navigation                     | Enabled/disabled/no session           | OperatorLayout with no staff nav, palette, property switcher or Create | OperatorShell.test        | Elevated    |
| C-002 | Operator auth login and token lifecycle | New login page/store                             | /operator/login         | Separate operator session key                         | POST /auth/login; POST /auth/refresh via operator client                 | Labels and submit                       | Invalid credentials/2FA/role mismatch | operatorAuthStore and api/operator.ts                                  | operatorAuthStore.test    | Elevated    |
| C-003 | Availability destination                | New operatorNav                                  | /operator               | Guarded operator session                              | Honest Round 10A empty state; overview only for identity                 | NavLink keyboard                        | Active/empty                          | Desktop rail and mobile drawer                                         | nav/availability.test     | Elevated    |
| C-004 | New quote destination                   | New operatorNav                                  | /operator/quote         | Guarded operator session                              | Honest Round 10A placeholder                                             | NavLink keyboard                        | Empty/honest                          | Desktop and mobile nav                                                 | nav/quote.test            | Elevated    |
| C-005 | My options destination                  | New operatorNav                                  | /operator/options       | Guarded operator session                              | Honest Round 10A placeholder                                             | NavLink keyboard                        | Empty/honest                          | Desktop and mobile nav                                                 | nav/options.test          | Elevated    |
| C-006 | Bookings destination                    | New operatorNav                                  | /operator/bookings      | Guarded operator session                              | Existing GET /agents/portal/bookings not yet full 10A; shell placeholder | NavLink keyboard                        | Empty/honest                          | Desktop and mobile nav                                                 | nav/bookings.test         | Elevated    |
| C-007 | Booking detail route                    | Router addition                                  | /operator/bookings/:id  | Guarded operator session                              | Placeholder only in F4-06                                                | Keyboard and browser back               | Deep-linkable placeholder             | Child route                                                            | route/booking-detail.test | Elevated    |
| C-008 | Rooming lists destination               | New operatorNav                                  | /operator/rooming-lists | Guarded operator session                              | Honest Round 10A placeholder                                             | NavLink keyboard                        | Empty/honest                          | Desktop and mobile nav                                                 | nav/rooming.test          | Elevated    |
| C-009 | Statements destination                  | New operatorNav                                  | /operator/statements    | Guarded operator session                              | Honest Round 10A placeholder                                             | NavLink keyboard                        | Empty/honest                          | Desktop and mobile nav                                                 | nav/statements.test       | Elevated    |
| C-010 | Documents destination                   | New operatorNav                                  | /operator/documents     | Guarded operator session                              | Honest Round 10A placeholder                                             | NavLink keyboard                        | Empty/honest                          | Desktop and mobile nav                                                 | nav/documents.test        | Elevated    |
| C-011 | Users admin-only destination            | New operatorNav and route guard                  | /operator/users         | operator_portal plus isOperatorAdmin                  | Honest Round 10A placeholder                                             | Hidden for non-admin; route also denies | Admin/booker                          | Admin-only nav and route                                               | role/users.test           | Elevated    |
| C-012 | Operator topbar identity and currency   | New OperatorLayout                               | Topbar                  | Operator session                                      | GET /v1/agents/portal/overview via operator client for account name      | Accessible user menu                    | Loading/error name fallback; ZAR      | Operator name, ZAR and support label                                   | shell/topbar.test         | Elevated    |
| C-013 | Operator logout                         | New store and layout                             | Topbar and mobile menu  | Operator session only                                 | clearSession removes only operator storage key                           | Enter/Space; menu keyboard              | Local staff session unaffected        | Sign out to /operator/login                                            | store/logout.test         | Elevated    |
| C-014 | Legacy /app/agent role separation       | router.tsx agent route; agent/page.jsx preserved | /app/agent              | travel_agent role redirects; staff roles retain route | Existing agent page for staff only                                       | Browser history replace                 | Operator redirect/staff read lens     | LegacyAgentRedirect wrapper                                            | role/agent-redirect.test  | Relocated   |
| C-015 | Feature-flag fail-safe                  | useLiveFlag operator_portal default false        | All operator routes     | Live flags plus operator session                      | FlagsProvider /v1/flags/evaluate                                         | No inaccessible controls                | Flag off honest disabled screen       | OperatorAuthGuard and login                                            | flag/disabled.test        | Elevated    |

## C. Routes and deep links

- New: `/operator/login`, `/operator` (Availability), `/operator/quote`, `/operator/options`, `/operator/bookings`, `/operator/bookings/:id`, `/operator/rooming-lists`, `/operator/statements`, `/operator/documents`, `/operator/users`. All query strings/hashes remain owned by React Router and page state.
- `/app/agent` remains registered. Only `travel_agent` user sessions are replaced-redirected to `/operator`; owner/admin/front-desk and other staff roles keep the existing staff read lens. Legacy `/agent` is untouched.
- Unknown routes and all existing routes in `router.tsx` remain unchanged.

## D. Permission matrix

| Capability                     | Operator admin                         | Operator booker                        | Staff role                             | Guest / unauthenticated                             | API enforcement                                                 |
| ------------------------------ | -------------------------------------- | -------------------------------------- | -------------------------------------- | --------------------------------------------------- | --------------------------------------------------------------- |
| Operator shell and primary nav | Flag + session allowed                 | Flag + session allowed                 | Blocked/redirected to appropriate home | Redirect to /operator/login or flag-disabled screen | `/agents/portal` agentOnly + tenant scope remains authoritative |
| Users nav and route            | Allowed                                | Hidden and route-denied                | Blocked                                | Blocked                                             | Future 10A user APIs must repeat server authorization           |
| Overview identity read         | Allowed through operator Bearer client | Allowed through operator Bearer client | Not called by staff shell              | Not called                                          | Existing backend agent account scope                            |
| Legacy /app/agent              | Redirect to /operator                  | Redirect to /operator                  | Allowed existing read lens             | Existing protected route behavior                   | Unchanged page and APIs for staff                               |

## E. Dispositions

- All rows are Preserved, Elevated or Relocated. No route or staff capability is Removed.
- `app/app/agent/page.jsx` is not rewritten; only its router entry receives a role-conditional redirect wrapper.

## F. Rule V and Round 10A boundary

- Existing portal endpoints are `GET /v1/agents/portal/overview`, `/bookings`, `/invoices` with `authMiddleware + tenantScope + agentOnly`. Shell uses overview for name identity only and honest placeholders for Round 10A screens.
- `operator_portal` had no existing client occurrences. Shell uses existing `useLiveFlag('operator_portal', false)` so it is off by default and requires live flag enablement.
- Operator store persists only in sessionStorage under `vimad_operator_auth_v1`; staff localStorage token and auth store are never written by operator code.

# Manifest — Topbar (staff shell chrome)

Batch: F4-04 · Amendment 2 §5.1 (F4-04) · Base: main@f7e33a4
replaces:

- apps/web/src/components/layout/Topbar.tsx

## A. Files read (lines + blob SHA stamped at batch start)

| Path                                                          | Lines | Blob SHA                                 |
| ------------------------------------------------------------- | ----- | ---------------------------------------- |
| apps/web/src/components/layout/Topbar.tsx                     | 184   | 406fc90a32981438c51b748d39b88169ab0e83a7 |
| apps/web/src/lib/navGroups.js (ROUTE_TITLES + NAV_GROUPS dep) | 189   | 95f8a767ab927fe40479ff8c2039764a37430aed |
| apps/web/src/app/app/layout.tsx (mount point)                 | 48    | 5507c5dd8daee0b4aa0cb49c70a036e598a7dfb1 |

## B. Capability table

| ID    | Capability                                                                                               | Source                 | Trigger           | Permission                  | API                    | Keyboard             | States                   | New location                                       | Test                  | Disposition                                             |
| ----- | -------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------- | --------------------------- | ---------------------- | -------------------- | ------------------------ | -------------------------------------------------- | --------------------- | ------------------------------------------------------- |
| C-001 | Contextual header title (ROUTE_TITLES longest-prefix → NAV_GROUPS fallback; neutral 'Vimad' for unknown) | Topbar.tsx:HeaderTitle | route change      | none (display)              | none                   | —                    | unknown route → neutral  | kept, left zone after property context             | f4-04/topbar-title    | Preserved                                               |
| C-002 | Browser live clock (1s setInterval, en-ZA time+date)                                                     | Topbar.tsx:37-49       | always on         | none                        | none                   | —                    | —                        | REMOVED from bar; demoted into user menu (A2 §5.1) | —                     | Removed (owner-signed below)                            |
| C-003 | Search affordance → dispatches `vimad:open-palette` CustomEvent                                          | Topbar.tsx:59-68       | click; ⌘K primary | none                        | none                   | ⌘K (in palette)      | hidden <md               | kept, right zone                                   | f4-04/topbar-search   | Preserved                                               |
| C-004 | BusinessDatePill mount                                                                                   | Topbar.tsx:69          | render            | none                        | night-audit status [V] | —                    | —                        | relocated: left, after PropertySwitcher            | f4-04/topbar-order    | Preserved                                               |
| C-005 | AlertCluster mount (single alert surface)                                                                | Topbar.tsx:70          | render            | none                        | dashboard alerts API   | —                    | —                        | kept, right zone                                   | f4-04/topbar-order    | Preserved                                               |
| C-006 | GlobalCreateMenu mount                                                                                   | Topbar.tsx:71          | render            | per item (see GCM manifest) | per dialog [V]         | menu keys land F4-04 | empty → hidden           | kept; items become dialogs                         | f4-04/create-dialogs  | Elevated                                                |
| C-007 | ThemeToggle mount                                                                                        | Topbar.tsx:72          | click             | none                        | none                   | —                    | —                        | kept                                               | f4-04/topbar-order    | Preserved                                               |
| C-008 | PropertySwitcher mount                                                                                   | Topbar.tsx:74          | click             | property-scoped roles       | properties API         | —                    | single-property collapse | relocated: FIRST, dominant left context            | f4-04/topbar-order    | Preserved                                               |
| C-009 | User menu: identity block, /app/settings link, logout                                                    | Topbar.tsx:78-138      | click             | authenticated               | useAuth.logout         | —                    | menu open/close          | kept; clock demoted here                           | f4-04/topbar-usermenu | Preserved (+Elevated: gains clock, Escape/focus-return) |
| C-010 | Outside-click dismissal (document mousedown, menuRef)                                                    | Topbar.tsx:44-51       | click-outside     | —                           | —                      | Esc lands F4-04      | —                        | kept                                               | f4-04/topbar-usermenu | Preserved                                               |

## C. Routes

Reads: pathname (title resolution). Links: /app/settings. No query/hash. Unknown → neutral title (no debug leak).

## D. Permission matrix

Chrome visible to all authenticated staff. Create items per GCM registry; property switcher per property scope. Server authorization unchanged (discoverability ≠ boundary).

## E. Dispositions

All Preserved except C-002.
REMOVED — C-002 browser live clock. Amendment basis: A2 §5.1 "The browser clock is removed from the bar (demoted into the user menu)". Value retained inside user menu (C-009). Owner sign-off: Vin — recorded in PR body.

## F. Backend-derived additions (code phase)

Property-change contract: all property-scoped query keys ['x', propertyId, ...] reset + pending requests cancelled (frontend; BusinessDatePill envelope already fixed in hardening).

## §4.2 mechanical tokens (verbatim)

`onClick=` · document `mousedown` listener (dismissal effect) — no keydown/usePermission/navigate/api-literal tokens in base.

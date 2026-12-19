# Manifest — Sidebar (rail-and-flyout chassis)

Batch: F4-04 · Amendment 2 §5.1 · Base: main@f7e33a4
replaces:

- apps/web/src/components/layout/Sidebar.tsx

## A. Files read

| Path                                              | Lines | Blob SHA                                 |
| ------------------------------------------------- | ----- | ---------------------------------------- |
| apps/web/src/components/layout/Sidebar.tsx        | 193   | 2d21d8d2dc82f7eeab080323ec31b502e8bba060 |
| apps/web/src/lib/navGroups.js (NAV_GROUPS source) | 189   | 95f8a767ab927fe40479ff8c2039764a37430aed |

## B. Capability table

| ID    | Capability                                                                                             | Source                    | Trigger      | Permission            | API                               | Keyboard | States                    | New location                                                 | Test                  | Disposition |
| ----- | ------------------------------------------------------------------------------------------------------ | ------------------------- | ------------ | --------------------- | --------------------------------- | -------- | ------------------------- | ------------------------------------------------------------ | --------------------- | ----------- |
| C-001 | Icon rail of 7 NAV_GROUPS (Today…Configuration)                                                        | Sidebar.tsx:96-116        | render       | roles array per group | —                                 | —        | —                         | kept; no eighth area                                         | f4-04/sidebar-groups  | Preserved   |
| C-002 | Chain group gating: `useQuery({ queryKey: ['nav-scope'], queryFn: getScope })`, hasChain = >1 property | Sidebar.tsx:48            | render       | chain context         | GET chains scope (via api/chains) | —        | 1 property → chain hidden | kept                                                         | f4-04/sidebar-scope   | Preserved   |
| C-003 | Hover-preview / click-pin group open; persist UI state localStorage 'nav.chassis.v1'                   | Sidebar.tsx:30-43,113-115 | hover/click  | —                     | —                                 | —        | corrupt JSON → defaults   | kept                                                         | f4-04/sidebar-persist | Preserved   |
| C-004 | Active-route highlight (pathname prefix, aria-current)                                                 | Sidebar.tsx:46-49,119-126 | route change | —                     | —                                 | —        | exact + prefix            | kept                                                         | f4-04/sidebar-active  | Preserved   |
| C-005 | Flyout: items + children (F&B: Floor/Till/KDS/Stock), onNavigate callback                              | Sidebar.tsx:131-185       | hover/click  | per group roles       | —                                 | —        | children indented         | kept; new F4 surfaces enter as children/tabs (≤6 items/area) | f4-04/sidebar-flyout  | Preserved   |
| C-006 | Hide-panel control                                                                                     | Sidebar.tsx:148-156       | click        | —                     | —                                 | —        | —                         | kept                                                         | f4-04/sidebar-persist | Preserved   |
| C-007 | Brand dot → /app/dashboard                                                                             | Sidebar.tsx:97-106        | click        | —                     | —                                 | —        | —                         | kept                                                         | f4-04/sidebar-brand   | Preserved   |

## C. Routes

Reads: pathname. Writes: every NAV_GROUPS item/child `to` (today/stays/operations(+fnb children)/revenue/money/intelligence/configuration — full list in navGroups.js). All deep links preserved.

## D. Permission matrix

Group-level: revenue/money/intelligence/configuration restricted to owner/admin/chain_admin (discoverability filter; server enforces). today/stays/operations: all staff. Chain context: >1 property.

## E. Dispositions

All Preserved. F4-04 changes nothing structural here; §5.1 placement changes land in Topbar/layout.

## §4.2 mechanical tokens (verbatim)

`onClick=` · `useQuery(`

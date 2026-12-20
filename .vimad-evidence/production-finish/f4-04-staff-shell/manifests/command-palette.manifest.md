# Manifest — CommandPalette (Cmd-K)

Batch: F4-04 · Amendment 2 §5.1 · Base: main@f7e33a4
replaces:

- apps/web/src/components/layout/CommandPalette.jsx

## A. Files read

| Path                                                          | Lines | Blob SHA                                 |
| ------------------------------------------------------------- | ----- | ---------------------------------------- |
| apps/web/src/components/layout/CommandPalette.jsx             | 671   | 79154ea953170cee8c3285a923f9b45ff10f077f |
| apps/web/src/lib/navGroups.js (pages pool)                    | 189   | 95f8a767ab927fe40479ff8c2039764a37430aed |
| apps/web/src/lib/dashLinks.js (guestUrl/reservationUrl/LINKS) | 119   | 8b093200f591383b55f7cc889d7f826ab1efe25d |

## B. Capability table

| ID    | Capability                                                                                      | Source                     | Trigger                                 | Permission                                           | API                                                                         | Keyboard   | States                          | New location                                                          | Test                   | Disposition                |
| ----- | ----------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------- | ---------- | ------------------------------- | --------------------------------------------------------------------- | ---------------------- | -------------------------- |
| C-001 | ⌘K global open/close (preventDefault; clears query/hits on open)                                | CommandPalette.jsx:137-152 | keydown                                 | authenticated                                        | —                                                                           | Cmd/Ctrl+K | —                               | kept                                                                  | f4-04/palette-open     | Preserved                  |
| C-002 | Mode prefixes > @ # ? + placeholder swap; Backspace-on-empty walks back                         | :60-65,304-308,394         | typing                                  | —                                                    | —                                                                           | Backspace  | mode chip shown                 | kept                                                                  | f4-04/palette-modes    | Preserved                  |
| C-003 | Debounced 250ms multi-entity search (guests/reservations/rooms/tasks/payments; envelope walker) | :154-213                   | typing ≥2 chars (non-action/help modes) | —                                                    | GET /guests /reservations /rooms /tasks /payments (pageSize 5; payments 50) | —          | searching / empty / error→empty | kept                                                                  | f4-04/palette-search   | Preserved                  |
| C-004 | Frecency ranking count×2^(-age/168h), localStorage 'palette.frecency.v1' per user               | :70-90,215                 | execute                                 | —                                                    | —                                                                           | —          | corrupt → {}                    | kept                                                                  | f4-04/palette-frecency | Preserved                  |
| C-005 | §4.4 single display ordering (GROUP_ORDER + score); same array for keyboard+mouse               | :92-103,215-282            | render                                  | —                                                    | —                                                                           | —          | recents top-8 on empty          | kept                                                                  | f4-04/palette-order    | Preserved                  |
| C-006 | Full keyboard: ArrowUp/Down/Enter/Tab(copy)/Esc/1-9 row actions                                 | :291-317                   | keydown                                 | —                                                    | —                                                                           | all above  | highlight clamps                | kept                                                                  | f4-04/palette-keys     | Preserved                  |
| C-007 | Guest action panel: Open card (GuestCardDrawer), New reservation, Message, Copy contact         | :243-264,383-403           | click or 1-4                            | guest:create-ish per action                          | —                                                                           | 1-4        | panel only on active row        | kept                                                                  | f4-04/palette-actions  | Preserved                  |
| C-008 | GuestCardDrawer mounted even when palette closed (card outlives palette)                        | :323-330,406-410           | open-card action                        | —                                                    | —                                                                           | —          | closed → null card              | kept                                                                  | f4-04/palette-drawer   | Preserved                  |
| C-009 | 13 permission-filtered ACTIONS + HELP_ITEMS                                                     | :24-76                     | render                                  | per-action perm (reservation:create…settings:update) | —                                                                           | —          | hidden when !can                | reads lib/actionRegistry.ts (shared with Create — §5.1 no-divergence) | f4-04/palette-registry | Elevated (registry source) |

## C. Routes

navigate( targets: item.to (dynamic), '/app/reservations/new', '/app/comms'; guestUrl(id), reservationUrl(id), `/app/rooms?room=`. All preserved.

## D. Permission matrix

ACTIONS rows hidden by can(perm) — same registry drives Create menu parity (§5.1 acceptance: five-role parity).

## E. Dispositions

All Preserved/Elevated. No capability Removed.

## §4.2 mechanical tokens (verbatim)

`onClick=` · `onKeyDown=` · `addEventListener('keydown` · `navigate(`

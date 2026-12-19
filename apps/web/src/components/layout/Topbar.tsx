/* apps/web/src/components/layout/Topbar.tsx — A2 §5.1 F4-04 composition.
 * Left → right: PropertySwitcher · BusinessDatePill · title · Search ·
 * AlertCluster · Create · Theme · User. The 1s browser clock was removed from
 * the bar and demoted into the user menu (owner sign-off in the F4-04 manifests). */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronDown, LogOut, Search, Settings } from 'lucide-react';
import GlobalCreateMenu from './GlobalCreateMenu';
import { useAuth } from '../../hooks/useAuth';
import { PropertySwitcher } from './PropertySwitcher';
import { BusinessDatePill } from './BusinessDatePill';
import { AlertCluster } from './AlertCluster';
import { ThemeToggle } from '../theme/themeToggle';
import { NAV_GROUPS, ROUTE_TITLES } from '../../lib/navGroups';

export function Topbar() {
  const { user, logout } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [now, setNow] = useState(() => new Date());

  // Clock lives on for the user-menu readout only (demoted per A2 §5.1).
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const initials =
    `${user?.firstName?.[0] ?? ''}${user?.lastName?.[0] ?? ''}`.toUpperCase() ||
    (user?.email?.[0] ?? 'V').toUpperCase();

  return (
    <header className="z-20 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-4 lg:px-6">
      {/* 1+2. Dominant operating context — property, then business date (A2 §5.1) */}
      <div className="flex items-center gap-3">
        <PropertySwitcher />
        <BusinessDatePill />
      </div>

      {/* 3. Contextual page title */}
      <div className="flex min-w-0 flex-1 items-center gap-4 pl-10 lg:pl-0">
        <HeaderTitle />
      </div>

      <div className="flex items-center gap-3 lg:gap-4">
        {/* 4. Global search (⌘K primary; pill for discoverability) */}
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('vimad:open-palette'))}
          className="hidden items-center gap-2 rounded-md border border-border bg-surface-elevated px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary md:flex"
          aria-label="Search (Cmd+K)"
        >
          <Search className="h-3.5 w-3.5" />
          Search…
          <kbd className="rounded border border-border px-1 text-[10px]">⌘K</kbd>
        </button>

        {/* 5. The one alert surface */}
        <AlertCluster />

        {/* 6. Create — registry-driven (F4-04) */}
        <GlobalCreateMenu />

        {/* 7. Theme */}
        <ThemeToggle />

        <div className="h-8 w-px bg-border" />

        {/* 8. User menu — identity, demoted clock, settings, logout */}
        {user && (
          <div className="relative" ref={menuRef}>
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMenuOpen(!menuOpen)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 transition-colors hover:bg-surface-elevated"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-foreground">
                {initials}
              </span>
              <span className="hidden text-left sm:block">
                <span className="block text-sm font-medium leading-tight text-text-primary">
                  {user.firstName ?? ''} {user.lastName ?? ''}
                </span>
                <span className="block text-xs capitalize leading-tight text-text-muted">
                  {user.role.replace(/_/g, ' ')}
                </span>
              </span>
              <ChevronDown
                className={`h-4 w-4 text-text-muted transition-transform ${menuOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-2 w-52 overflow-hidden rounded-lg border border-border bg-surface shadow-lg"
              >
                <div className="border-b border-border px-4 py-3">
                  <p className="truncate text-sm font-medium text-text-primary">
                    {user.firstName ?? ''} {user.lastName ?? ''}
                  </p>
                  <p className="truncate text-xs text-text-muted">{user.email ?? ''}</p>
                  <p className="mt-1 text-xs tabular-nums text-text-muted">
                    {now.toLocaleTimeString('en-ZA', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}{' '}
                    ·{' '}
                    {now.toLocaleDateString('en-ZA', {
                      weekday: 'short',
                      day: 'numeric',
                      month: 'short',
                    })}
                  </p>
                </div>
                <div className="p-1.5">
                  <Link
                    to="/app/settings"
                    onClick={() => setMenuOpen(false)}
                    className="flex items-center gap-2.5 rounded-md px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary"
                  >
                    <Settings className="h-4 w-4" />
                    Settings
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      logout();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

function HeaderTitle() {
  const { pathname } = useLocation();
  // §4.3: exact contextual titles first (detail/hidden routes), then the
  // longest nav prefix. Unknown routes get the neutral app title — never a
  // false module name.
  let best: { to: string; label: string; group?: string } | null = null;
  for (const [prefix, title] of ROUTE_TITLES) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) {
      if (!best || prefix.length > best.to.length) best = { to: prefix, label: title };
    }
  }
  if (!best) {
    for (const g of NAV_GROUPS) {
      for (const item of g.items) {
        if (pathname === item.to || pathname.startsWith(item.to + '/')) {
          if (!best || item.to.length > best.to.length) best = { ...item, group: g.label };
        }
      }
    }
  }
  return (
    <div>
      {best?.group && (
        <p className="text-[10px] font-medium uppercase tracking-wide text-text-muted">
          {best.group}
        </p>
      )}
      <h2 className="text-lg font-semibold text-text-primary">{best?.label ?? 'Vimad'}</h2>
    </div>
  );
}

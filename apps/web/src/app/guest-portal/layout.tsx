import { useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  BedDouble,
  Bell,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Crown,
  FileText,
  HelpCircle,
  Home,
  KeyRound,
  LogOut,
  Menu,
  MessageSquare,
  Settings,
  User,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { useStayDetails, useGuestSignOut } from '../../hooks/useGuestPortalData';
import { getGuestToken } from '../../hooks/guestPortalApi';
import GuestMoreSheet from './GuestMoreSheet';
import {
  GUEST_PRIMARY_DESTINATIONS,
  getGuestMoreItems,
  getGuestSessionBanner,
} from './guestShellNav';

const PRIMARY_ICONS: Record<string, LucideIcon> = {
  home: Home,
  stay: BedDouble,
  billing: CreditCard,
  messages: MessageSquare,
};

const MORE_ICONS: Record<string, LucideIcon> = {
  bookings: CalendarDays,
  loyalty: Crown,
  profile: User,
  documents: FileText,
  help: HelpCircle,
  settings: Settings,
  'digital-key': KeyRound,
};

const linkBase =
  'flex min-h-[44px] items-center rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

export default function GuestPortalLayout() {
  const navigate = useNavigate();
  const signOut = useGuestSignOut();
  const stayQuery = useStayDetails();
  const stay = stayQuery.data;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);

  const token = getGuestToken();
  const digitalKeyAvailable = stay?.digitalKeyReady === true;
  const banner = getGuestSessionBanner(Boolean(token), stayQuery.error ?? undefined);
  const moreItems = getGuestMoreItems(digitalKeyAvailable);

  const handleSignOut = () => {
    signOut();
    setMoreOpen(false);
    navigate('/guest-portal/auth/login', { replace: true });
  };

  const closeMore = () => setMoreOpen(false);

  return (
    <div className="min-h-screen bg-background">
      <aside
        aria-label="Guest navigation"
        className={cn(
          'fixed left-0 top-0 z-40 hidden h-screen flex-col border-r border-border bg-surface lg:flex',
          sidebarOpen ? 'w-64' : 'w-20'
        )}
      >
        <div className="flex h-16 items-center border-b border-border px-4">
          <Link
            to="/guest-portal"
            aria-label="Vimad Guest Home"
            className="flex min-h-[44px] items-center gap-2 text-sm font-semibold text-text-primary"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
              V
            </span>
            {sidebarOpen && <span>Vimad Guest</span>}
          </Link>
        </div>

        <nav
          aria-label="Guest destinations"
          data-testid="guest-desktop-nav"
          className="flex-1 space-y-1 overflow-y-auto p-2"
        >
          {GUEST_PRIMARY_DESTINATIONS.map((item) => {
            const Icon = PRIMARY_ICONS[item.id] ?? Home;
            return (
              <NavLink
                key={item.id}
                to={item.href}
                end={item.id === 'home'}
                title={!sidebarOpen ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    linkBase,
                    sidebarOpen ? 'gap-3 px-3' : 'justify-center px-2',
                    isActive
                      ? 'bg-secondary/10 text-secondary'
                      : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'
                  )
                }
              >
                <Icon className="h-5 w-5 shrink-0" />
                {sidebarOpen && <span data-nav-label>{item.label}</span>}
              </NavLink>
            );
          })}

          <div className="my-2 border-t border-border" />
          {moreItems.map((item) => {
            const Icon = MORE_ICONS[item.id] ?? User;
            return (
              <NavLink
                key={item.id}
                to={item.href}
                title={!sidebarOpen ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    linkBase,
                    sidebarOpen ? 'gap-3 px-3' : 'justify-center px-2',
                    isActive
                      ? 'bg-secondary/10 text-secondary'
                      : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'
                  )
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                {sidebarOpen && <span>{item.label}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="space-y-1 border-t border-border p-2">
          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Sign out"
            title={!sidebarOpen ? 'Sign out' : undefined}
            className={cn(
              linkBase,
              'w-full text-danger hover:bg-danger/10',
              sidebarOpen ? 'gap-3 px-3' : 'justify-center px-2'
            )}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {sidebarOpen && <span>Sign out</span>}
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label={sidebarOpen ? 'Collapse navigation' : 'Expand navigation'}
            className={cn(
              linkBase,
              'w-full text-text-muted hover:bg-surface-elevated hover:text-text-primary',
              sidebarOpen ? 'gap-3 px-3' : 'justify-center px-2'
            )}
          >
            {sidebarOpen ? (
              <ChevronLeft className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
            {sidebarOpen && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      <nav
        aria-label="Guest destinations"
        data-testid="guest-mobile-nav"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t border-border bg-surface lg:hidden"
      >
        {GUEST_PRIMARY_DESTINATIONS.map((item) => {
          const Icon = PRIMARY_ICONS[item.id] ?? Home;
          return (
            <NavLink
              key={item.id}
              to={item.href}
              end={item.id === 'home'}
              className={({ isActive }) =>
                cn(
                  'flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-[11px] leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isActive ? 'text-secondary' : 'text-text-muted'
                )
              }
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span data-nav-label className="whitespace-nowrap">
                {item.label}
              </span>
            </NavLink>
          );
        })}
        <button
          ref={moreTriggerRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className={cn(
            'flex min-h-[56px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-[11px] leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            moreOpen ? 'text-secondary' : 'text-text-muted'
          )}
        >
          <Menu className="h-5 w-5 shrink-0" />
          <span data-nav-label className="whitespace-nowrap">
            More
          </span>
        </button>
      </nav>

      <GuestMoreSheet
        open={moreOpen}
        onClose={closeMore}
        onSignOut={handleSignOut}
        digitalKeyAvailable={digitalKeyAvailable}
        triggerRef={moreTriggerRef}
      />

      <div className={cn('flex min-h-screen flex-col', sidebarOpen ? 'lg:pl-64' : 'lg:pl-20')}>
        <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur-md">
          <div className="flex h-16 items-center justify-between gap-2 px-4 lg:px-6">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-text-primary">
                {stay?.propertyName || 'Vimad Guest'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/guest-portal/messages/notifications"
                aria-label="Notifications"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-text-muted hover:bg-surface-elevated hover:text-text-primary"
              >
                <Bell className="h-5 w-5" />
              </Link>
              <Link
                to="/guest-portal/profile"
                aria-label="Open profile"
                className="flex min-h-[44px] items-center gap-2 rounded-lg px-2 text-sm font-medium text-text-primary hover:bg-surface-elevated"
              >
                <User className="h-5 w-5" />
                <span className="hidden sm:inline">Profile</span>
              </Link>
            </div>
          </div>
        </header>

        <main className="flex-1 pb-24 lg:pb-0">
          {banner && (
            <div
              className="mx-auto mt-4 max-w-6xl px-4"
              role="status"
              data-session-state={banner.kind}
            >
              <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
                <p className="text-sm font-semibold text-text-primary">{banner.title}</p>
                <p className="mt-1 text-xs text-text-secondary">{banner.description}</p>
                <div className="mt-3">
                  {banner.href ? (
                    <Link
                      to={banner.href}
                      className="inline-flex min-h-[44px] items-center rounded-lg bg-secondary px-3 text-xs font-medium text-secondary-foreground"
                    >
                      {banner.actionLabel}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void stayQuery.refetch()}
                      className="inline-flex min-h-[44px] items-center rounded-lg bg-secondary px-3 text-xs font-medium text-secondary-foreground"
                    >
                      {banner.actionLabel}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
          {!banner && (
            <div className="mx-auto max-w-6xl p-4 lg:p-6">
              <Outlet />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

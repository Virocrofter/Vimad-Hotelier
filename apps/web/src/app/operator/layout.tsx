import { useRef, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Close, Content, Description, Overlay, Portal, Root, Title } from '@radix-ui/react-dialog';
import {
  Briefcase,
  CalendarClock,
  ChevronDown,
  ClipboardList,
  FilePlus2,
  FolderOpen,
  LifeBuoy,
  LogOut,
  Menu,
  ReceiptText,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useOperatorAuthStore } from '../../stores/operatorAuthStore';
import { getOperatorOverview } from '../../api/operator';
import { getVisibleOperatorNav, isOperatorAdmin } from './operatorNav';

const ICONS: Record<string, LucideIcon> = {
  availability: CalendarClock,
  quote: FilePlus2,
  options: ClipboardList,
  bookings: Briefcase,
  'rooming-lists': ClipboardList,
  statements: ReceiptText,
  documents: FolderOpen,
  users: Users,
};

function OperatorNavLinks({ admin, onNavigate }: { admin: boolean; onNavigate?: () => void }) {
  return (
    <>
      {getVisibleOperatorNav(admin).map((item) => {
        const Icon = ICONS[item.id] ?? Briefcase;
        return (
          <NavLink
            key={item.id}
            to={item.href}
            end={item.id === 'availability'}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                isActive
                  ? 'bg-secondary/10 text-secondary'
                  : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'
              }`
            }
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </>
  );
}

export default function OperatorLayout() {
  const navigate = useNavigate();
  const user = useOperatorAuthStore((state) => state.user);
  const token = useOperatorAuthStore((state) => state.token);
  const clearSession = useOperatorAuthStore((state) => state.clearSession);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const admin = isOperatorAdmin(user?.role);

  const overview = useQuery({
    queryKey: ['operator', 'overview', user?.id],
    queryFn: getOperatorOverview,
    enabled: Boolean(token && user),
    staleTime: 60_000,
    retry: false,
  });

  const fallbackName =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ') || user?.email || 'Operator';
  const operatorName = overview.data?.account?.name || fallbackName;
  const currency = overview.data?.account?.currency || 'ZAR';

  const handleSignOut = () => {
    clearSession();
    setDrawerOpen(false);
    setUserMenuOpen(false);
    navigate('/operator/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-background">
      <aside className="fixed left-0 top-0 hidden h-screen w-64 flex-col border-r border-border bg-surface lg:flex">
        <div className="flex h-16 items-center border-b border-border px-5">
          <Link to="/operator" className="text-base font-semibold text-text-primary">
            Vimad Operator
          </Link>
        </div>
        <nav
          aria-label="Operator destinations"
          data-testid="operator-desktop-nav"
          className="flex-1 space-y-1 p-3"
        >
          <OperatorNavLinks admin={admin} />
        </nav>
        <div className="border-t border-border p-4 text-xs text-text-muted">
          Contract currency: {currency}
        </div>
      </aside>

      <Root
        open={drawerOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDrawerOpen(false);
        }}
      >
        <Portal>
          <Overlay className="fixed inset-0 z-[var(--hq-z-dialog)] bg-black/50" />
          <Content
            aria-describedby="operator-drawer-description"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              drawerTriggerRef.current?.focus({ preventScroll: true });
            }}
            className="fixed bottom-0 left-0 top-0 z-[var(--hq-z-dialog)] w-80 max-w-[88vw] overflow-y-auto border-r border-border bg-surface p-4 shadow-2xl focus:outline-none"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <Title className="text-lg font-semibold text-text-primary">
                  Operator navigation
                </Title>
                <Description id="operator-drawer-description" className="text-xs text-text-muted">
                  {operatorName}
                </Description>
              </div>
              <Close
                aria-label="Close operator navigation"
                className="flex h-11 w-11 items-center justify-center rounded-lg text-text-muted"
              >
                <X className="h-5 w-5" />
              </Close>
            </div>
            <nav aria-label="Operator mobile destinations" className="space-y-1">
              <OperatorNavLinks admin={admin} onNavigate={() => setDrawerOpen(false)} />
            </nav>
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-4 flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-danger"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </Content>
        </Portal>
      </Root>

      <div className="lg:pl-64">
        <header className="sticky top-0 z-30 flex min-h-16 items-center justify-between gap-3 border-b border-border bg-surface px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <button
              ref={drawerTriggerRef}
              type="button"
              aria-label="Open operator navigation"
              aria-haspopup="dialog"
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
              className="flex h-11 w-11 items-center justify-center rounded-lg text-text-secondary lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-text-primary">{operatorName}</p>
              <p className="text-xs text-text-muted">Contract currency: {currency}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1.5 text-xs text-text-muted sm:flex">
              <LifeBuoy className="h-4 w-4" /> Support: Vimad operator desk
            </span>
            <div className="relative">
              <button
                type="button"
                aria-label="Open user menu"
                aria-expanded={userMenuOpen}
                onClick={() => setUserMenuOpen((open) => !open)}
                className="flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-sm font-medium text-text-primary"
              >
                <span className="hidden sm:inline">{user?.email}</span>
                <ChevronDown className="h-4 w-4" />
              </button>
              {userMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1 w-44 rounded-lg border border-border bg-surface p-1 shadow-lg"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleSignOut}
                    className="flex min-h-[44px] w-full items-center gap-2 rounded px-2 text-left text-sm text-danger"
                  >
                    <LogOut className="h-4 w-4" /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>
        <main className="p-4 lg:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

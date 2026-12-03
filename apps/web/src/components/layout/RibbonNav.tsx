/* apps/web/src/components/layout/RibbonNav.tsx
 * §4.2: below the desktop breakpoint the flattened ribbon is replaced by a
 * menu/drawer carrying the same seven-area hierarchy plus a small set of
 * role-relevant quick destinations. Escape closes and returns focus to the
 * trigger; navigation closes the drawer.
 */
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Menu, X } from 'lucide-react';
import { getScope } from '../../api/chains';
import { NAV_GROUPS } from '../../lib/navGroups';
import { useAuth } from '../../hooks/useAuth';
import { cn } from '../../lib/utils';

const QUICK_TO = [
  '/app/dashboard',
  '/app/reservations/front-desk',
  '/app/room-plan',
  '/app/guests',
];

export default function RibbonNav() {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const { pathname } = useLocation();
  const auth = useAuth();
  const role = auth?.user?.role;
  const scopeQ = useQuery({ queryKey: ['nav-scope'], queryFn: getScope, staleTime: 60000 });
  const hasChain = (scopeQ.data?.properties?.length ?? 0) > 1;

  const groups = NAV_GROUPS.filter(
    (g) => (g.context !== 'chain' || hasChain) && (!g.roles || !role || g.roles.includes(role))
  );
  const quick = groups.flatMap((g) => g.items).filter((i) => QUICK_TO.includes(i.to));

  // Navigation closes the drawer.
  useEffect(() => setOpen(false), [pathname]);

  // Escape closes and returns focus to the trigger.
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const isActive = (to: string) => pathname === to || pathname.startsWith(to + '/');

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-medium"
        style={{ borderColor: 'var(--hq-hairline)', color: 'var(--text-primary)' }}
      >
        <Menu className="h-4 w-4" />
        Menu
      </button>

      {open && (
        <div className="fixed inset-0 z-50">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => {
              setOpen(false);
              triggerRef.current?.focus();
            }}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="absolute left-0 top-0 flex h-full w-72 flex-col border-r bg-[var(--hq-surface-1)] shadow-2xl"
            style={{ borderColor: 'var(--hq-hairline)' }}
          >
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{ borderColor: 'var(--hq-hairline)' }}
            >
              <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                Navigate
              </span>
              <button
                ref={closeRef}
                type="button"
                aria-label="Close menu"
                onClick={() => {
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className="rounded-lg p-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3">
              {quick.length > 0 && (
                <div className="mb-3 grid grid-cols-2 gap-2">
                  {quick.map((item) => (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={cn(
                        'rounded-lg border px-3 py-2 text-[13px] font-medium',
                        isActive(item.to)
                          ? 'bg-[var(--hq-accent-soft)] text-[var(--primary)]'
                          : 'text-[var(--text-secondary)]'
                      )}
                      style={!isActive(item.to) ? { borderColor: 'var(--hq-hairline)' } : undefined}
                    >
                      {item.label}
                    </Link>
                  ))}
                </div>
              )}

              {groups.map((g) => {
                const Icon = g.icon;
                return (
                  <details key={g.key} className="group border-b py-1" open={false}>
                    <summary
                      className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 text-[13px] font-medium"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {Icon && (
                        <Icon className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
                      )}
                      {g.label}
                      <span
                        className="ml-auto text-[11px]"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {g.items.length}
                      </span>
                    </summary>
                    <div className="pb-1 pl-8 pr-1">
                      {g.items.map((item) => (
                        <div key={item.to}>
                          <Link
                            to={item.to}
                            className={cn(
                              'block rounded-lg px-2 py-1.5 text-[13px]',
                              isActive(item.to)
                                ? 'bg-[var(--hq-accent-soft)] font-medium text-[var(--primary)]'
                                : 'text-[var(--text-secondary)]'
                            )}
                          >
                            {item.label}
                          </Link>
                          {(item.children ?? []).map((child) => (
                            <Link
                              key={child.to}
                              to={child.to}
                              className={cn(
                                'block rounded-lg py-1 pl-6 pr-2 text-[12px]',
                                isActive(child.to)
                                  ? 'bg-[var(--hq-accent-soft)] font-medium text-[var(--primary)]'
                                  : 'text-[var(--text-secondary)]'
                              )}
                            >
                              {child.label}
                            </Link>
                          ))}
                        </div>
                      ))}
                    </div>
                  </details>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

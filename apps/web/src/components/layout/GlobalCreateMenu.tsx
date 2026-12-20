/* SH-01 global create menu — A2 §5.1 F4-04.
 * Registry-driven (order/permissions shared with the palette), full menu
 * keyboard semantics (Arrow/Home/End/Enter/Escape + focus return), and a
 * dialog slot per entry: entries WITH a `dialog` open the dialog, entries
 * WITHOUT one navigate to their deep-linkable page (pre-dialog behaviour). */
import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { usePermissionChecker } from '../../hooks/usePermissions';
import {
  actionRegistry,
  createActions,
  permOf,
  type ActionRegistryEntry,
} from '../../lib/actionRegistry';

export default function GlobalCreateMenu() {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeDialog, setActiveDialog] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const navigate = useNavigate();
  const can = usePermissionChecker();

  const items = createActions.filter((entry) => can(permOf(entry)));

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && e.target instanceof Node && !ref.current.contains(e.target))
        setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  useEffect(() => {
    if (open) setActiveIndex(0);
  }, [open]);

  if (items.length === 0) return null;

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const activate = (entry: ActionRegistryEntry) => {
    setOpen(false);
    if (entry.dialog) {
      setActiveDialog(entry.id);
    } else {
      navigate(entry.route);
    }
  };

  const onMenuKeyDown = (e: ReactKeyboardEvent) => {
    if (items.length === 0) return;
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        setActiveIndex((i) => {
          const next = (i + 1) % items.length;
          itemRefs.current[next]?.focus();
          return next;
        });
        break;
      case 'ArrowUp':
        e.preventDefault();
        setActiveIndex((i) => {
          const next = (i - 1 + items.length) % items.length;
          itemRefs.current[next]?.focus();
          return next;
        });
        break;
      case 'Home':
        e.preventDefault();
        setActiveIndex(0);
        itemRefs.current[0]?.focus();
        break;
      case 'End':
        e.preventDefault();
        setActiveIndex(items.length - 1);
        itemRefs.current[items.length - 1]?.focus();
        break;
      case 'Escape':
        e.preventDefault();
        close();
        break;
      default:
        break;
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Create"
        title="Create"
        className="rounded-full p-2 text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary"
      >
        <Plus className="h-4 w-4" />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Create"
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-lg border border-border bg-surface shadow-lg"
        >
          <div className="p-1.5">
            {items.map((entry, index) => (
              <button
                key={entry.id}
                ref={(el) => {
                  itemRefs.current[index] = el;
                }}
                type="button"
                role="menuitem"
                onFocus={() => setActiveIndex(index)}
                onClick={() => activate(entry)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    activate(entry);
                  }
                }}
                className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors ${
                  index === activeIndex
                    ? 'bg-surface-elevated text-text-primary'
                    : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'
                }`}
              >
                <entry.icon className="h-4 w-4" />
                {entry.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Lazy registry dialogs need a local boundary: the shell itself is eager. */}
      <Suspense fallback={null}>
        {actionRegistry.map(
          (entry) =>
            activeDialog === entry.id &&
            entry.dialog && (
              <entry.dialog
                key={entry.id}
                open
                onClose={() => setActiveDialog(null)}
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  buttonRef.current?.focus({ preventScroll: true });
                }}
              />
            )
        )}
      </Suspense>
    </div>
  );
}

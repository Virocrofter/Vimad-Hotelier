import type { RefObject } from 'react';
import { Link } from 'react-router-dom';
import { Close, Content, Description, Overlay, Portal, Root, Title } from '@radix-ui/react-dialog';
import {
  CalendarDays,
  Crown,
  FileText,
  HelpCircle,
  KeyRound,
  LogOut,
  Settings,
  User,
  X,
  type LucideIcon,
} from 'lucide-react';
import { getGuestMoreItems } from './guestShellNav';

const ICONS: Record<string, LucideIcon> = {
  bookings: CalendarDays,
  loyalty: Crown,
  profile: User,
  documents: FileText,
  help: HelpCircle,
  settings: Settings,
  'digital-key': KeyRound,
};

interface GuestMoreSheetProps {
  open: boolean;
  onClose: () => void;
  onSignOut: () => void;
  digitalKeyAvailable: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
}

export default function GuestMoreSheet({
  open,
  onClose,
  onSignOut,
  digitalKeyAvailable,
  triggerRef,
}: GuestMoreSheetProps) {
  return (
    <Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Portal>
        <Overlay className="fixed inset-0 z-[var(--hq-z-guest-sheet)] bg-black/50" />
        <Content
          aria-describedby="guest-more-description"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            triggerRef.current?.focus({ preventScroll: true });
          }}
          className="fixed bottom-0 left-0 right-0 z-[var(--hq-z-guest-sheet)] mb-[env(safe-area-inset-bottom)] max-h-[85dvh] overflow-y-auto rounded-t-2xl border border-border bg-surface p-4 shadow-2xl focus:outline-none md:bottom-auto md:left-1/2 md:right-auto md:top-1/2 md:mb-0 md:w-full md:max-w-md md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-2xl"
        >
          <div className="mb-3 pr-8">
            <Title className="text-lg font-semibold text-text-primary">More</Title>
            <Description id="guest-more-description" className="mt-1 text-xs text-text-muted">
              Bookings, loyalty, profile, documents, help and settings.
            </Description>
          </div>
          <Close
            aria-label="Close"
            className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-lg text-text-muted hover:bg-surface-elevated hover:text-text-primary"
          >
            <X className="h-5 w-5" />
          </Close>
          <div className="space-y-1">
            {getGuestMoreItems(digitalKeyAvailable).map((item) => {
              const Icon = ICONS[item.id] ?? User;
              return (
                <Link
                  key={item.id}
                  to={item.href}
                  onClick={onClose}
                  className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-text-secondary hover:bg-surface-elevated hover:text-text-primary"
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
          <div className="mt-3 border-t border-border pt-3">
            <button
              type="button"
              onClick={onSignOut}
              className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-danger hover:bg-danger/10"
            >
              <LogOut className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </Content>
      </Portal>
    </Root>
  );
}

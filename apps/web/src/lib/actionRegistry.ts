/**
 * A2 §5.1 — one action registry, read by GlobalCreateMenu AND CommandPalette,
 * so order and permissions can never diverge.
 *
 * Each entry is a typed contract: { id, label, icon, group, resource, action,
 * roles?, route, dialog?, keywords[], shortcut? }.
 * - `route` is the deep-linkable fallback page (preserved from the link-only era).
 * - `dialog` is a lazy component; when present the surface opens the dialog
 *   instead of navigating. Entries ship without `dialog` until the F4-04 dialog
 *   batch lands — behaviour until then is identical to today (navigate).
 */
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  CalendarCheck,
  Users,
  ClipboardList,
  DollarSign,
  BedDouble,
  MessageSquare,
} from 'lucide-react';
import { LINKS } from './dashLinks';

export interface ActionDialogProps {
  open: boolean;
  onClose: () => void;
  /** Radix close lifecycle hook; surfaces use it to restore their real trigger. */
  onCloseAutoFocus?: (event: Event) => void;
  /** Current property context for prefill (query invalidation keys include it). */
  propertyId?: string;
  /** Record context when the dialog was opened from a record surface. */
  reservationId?: string;
  guestId?: string;
}

export interface ActionRegistryEntry {
  id: string;
  label: string;
  icon: LucideIcon;
  group: 'create' | 'palette';
  resource: string;
  action: string;
  roles?: string[];
  /** Deep-linkable fallback page (used when no dialog is registered). */
  route: string;
  /** Lazy dialog component; when set, surfaces open the dialog. */
  dialog?: LazyExoticComponent<ComponentType<ActionDialogProps>>;
  keywords: string[];
  shortcut?: string;
}

export const actionRegistry: ActionRegistryEntry[] = [
  {
    id: 'new-reservation',
    label: 'New reservation',
    icon: CalendarCheck,
    group: 'create',
    resource: 'reservation',
    action: 'create',
    route: LINKS.newReservation,
    dialog: lazy(() => import('../components/create/NewReservationDialog')),
    keywords: ['booking', 'reservation', 'stay', 'book', 'arrival'],
    shortcut: 'N',
  },
  {
    id: 'new-guest',
    label: 'Add guest',
    icon: Users,
    group: 'create',
    resource: 'guest',
    action: 'create',
    route: '/app/guests',
    dialog: lazy(() => import('../components/create/NewGuestDialog')),
    keywords: ['guest', 'profile', 'customer', 'traveller'],
  },
  {
    id: 'new-task',
    label: 'Create task',
    icon: ClipboardList,
    group: 'create',
    resource: 'task',
    action: 'create',
    route: LINKS.tasks,
    dialog: lazy(() => import('../components/create/NewTaskDialog')),
    keywords: ['task', 'todo', 'housekeeping', 'maintenance', 'job'],
  },
  {
    id: 'take-payment',
    label: 'Record payment',
    icon: DollarSign,
    group: 'create',
    resource: 'folio',
    action: 'payment',
    route: LINKS.billing,
    dialog: lazy(() => import('../components/create/TakePaymentDialog')),
    keywords: ['payment', 'pay', 'card', 'settle', 'deposit'],
  },
  {
    id: 'room-charge',
    label: 'Charge to room',
    icon: BedDouble,
    group: 'create',
    resource: 'folio',
    action: 'create',
    route: LINKS.chargeToRoom,
    dialog: lazy(() => import('../components/create/RoomChargeDialog')),
    keywords: ['charge', 'room', 'post', 'folio', 'pos'],
  },
  {
    id: 'guest-message',
    label: 'Message guest',
    icon: MessageSquare,
    group: 'create',
    resource: 'ticket',
    action: 'update',
    route: LINKS.comms,
    dialog: lazy(() => import('../components/create/GuestMessageDialog')),
    keywords: ['message', 'email', 'whatsapp', 'sms', 'notify'],
  },
];

/** The Create-menu surface reads this subset. */
export const createActions: ActionRegistryEntry[] = actionRegistry.filter(
  (e) => e.group === 'create'
);

/** Permission string as the API enforces it, e.g. "reservation:create". */
export function permOf(entry: ActionRegistryEntry): string {
  return `${entry.resource}:${entry.action}`;
}

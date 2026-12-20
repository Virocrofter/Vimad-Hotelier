export interface GuestNavItem {
  id: string;
  label: string;
  href: string;
}

export const GUEST_PRIMARY_DESTINATIONS: GuestNavItem[] = [
  { id: 'home', label: 'Home', href: '/guest-portal' },
  { id: 'stay', label: 'Stay', href: '/guest-portal/stay' },
  { id: 'billing', label: 'Billing', href: '/guest-portal/billing' },
  { id: 'messages', label: 'Messages', href: '/guest-portal/messages' },
];

const BASE_MORE_ITEMS: GuestNavItem[] = [
  { id: 'bookings', label: 'My Bookings', href: '/guest-portal/my-stays' },
  { id: 'loyalty', label: 'Loyalty', href: '/guest-portal/loyalty' },
  { id: 'profile', label: 'Profile', href: '/guest-portal/profile' },
  { id: 'documents', label: 'Documents', href: '/guest-portal/profile/documents' },
  { id: 'help', label: 'Help', href: '/guest-portal/support' },
  { id: 'settings', label: 'Settings', href: '/guest-portal/profile/preferences' },
];

export function getGuestMoreItems(digitalKeyAvailable: boolean): GuestNavItem[] {
  return digitalKeyAvailable
    ? [
        ...BASE_MORE_ITEMS,
        {
          id: 'digital-key',
          label: 'Digital Key',
          href: '/guest-portal/check-in/digital-key',
        },
      ]
    : [...BASE_MORE_ITEMS];
}

export interface GuestSessionBannerState {
  kind: 'signin' | 'expired' | 'wrong-stay' | 'error';
  title: string;
  description: string;
  actionLabel: string;
  href?: string;
}

function errorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const direct = (error as { status?: unknown }).status;
  if (typeof direct === 'number') return direct;
  const nested = (error as { response?: { status?: unknown } }).response?.status;
  return typeof nested === 'number' ? nested : undefined;
}

export function getGuestSessionBanner(
  hasToken: boolean,
  error?: unknown
): GuestSessionBannerState | null {
  if (!hasToken) {
    return {
      kind: 'signin',
      title: 'Sign in to your stay',
      description: 'Verify your booking to see your stay, billing and messages.',
      actionLabel: 'Sign in',
      href: '/guest-portal/auth/login',
    };
  }
  if (!error) return null;
  const status = errorStatus(error);
  if (status === 401 || status === 403) {
    return {
      kind: 'expired',
      title: 'Your stay session needs re-verification',
      description:
        'Your access session expired or does not allow this action. Verify again to continue.',
      actionLabel: 'Verify again',
      href: '/guest-portal/auth/login',
    };
  }
  if (status === 404) {
    return {
      kind: 'wrong-stay',
      title: 'This stay is unavailable',
      description: 'This link is not available for your current verified stay.',
      actionLabel: 'Go to Home',
      href: '/guest-portal',
    };
  }
  return {
    kind: 'error',
    title: 'We could not load your stay',
    description: 'Check your connection and retry. Your session has not been changed.',
    actionLabel: 'Retry',
  };
}

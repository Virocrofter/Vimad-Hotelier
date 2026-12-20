import { describe, expect, it } from 'vitest';
import {
  GUEST_PRIMARY_DESTINATIONS,
  getGuestMoreItems,
  getGuestSessionBanner,
} from './guestShellNav';

describe('F4-05 guest shell navigation contract', () => {
  it('defines the four link destinations in exact order', () => {
    expect(GUEST_PRIMARY_DESTINATIONS.map(({ label, href }) => ({ label, href }))).toEqual([
      { label: 'Home', href: '/guest-portal' },
      { label: 'Stay', href: '/guest-portal/stay' },
      { label: 'Billing', href: '/guest-portal/billing' },
      { label: 'Messages', href: '/guest-portal/messages' },
    ]);
  });

  it('gates Digital Key on server availability without dropping other More items', () => {
    const withoutKey = getGuestMoreItems(false);
    const withKey = getGuestMoreItems(true);
    expect(withoutKey.some((item) => item.id === 'digital-key')).toBe(false);
    expect(withKey.filter((item) => item.id === 'digital-key')).toEqual([
      { id: 'digital-key', label: 'Digital Key', href: '/guest-portal/check-in/digital-key' },
    ]);
    expect(withKey.length).toBe(withoutKey.length + 1);
  });

  it('maps sign-in, expired, wrong-stay and retryable error states distinctly', () => {
    expect(getGuestSessionBanner(false)?.kind).toBe('signin');
    expect(getGuestSessionBanner(true, { status: 401 })?.kind).toBe('expired');
    expect(getGuestSessionBanner(true, { status: 403 })?.kind).toBe('expired');
    expect(getGuestSessionBanner(true, { status: 404 })?.kind).toBe('wrong-stay');
    expect(getGuestSessionBanner(true, { status: 503 })?.kind).toBe('error');
    expect(getGuestSessionBanner(true, undefined)).toBeNull();
  });
});

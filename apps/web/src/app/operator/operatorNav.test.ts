import { describe, expect, it } from 'vitest';
import {
  OPERATOR_NAV_ITEMS,
  OPERATOR_PORTAL_FLAG,
  getVisibleOperatorNav,
  isOperatorAdmin,
  shouldRedirectAgentPath,
} from './operatorNav';

describe('F4-06 operator navigation and role rules', () => {
  it('uses exact operator destinations and feature flag', () => {
    expect(OPERATOR_PORTAL_FLAG).toBe('operator_portal');
    expect(OPERATOR_NAV_ITEMS.map(({ label, href }) => ({ label, href }))).toEqual([
      { label: 'Availability', href: '/operator' },
      { label: 'New quote', href: '/operator/quote' },
      { label: 'My options', href: '/operator/options' },
      { label: 'Bookings', href: '/operator/bookings' },
      { label: 'Rooming lists', href: '/operator/rooming-lists' },
      { label: 'Statements', href: '/operator/statements' },
      { label: 'Documents', href: '/operator/documents' },
      { label: 'Users', href: '/operator/users' },
    ]);
  });

  it('scopes Users and redirects only operator users', () => {
    expect(getVisibleOperatorNav(true).map((item) => item.id)).toContain('users');
    expect(getVisibleOperatorNav(false).map((item) => item.id)).not.toContain('users');
    expect(isOperatorAdmin('travel_agent')).toBe(true);
    expect(isOperatorAdmin('operator_admin')).toBe(true);
    expect(isOperatorAdmin('operator_booker')).toBe(false);
    expect(shouldRedirectAgentPath('travel_agent')).toBe(true);
    expect(shouldRedirectAgentPath('owner')).toBe(false);
    expect(shouldRedirectAgentPath('front_desk')).toBe(false);
  });
});

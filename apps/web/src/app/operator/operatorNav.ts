export interface OperatorNavItem {
  id: string;
  label: string;
  href: string;
}

export const OPERATOR_PORTAL_FLAG = 'operator_portal';

export const OPERATOR_NAV_ITEMS: OperatorNavItem[] = [
  { id: 'availability', label: 'Availability', href: '/operator' },
  { id: 'quote', label: 'New quote', href: '/operator/quote' },
  { id: 'options', label: 'My options', href: '/operator/options' },
  { id: 'bookings', label: 'Bookings', href: '/operator/bookings' },
  { id: 'rooming-lists', label: 'Rooming lists', href: '/operator/rooming-lists' },
  { id: 'statements', label: 'Statements', href: '/operator/statements' },
  { id: 'documents', label: 'Documents', href: '/operator/documents' },
  { id: 'users', label: 'Users', href: '/operator/users' },
];

export function isOperatorAdmin(role?: string | null): boolean {
  return role === 'travel_agent' || role === 'operator_admin';
}

export function isOperatorUserRole(role?: string | null): boolean {
  return role === 'travel_agent' || role === 'operator_admin' || role === 'operator_booker';
}

export function getVisibleOperatorNav(admin: boolean): OperatorNavItem[] {
  return admin ? [...OPERATOR_NAV_ITEMS] : OPERATOR_NAV_ITEMS.filter((item) => item.id !== 'users');
}

export function shouldRedirectAgentPath(role?: string | null): boolean {
  return role === 'travel_agent';
}

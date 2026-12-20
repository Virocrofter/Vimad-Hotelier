export type DashboardRoleView = 'front_desk' | 'manager' | 'housekeeping' | 'finance';

export function getDashboardRoleView(role?: string | null): DashboardRoleView {
  const key = (role ?? '').toLowerCase();
  if (['front_desk', 'frontdesk', 'staff'].includes(key)) return 'front_desk';
  if (['housekeeper', 'housekeeping'].includes(key)) return 'housekeeping';
  if (key === 'finance') return 'finance';
  if (['owner', 'admin', 'manager', 'chain_admin'].includes(key)) return 'manager';
  return 'front_desk';
}

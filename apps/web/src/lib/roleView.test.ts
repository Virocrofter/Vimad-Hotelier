import { describe, expect, it } from 'vitest';
import { getDashboardRoleView } from './roleView';

describe('dashboard roleView mapping', () => {
  it('maps roles exactly once without CSS ordering', () => {
    for (const role of ['owner', 'admin', 'manager', 'chain_admin'])
      expect(getDashboardRoleView(role)).toBe('manager');
    for (const role of ['front_desk', 'frontdesk', 'staff'])
      expect(getDashboardRoleView(role)).toBe('front_desk');
    for (const role of ['housekeeper', 'housekeeping'])
      expect(getDashboardRoleView(role)).toBe('housekeeping');
    expect(getDashboardRoleView('finance')).toBe('finance');
    expect(getDashboardRoleView('unknown')).toBe('front_desk');
  });
});

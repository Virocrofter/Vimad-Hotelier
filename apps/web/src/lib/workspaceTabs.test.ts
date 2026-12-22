import { describe, expect, it } from 'vitest';
import { WORKSPACE_TABS, parseWorkspaceTab } from './workspaceTabs';

describe('workspace URL tab state', () => {
  it('has exact five ids and labels', () => {
    expect(WORKSPACE_TABS.map(({ id, label }) => ({ id, label }))).toEqual([
      { id: 'overview', label: 'Overview' },
      { id: 'stay', label: 'Stay' },
      { id: 'folio', label: 'Folio/Payments' },
      { id: 'tasks', label: 'Tasks/Communication' },
      { id: 'audit', label: 'Audit' },
    ]);
  });

  it('prefers valid ?tab and maps legacy hashes and invalid values', () => {
    expect(parseWorkspaceTab('?tab=folio', '#audit')).toBe('folio');
    expect(parseWorkspaceTab('', '#folio')).toBe('folio');
    expect(parseWorkspaceTab('', '#ws-history')).toBe('audit');
    expect(parseWorkspaceTab('', '#ws-guests')).toBe('overview');
    expect(parseWorkspaceTab('?tab=bogus', '')).toBe('overview');
  });
});

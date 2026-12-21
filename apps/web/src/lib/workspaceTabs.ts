export const WORKSPACE_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'stay', label: 'Stay' },
  { id: 'folio', label: 'Folio/Payments' },
  { id: 'tasks', label: 'Tasks/Communication' },
  { id: 'audit', label: 'Audit' },
] as const;

export type WorkspaceTabId = (typeof WORKSPACE_TABS)[number]['id'];

export function isWorkspaceTabId(value: string | null | undefined): value is WorkspaceTabId {
  return WORKSPACE_TABS.some((item) => item.id === value);
}

export function hashToWorkspaceTab(hash: string): WorkspaceTabId | null {
  const raw = hash.replace(/^#/, '').toLowerCase().trim();
  if (!raw) return null;
  const map: Record<string, WorkspaceTabId> = {
    overview: 'overview',
    guests: 'overview',
    'ws-guests': 'overview',
    group: 'overview',
    'ws-group': 'overview',
    stay: 'stay',
    'ws-stay': 'stay',
    dates: 'stay',
    rooms: 'stay',
    'ws-rooms': 'stay',
    'ws-dates': 'stay',
    folio: 'folio',
    billing: 'folio',
    payments: 'folio',
    'ws-folio': 'folio',
    tasks: 'tasks',
    messages: 'tasks',
    communication: 'tasks',
    'ws-messages': 'tasks',
    'ws-tasks': 'tasks',
    audit: 'audit',
    timeline: 'audit',
    history: 'audit',
    'ws-history': 'audit',
    'ws-audit': 'audit',
  };
  return map[raw] ?? null;
}

export function parseWorkspaceTab(search: string, hash: string): WorkspaceTabId {
  const param = new URLSearchParams(search).get('tab');
  if (isWorkspaceTabId(param)) return param;
  return hashToWorkspaceTab(hash) ?? 'overview';
}

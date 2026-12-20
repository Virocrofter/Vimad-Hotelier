import type { DashboardAlert } from '../hooks/useDashboard';

export interface ExceptionAlertSource {
  id: string;
  title: string;
  detail?: string | null;
  description?: string | null;
  severity?: string;
  actionUrl?: string | null;
}

export type UnifiedSeverity = 'critical' | 'warning' | 'info' | 'success';

export interface UnifiedAlertItem {
  key: string;
  title: string;
  detail: string;
  href?: string;
  severity: UnifiedSeverity;
}

export const DEVICE_ALERT_HIDE_EVENT = 'vimad:alert-hide-changed';

export function deviceAlertStorageKey(propertyId?: string | null): string {
  return `vimad:device-alert-hides:${propertyId || 'all'}`;
}

export function readDeviceHides(storageKey: string): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) || '[]');
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

export function writeDeviceHides(storageKey: string, ids: string[]): void {
  const unique = [...new Set(ids)].slice(0, 500);
  localStorage.setItem(storageKey, JSON.stringify(unique));
  window.dispatchEvent(new CustomEvent(DEVICE_ALERT_HIDE_EVENT));
}

function severityOfException(severity?: string): UnifiedSeverity {
  const value = (severity || '').toLowerCase();
  if (value === 'critical' || value === 'urgent') return 'critical';
  if (value === 'high' || value === 'warning' || value === 'medium') return 'warning';
  return 'info';
}

function safeInternalHref(
  value: string | null | undefined,
  fallback: string | undefined
): string | undefined {
  return value && value.startsWith('/') ? value : fallback;
}

export function buildUnifiedAlertItems(
  exceptions: ExceptionAlertSource[],
  alerts: DashboardAlert[]
): UnifiedAlertItem[] {
  const items: UnifiedAlertItem[] = [];
  const titles = new Set<string>();
  for (const item of exceptions) {
    const titleKey = item.title.trim().toLowerCase();
    if (!titleKey || titles.has(titleKey)) continue;
    titles.add(titleKey);
    items.push({
      key: `exception:${item.id}`,
      title: item.title,
      detail: item.detail || item.description || 'Open exception',
      href: safeInternalHref(item.actionUrl, '/app/exceptions'),
      severity: severityOfException(item.severity),
    });
  }
  for (const alert of alerts) {
    const titleKey = alert.title.trim().toLowerCase();
    if (!titleKey || titles.has(titleKey)) continue;
    titles.add(titleKey);
    items.push({
      key: `alert:${alert.id}`,
      title: alert.title,
      detail: alert.message,
      href: safeInternalHref(alert.actionUrl, undefined),
      severity: alert.severity,
    });
  }
  const order: Record<UnifiedSeverity, number> = { critical: 0, warning: 1, info: 2, success: 3 };
  return items.sort((a, b) => order[a.severity] - order[b.severity]);
}

export function getVisibleUnifiedItems<T extends { key: string }>(
  items: T[],
  hiddenIds: string[]
): T[] {
  return items.filter((item) => !hiddenIds.includes(item.key));
}

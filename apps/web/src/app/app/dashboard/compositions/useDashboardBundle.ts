import { useCallback, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../../api/client';
import { usePermission } from '../../../../hooks/usePermissions';
import {
  useActivityFeed,
  useDashboardAlerts,
  useDashboardStats,
  useFrontDeskSnapshot,
} from '../../../../hooks/useDashboard';
import { useOpsToday } from '../../../../hooks/useOpsToday';
import { useExceptionQueue } from '../../../../hooks/useExceptionQueue';
import { useTodayDashboard } from '../../../../hooks/useTodayDashboard';
import { useSocket } from '../../../../hooks/useSocket';
import { getAccessToken, useAuthStore } from '../../../../stores/authStores';
import { usePropertyStore } from '../../../../stores/propertyStore';
import { getDashboardRoleView, type DashboardRoleView } from '../../../../lib/roleView';
import type { DashboardBundle, DashboardPermissions } from './types';

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export function useDashboardBundle() {
  const user = useAuthStore((state) => state.user);
  const sessionPermissions = useAuthStore((state) => state.permissions);
  const setSessionPermissions = useAuthStore((state) => state.setPermissions);
  const currentPropertyId = usePropertyStore((state) => state.currentPropertyId);
  const clearStickyProperty = usePropertyStore((state) => state.clear);
  const propertyId = currentPropertyId ?? undefined;
  const roleView = getDashboardRoleView(user?.role);

  const canReadFolios = usePermission('folio', 'read');
  const canReadAr = usePermission('ar', 'read');
  const canReadReservations = usePermission('reservation', 'read');
  const canReadHousekeeping = usePermission('housekeeping', 'read');
  const canReadReports = usePermission('report', 'read');
  const canReadTasks = usePermission('task', 'read');
  const canReadCrm = usePermission('crm', 'read');

  const stats = useDashboardStats(propertyId);
  const frontDesk = useFrontDeskSnapshot(propertyId);
  const activity = useActivityFeed(propertyId, 15);
  const alerts = useDashboardAlerts(propertyId);
  const exceptionQueue = useExceptionQueue(propertyId);
  const ops = useOpsToday(propertyId);
  const today = useTodayDashboard(propertyId);

  const reconciliation = useQuery({
    queryKey: ['dashboard', 'reconciliation', propertyId],
    queryFn: async () => {
      const response = await apiClient.get('/payments/reconciliation', {
        params: propertyId ? { propertyId } : undefined,
      });
      const body = recordOf(response.data);
      const inner = recordOf(body.data ?? body);
      return { buckets: recordOf(inner.buckets) };
    },
    enabled: roleView === 'finance' && canReadFolios,
    retry: false,
  });

  const arSummary = useQuery({
    queryKey: ['dashboard', 'ar-summary', propertyId],
    queryFn: async () => {
      const response = await apiClient.get('/ar/summary', {
        params: propertyId ? { propertyId } : undefined,
      });
      const body = recordOf(response.data);
      const inner = recordOf(body.data ?? body);
      return {
        overdue: Number(inner.overdue ?? 0),
        overdueCount: Number(inner.overdueCount ?? 0),
      };
    },
    enabled: roleView === 'finance' && canReadAr,
    retry: false,
  });

  useEffect(() => {
    if (!user || user.role === 'owner' || sessionPermissions.length > 0) return;
    let cancelled = false;
    apiClient
      .get('/auth/permissions')
      .then((response) => {
        const body = recordOf(response.data);
        const permissions = Array.isArray(body.data)
          ? body.data.filter((item): item is string => typeof item === 'string')
          : [];
        if (!cancelled && permissions.length) setSessionPermissions(permissions);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user, sessionPermissions.length, setSessionPermissions]);

  useEffect(() => {
    if (!propertyId || !stats.isError) return;
    const status = recordOf(recordOf(stats.error).response).status;
    if (status === 404) clearStickyProperty();
  }, [propertyId, stats.isError, stats.error, clearStickyProperty]);

  const refetchStats = stats.refetch;
  const refetchFrontDesk = frontDesk.refetch;
  const refetchActivity = activity.refetch;
  const refetchAlerts = alerts.refetch;
  const refetchOps = ops.refetch;
  const refetchToday = today.refetch;
  const refetchReconciliation = reconciliation.refetch;
  const refetchArSummary = arSummary.refetch;

  const refetchAll = useCallback(async () => {
    await Promise.all([
      refetchStats(),
      refetchFrontDesk(),
      refetchActivity(),
      refetchAlerts(),
      refetchOps(),
      refetchToday(),
      ...(roleView === 'finance' && canReadFolios ? [refetchReconciliation()] : []),
      ...(roleView === 'finance' && canReadAr ? [refetchArSummary()] : []),
    ]);
  }, [
    refetchStats,
    refetchFrontDesk,
    refetchActivity,
    refetchAlerts,
    refetchOps,
    refetchToday,
    refetchReconciliation,
    refetchArSummary,
    roleView,
    canReadFolios,
    canReadAr,
  ]);

  const { isConnected, on } = useSocket(getAccessToken());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!isConnected) return undefined;
    const handler = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void refetchAll(), 1200);
    };
    on('ops:mutation', handler);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [isConnected, on, refetchAll]);

  const permissions: DashboardPermissions = {
    folios: canReadFolios,
    ar: canReadAr,
    reservations: canReadReservations,
    housekeeping: canReadHousekeeping,
    reports: canReadReports,
    tasks: canReadTasks,
    crm: canReadCrm,
  };

  const property = today.data?.property ?? stats.data?.property;
  const bundle: DashboardBundle = {
    propertyId,
    propertyName: property?.name ?? 'Property',
    currency: property?.currency ?? 'ZAR',
    businessDate: stats.data?.businessDate ?? '',
    stats: stats.data,
    today: today.data,
    frontDesk: frontDesk.data,
    ops: ops.data,
    exceptionRecords: exceptionQueue.items,
    alerts: alerts.data ?? [],
    activity: activity.data ?? [],
    reconciliation: reconciliation.data,
    arSummary: arSummary.data,
    permissions,
    loading: {
      exceptions: exceptionQueue.loading,
      stats: stats.isLoading,
      frontDesk: frontDesk.isLoading,
      ops: ops.isLoading,
      today: today.isLoading,
      reconciliation: reconciliation.isLoading,
      ar: arSummary.isLoading,
    },
  };

  const hasError = stats.isError || today.isError || ops.isError;
  return { bundle, roleView, hasError, refetchAll, isConnected };
}

export type { DashboardRoleView };

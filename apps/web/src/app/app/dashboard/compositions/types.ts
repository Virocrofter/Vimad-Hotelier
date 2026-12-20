import type { ExceptionAlertSource } from '../../../../lib/alertModel';
import type {
  DashboardActivityItem,
  DashboardAlert,
  DashboardStats,
  FrontDeskSnapshot,
} from '../../../../hooks/useDashboard';
import type { OpsToday } from '../../../../hooks/useOpsToday';
import type { TodayDashboard } from '../../../../hooks/useTodayDashboard';

export interface DashboardPermissions {
  folios: boolean;
  ar: boolean;
  reservations: boolean;
  housekeeping: boolean;
  reports: boolean;
  tasks: boolean;
  crm: boolean;
}

export interface DashboardLoading {
  stats: boolean;
  frontDesk: boolean;
  ops: boolean;
  today: boolean;
  reconciliation: boolean;
  ar: boolean;
  exceptions: boolean;
}

export interface DashboardBundle {
  propertyId?: string;
  propertyName: string;
  currency: string;
  businessDate: string;
  stats?: Partial<DashboardStats>;
  today?: Partial<TodayDashboard>;
  frontDesk?: Partial<FrontDeskSnapshot>;
  ops?: Partial<OpsToday>;
  alerts?: DashboardAlert[];
  activity?: DashboardActivityItem[];
  exceptionRecords?: ExceptionAlertSource[];
  reconciliation?: { buckets?: Record<string, unknown> };
  arSummary?: { overdue?: number; overdueCount?: number };
  permissions: DashboardPermissions;
  loading: DashboardLoading;
}

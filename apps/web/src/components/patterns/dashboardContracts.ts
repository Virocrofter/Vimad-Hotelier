export interface NowMeasure {
  id: string;
  label: string;
  href: string;
  value?: string | number;
  amountMinor?: number;
  sub?: string;
}

export interface WorkItem {
  id: string;
  title: string;
  detail?: string;
  href: string;
  badge?: string;
  amountMinor?: number;
}

export interface AttentionItem {
  id: string;
  title: string;
  detail: string;
  href?: string;
  severity: 'critical' | 'warning' | 'info' | 'success';
}

export interface StayRow {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  badge?: string;
  amountMinor?: number;
  nextAction?: string;
}

export interface StayTabModel {
  id: string;
  label: string;
  rows: StayRow[];
}

export interface OpsMetric {
  label: string;
  value: string | number;
  sub?: string;
  href: string;
}

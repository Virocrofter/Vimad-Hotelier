import { describe, expect, it } from 'vitest';
import type { DashboardBundle } from './types';
import { getNowMeasures, getStayTabModels, getWorkItems, majorToMinor } from './models';

const bundle = {
  propertyId: 'p1',
  propertyName: 'Demo Hotel',
  currency: 'ZAR',
  businessDate: '2026-12-20',
  stats: {
    occupancyRate: 70,
    outOfOrderRooms: 2,
    totalRevenue: 1234.56,
    adr: 800,
    revpar: 560,
    monthToDateRevenue: 20000,
    revenueByDay: [],
    recentReservations: [],
  },
  today: {
    today: { arrivals: 8, dueOut: 6, inHouse: 10 },
    frontDesk: { arrivals: [], dueOut: [] },
    revenue: { occupancyPct: 70, roomRevenueToday: 1234.56 },
    critical: [],
    activity: [],
  },
  frontDesk: {
    arrivals: [],
    departures: [],
    rooms: [
      {
        id: 'r1',
        number: '101',
        housekeepingStatus: 'dirty',
        status: 'available',
        currentReservation: null,
      },
      {
        id: 'r2',
        number: '102',
        housekeepingStatus: 'cleaning',
        status: 'available',
        currentReservation: null,
      },
      {
        id: 'r3',
        number: '103',
        housekeepingStatus: 'inspected',
        status: 'available',
        currentReservation: null,
      },
    ],
  },
  ops: {
    rooms: { dirty: 2, inspected: 1, turnedToday: 1, turnaroundTarget: 4 },
    tasks: { open: 4, inProgress: 2, slaBreached: 1, top: [] },
    exceptions: [
      {
        id: 'e1',
        type: 'arrivals_without_room',
        severity: 'warning',
        title: 'Unassigned',
        detail: 'Arrivals need rooms',
        count: 2,
        entityType: 'front_desk',
        entityId: null,
      },
    ],
    unsettledDepartures: { count: 3, totalBalance: 300, items: [] },
    vipArrivals: [],
  },
  alerts: [],
  activity: [],
  reconciliation: {
    buckets: {
      pendingTooLong: 1,
      localSuccessUnposted: 2,
      verificationMismatches: 1,
      failedAfterPosting: 0,
      stuckInboundEvents: 1,
      orphanEvents: 0,
      overdueRequests: 2,
    },
  },
  arSummary: { overdue: 456.78, overdueCount: 4 },
} as unknown as DashboardBundle;

describe('dashboard role model builders', () => {
  it('converts major values to integer minor units once', () => {
    expect(majorToMinor(1234.56)).toBe(123456);
    expect(majorToMinor(0.1 + 0.2)).toBe(30);
  });

  it('builds exact four-measure rows per role from canonical data', () => {
    expect(getNowMeasures('front_desk', bundle).map((m) => m.label)).toEqual([
      'Arrivals',
      'Departures',
      'In house',
      'Arrival/departure blockers',
    ]);
    expect(getNowMeasures('manager', bundle).map((m) => m.label)).toEqual([
      'Arrivals',
      'Departures',
      'Occupancy',
      'Room revenue',
    ]);
    expect(getNowMeasures('housekeeping', bundle).map((m) => m.label)).toEqual([
      'Dirty',
      'In progress',
      'Inspected / ready',
      'Out of order',
    ]);
    expect(getNowMeasures('finance', bundle).map((m) => m.label)).toEqual([
      'Unsettled departures',
      'Payments to reconcile',
      'AR overdue',
      'Posted revenue',
    ]);
    expect(getNowMeasures('finance', bundle)[3].amountMinor).toBe(123456);
    expect(getNowMeasures('finance', bundle)[2].amountMinor).toBe(45678);
    expect(getNowMeasures('finance', bundle)[1].value).toBe(7);
  });

  it('builds work items and role-specific stay tabs with canonical links', () => {
    expect(Array.isArray(getWorkItems('finance', bundle))).toBe(true);
    expect(getStayTabModels('front_desk', bundle).map((t) => t.label)).toEqual([
      'Arrivals',
      'Departures',
      'In house',
    ]);
    expect(getStayTabModels('manager', bundle).map((t) => t.label)).toEqual([
      'Arrivals',
      'Departures',
      'In house',
    ]);
    expect(getStayTabModels('finance', bundle).map((t) => t.label)).toEqual(['Departures']);
    expect(getStayTabModels('housekeeping', bundle)).toEqual([]);
  });
});

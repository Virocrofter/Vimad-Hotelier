/** @vitest-environment jsdom */
import React from 'react';
import { readFileSync, existsSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

globalThis.React = React;

vi.mock('../components', () => ({
  ActivityFeed: () => <div>Activity feed</div>,
  RevenueChart: () => <div>Revenue chart</div>,
  RoomBoard: () => <div>Full room board</div>,
  RecentReservations: () => <div>Recent reservations</div>,
}));
vi.mock('../CrmPulse', () => ({ default: () => <div>CRM pulse</div> }));

import FrontDeskHome from './FrontDeskHome';
import ManagerHome from './ManagerHome';
import HousekeepingHome from './HousekeepingHome';
import FinanceHome from './FinanceHome';

const bundle = {
  propertyId: 'p1',
  propertyName: 'Demo Hotel',
  currency: 'ZAR',
  businessDate: '2026-12-20',
  permissions: { folios: true, reservations: true, housekeeping: true, reports: true, crm: true },
};

describe('F5-01 role DOM compositions', () => {
  afterEach(cleanup);
  it('renders Front Desk hierarchy', () => {
    render(
      <MemoryRouter>
        <FrontDeskHome bundle={bundle} />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: 'Today at Demo Hotel' })).toBeTruthy();
    expect(document.querySelector('[data-composition="front-desk"]')).toBeTruthy();
    expect(screen.getAllByText('Priority Worklist').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Needs Attention').length).toBeGreaterThan(0);
    expect(screen.getByRole('tablist', { name: 'Stay lists' })).toBeTruthy();
  });
  it('renders Manager with business snapshot open and no role CSS order', () => {
    render(
      <MemoryRouter>
        <ManagerHome bundle={bundle} />
      </MemoryRouter>
    );
    expect(document.querySelector('[data-composition="manager"]')).toBeTruthy();
    expect(screen.getByText('Business snapshot')).toBeTruthy();
    expect(screen.getByText('Revenue chart')).toBeTruthy();
  });
  it('renders Housekeeping without revenue or StayTabs', () => {
    render(
      <MemoryRouter>
        <HousekeepingHome bundle={bundle} />
      </MemoryRouter>
    );
    expect(document.querySelector('[data-composition="housekeeping"]')).toBeTruthy();
    expect(screen.getByText('Full room board')).toBeTruthy();
    expect(screen.queryByText('Business snapshot')).toBeNull();
    expect(screen.queryByRole('tablist', { name: 'Stay lists' })).toBeNull();
  });
  it('renders Finance with departures only and finance measures', () => {
    render(
      <MemoryRouter>
        <FinanceHome bundle={bundle} />
      </MemoryRouter>
    );
    expect(document.querySelector('[data-composition="finance"]')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Departures' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'In house' })).toBeNull();
    expect(screen.getByText('Revenue chart')).toBeTruthy();
  });
  it('deletes page.jsx ordering implementation in favour of page.tsx', () => {
    const pageTsx = readFileSync('src/app/app/dashboard/page.tsx', 'utf8');
    expect(pageTsx).not.toContain('ROLE_ORDER');
    expect(pageTsx).not.toContain('orderFor(');
    expect(pageTsx).not.toContain('style={{ order');
    expect(existsSync('src/app/app/dashboard/page.jsx')).toBe(false);
  });
  it('keeps the data-router lazy loader pointed at page.tsx', () => {
    const routerSource = readFileSync('src/router.tsx', 'utf8');
    expect(routerSource).toContain('./app/app/dashboard/page.tsx');
    expect(routerSource).not.toContain('./app/app/dashboard/page.jsx');
  });
});

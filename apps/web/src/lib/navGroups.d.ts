/* apps/web/src/lib/navGroups.d.ts
 * Round 1 (runbook §6): one complete navigation type contract for the
 * NAV_GROUPS / ROUTE_TITLES exported by navGroups.js. The .js module keeps
 * its runtime behavior; this declaration is the compile-time contract that
 * Sidebar.tsx, RibbonNav.tsx, Topbar and the route-title registry consume.
 * Do not widen these types to silence an error — fix the data instead.
 */
import type { LucideIcon } from 'lucide-react';

export interface NavChild {
  label: string;
  to: string;
}

export interface NavItem {
  label: string;
  to: string;
  children?: NavChild[];
}

export interface NavGroup {
  key: string;
  label: string;
  icon: LucideIcon;
  items: NavItem[];
  /** Role slugs allowed to see this group; omit for all roles. */
  roles?: string[];
  /** 'chain' gates the group behind a multi-property scope. */
  context?: 'chain' | (string & {});
}

export const NAV_GROUPS: NavGroup[];

/** [routePrefix, pageTitle] pairs, longest-prefix wins. */
export const ROUTE_TITLES: [string, string][];

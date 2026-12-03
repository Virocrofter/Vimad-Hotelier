/* apps/web/src/lib/navGroups.js
 * Seven-area staff navigation (handoff §4.1, supersedes the S4 chassis map /
 * SH-03). Areas: Today, Stays, Operations, Revenue, Money, Intelligence,
 * Configuration — ≤6 items each. This file decides where users FIND a
 * surface; every route still exists and stays deep-linkable, and hidden or
 * secondary lenses (keys, concierge, central reservations, agent, guest
 * identity, sales & catering, parking, meal plans, vouchers' siblings, chain
 * overview, onboarding, support desk, marketing prototypes) remain reachable
 * via the command palette and direct links. Permission projection is
 * discoverability, not a security boundary (server authorization unchanged).
 */
import {
  LayoutDashboard,
  CalendarDays,
  BedDouble,
  LineChart,
  Wallet,
  BarChart3,
  Settings,
} from 'lucide-react';

export const NAV_GROUPS = [
  {
    key: 'today',
    label: 'Today',
    icon: LayoutDashboard,
    items: [
      { label: 'Command Center', to: '/app/dashboard' },
      { label: 'Needs Attention', to: '/app/exceptions' },
      { label: 'Shift Pack', to: '/app/shift-pack' },
    ],
  },
  {
    key: 'stays',
    label: 'Stays',
    icon: CalendarDays,
    items: [
      { label: 'Front Desk', to: '/app/reservations/front-desk' },
      { label: 'Tape Chart', to: '/app/room-plan' },
      { label: 'Reservations', to: '/app/reservations' },
      { label: 'Guests', to: '/app/guests' },
      { label: 'Groups & Events', to: '/app/groups' },
      { label: 'Inbox', to: '/app/comms' },
      // Contextual (palette / deep links): keys, concierge, central
      // reservations, agent, guest identity, sales & catering, CRM 360.
    ],
  },
  {
    key: 'operations',
    label: 'Operations',
    icon: BedDouble,
    items: [
      { label: 'Housekeeping', to: '/app/housekeeping' },
      { label: 'Tasks', to: '/app/tasks' },
      { label: 'Room Status', to: '/app/rooms' },
      {
        label: 'Food & Beverage',
        to: '/app/fnb',
        children: [
          { label: 'Floor Plan', to: '/app/floor' },
          { label: 'Till', to: '/app/till' },
          { label: 'Kitchen Display', to: '/app/kds' },
          { label: 'Stock & Recipes', to: '/app/stock' },
        ],
      },
      { label: 'Night Audit', to: '/app/night-audit' },
      { label: 'Logbook', to: '/app/logbook' },
      // F&B is ONE workspace: Orders / Floor / Till / Kitchen / Stock live as
      // its tabs + deep links. Contextual: HK lenses, parking, support desk.
    ],
  },
  {
    key: 'revenue',
    label: 'Revenue',
    roles: ['owner', 'admin', 'chain_admin'],
    icon: LineChart,
    items: [
      { label: 'Rates & Availability', to: '/app/rates' },
      { label: 'Inventory', to: '/app/inventory' },
      { label: 'Channels', to: '/app/channel-manager' },
      { label: 'Upsells', to: '/app/upsell' },
      { label: 'Booking Engine', to: '/app/booking-engine' },
      { label: 'Vouchers', to: '/app/vouchers' },
      // Contextual: pricing console, meal plans, content, rates codes.
    ],
  },
  {
    key: 'money',
    label: 'Money',
    roles: ['owner', 'admin', 'chain_admin'],
    icon: Wallet,
    items: [
      { label: 'Folios & Billing', to: '/app/billing' },
      { label: 'Payments', to: '/app/billing/payments' },
      { label: 'Payment Requests', to: '/app/billing/payment-requests' },
      { label: 'Invoices & Receipts', to: '/app/billing/invoices' },
      { label: 'Accounts Receivable', to: '/app/ar' },
      // Contextual: split bills, charge-to-room, VCC, chain billing, till,
      // reconciliation (verify-now / retry-posting live on Payments).
    ],
  },
  {
    key: 'intelligence',
    label: 'Intelligence',
    roles: ['owner', 'admin', 'chain_admin'],
    icon: BarChart3,
    items: [
      { label: 'Reports', to: '/app/reports' },
      { label: 'Business Insights', to: '/app/bi' },
      { label: 'CRM', to: '/app/crm' },
      { label: 'Loyalty', to: '/app/loyalty' },
      // Contextual: segments, corporate accounts, chain overview, chain
      // loyalty, chain billing (chain-scoped, palette/discoverable).
    ],
  },
  {
    key: 'configuration',
    label: 'Configuration',
    roles: ['owner', 'admin', 'chain_admin'],
    icon: Settings,
    items: [
      { label: 'Settings', to: '/app/settings' },
      { label: 'Properties', to: '/app/properties' },
      { label: 'Users & Roles', to: '/app/users' },
      { label: 'Automations', to: '/app/automations' },
      { label: 'Integrations & Developer', to: '/app/developer' },
      { label: 'Audit Trail', to: '/app/audit-trail' },
      // Contextual: onboarding, email center, support desk + status.
    ],
  },
];

// §4.3: titles for detail and contextual routes that are not nav items.
// Consulted before the nav lookup (longest prefix wins on both sides);
// anything unmatched renders the neutral app title — never a false module
// name like "Command Center" for, say, /app/dev-vrt.
export const ROUTE_TITLES = [
  ['/app/reservations/new', 'New Reservation'],
  ['/app/reservations/front-desk', 'Front Desk'],
  ['/app/reservations/detail', 'Reservation'],
  ['/app/guests/detail', 'Guest Profile'],
  ['/app/crm/guests', 'CRM Guest 360'],
  ['/app/groups/new', 'New Group Block'],
  ['/app/groups/details', 'Group Workspace'],
  ['/app/groups/billing', 'Group Bills'],
  ['/app/sales-catering/clients', 'Event Clients'],
  ['/app/sales-catering/events', 'Events & Leads'],
  ['/app/sales-catering/beos', 'Banquet Event Orders'],
  ['/app/sales-catering', 'Sales & Catering'],
  ['/app/concierge', 'Concierge'],
  ['/app/keys', 'Key Management'],
  ['/app/central-reservations', 'Central Reservations'],
  ['/app/agent', 'Travel Agent Portal'],
  ['/app/guest-identity', 'Guest Identity'],
  ['/app/users/details', 'User Detail'],
  ['/app/users/roles', 'Roles & Permissions'],
  ['/app/onboarding', 'Onboarding'],
  ['/app/support/status', 'Platform Status'],
  ['/app/support', 'Support Desk'],
  ['/app/settings/email', 'Email Center'],
  ['/app/developer', 'Developer'],
  ['/app/floor', 'Floor Plan'],
  ['/app/till', 'Till'],
  ['/app/kds', 'Kitchen Display'],
  ['/app/stock', 'Stock & Recipes'],
  ['/app/parking/spots', 'Bay Map'],
  ['/app/parking/vehicles', 'Vehicles'],
  ['/app/parking/valet', 'Valet'],
  ['/app/parking/ev-charging', 'EV Charging'],
  ['/app/parking', 'Parking'],
  ['/app/meal-plans', 'Meal Plans'],
  ['/app/content', 'Guest Content'],
  ['/app/rates/pricing', 'Pricing Console'],
  ['/app/split-bill', 'Split Bills'],
  ['/app/charge-to-room', 'Charge to Room'],
  ['/app/vcc', 'OTA Virtual Cards'],
  ['/app/chain-billing', 'Chain Billing'],
  ['/app/ar/statement', 'Consolidated Statement'],
  ['/app/crm/segments', 'Guest Segments'],
  ['/app/crm/corporate', 'Corporate Accounts'],
  ['/app/chain-dashboard', 'Chain Overview'],
  ['/app/chain-loyalty', 'Chain Loyalty'],
  ['/app/housekeeping/mobile', 'Attendant Mobile'],
  ['/app/housekeeping/activity', 'HK Activity'],
  ['/app/housekeeping/rules', 'HK Rules'],
  ['/app/housekeeping/space-status', 'Space Status'],
  ['/app/marketing', 'Marketing'],
  ['/app/dev-vrt', 'Component Lab'],
];

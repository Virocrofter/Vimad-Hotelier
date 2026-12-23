// BigInt values (payments.paystackId is a BIGINT column) are not JSON-
// serializable by default; res.json throws 'Do not know how to serialize a
// BigInt'. Serialize as string globally.
(BigInt.prototype as any).toJSON = function () {
  return this.toString();
};

import { pastDueGuard } from './common/past-due.guard.js';
import 'dotenv/config';
import './common/zod.js';
import { createServer } from 'http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import swaggerUi from 'swagger-ui-express';
import { env } from './common/env.js';
import { logger, requestLogger } from './common/logger.js';
import { errorHandler } from './common/errors.js';
import { sanitizeMiddleware } from './common/sanitize.js';
import { versionMiddleware } from './common/versioning.js';
import { metricsMiddleware, metricsHandler, recordApiUsage } from './common/metrics.js';
import { sentryErrorHandler } from './common/sentry.js';
import { generateOpenAPIDocument } from './common/openapi.js';
import { createSocketServer } from './common/socket.js';
import { idempotencyMiddleware } from './common/idempotency.js';
import {
  initRateLimitRedis,
  createTieredRateLimiter,
  createStrictRateLimiter,
  createApiRateLimiter,
  getRedisClient,
} from './common/rate-limit.js';

// ─── Phase 3: Background Jobs ───
import { closeQueues } from './common/queue.js';
import { queueDashboardMiddleware } from './jobs/dashboard.js';
import { emailWorker } from './jobs/email.worker.js';
import { startNightAuditScheduler } from './jobs/night-audit.job.js';
import { billingWorker } from './jobs/billing.job.js';
import { reportWorker } from './jobs/report.job.js';
import { gdprWorker } from './jobs/gdpr.job.js';
import { deadLetterWorker, attachDeadLetterHandler } from './jobs/dead-letter.handler.js';
// [PAYMENTS] Paystack payment worker (webhook → folio side effects)
import { startAbandonedDepositScheduler, paymentWorker } from './jobs/payment.job.js';
// [A1'] advance-deposit automation — daily auto-capture from saved cards
import { startDepositCaptureScheduler } from './jobs/deposit-capture.job.js';
// [DEPOSIT-AUTOMATION] payment request reminders + expiry/auto-cancel
import { paymentRequestWorker, startPaymentRequestScheduler } from './jobs/payment-request.job.js';
// [A3] transactional email — pre-arrival scanner
import {
  transactionalEmailWorker,
  startTransactionalEmailScheduler,
} from './jobs/transactional-email.job.js';
// [T1] universal task model + rules engine (+ [T3] concierge generators)
import { taskWorker, startTaskScheduler } from './jobs/tasks.job.js';
// [T3] Wake-up call digest — morning email to the desk
import { startWakeUpDigestScheduler } from './jobs/wakeup-digest.job.js';
// [T5] WhatsApp/SMS task push — one-tap tokenized links to staff phones
import { taskPushWorker, startTaskPushScheduler } from './jobs/task-push.job.js';
import { startFlightStatusScheduler } from './jobs/flight-status.job.js';
import { startHousekeepingScheduler } from './jobs/housekeeping.job.js';
import { startPopiaScheduler } from './jobs/popia.job.js';
// [G1] Groups — cutoff release / washout worker + scheduler
import { groupsWorker, startGroupsScheduler } from './jobs/groups.job.js';
// [T7] Meal plans — board-basis auto-posting worker + scheduler
import { mealsWorker, startMealPostingScheduler } from './jobs/meals.job.js';
// [AR] Accounts Receivable dunning — overdue reminders
import { arWorker, startArScheduler } from './jobs/ar.job.js';
import './jobs/contracts.renewal.job.js'; // [CONTRACTS] renewal/expiry scan (self-starts)
// [REPORTS] tenant-scoped reports — due-schedule runner
import { startReportsScheduler } from './jobs/reports.job.js';
import { startTenantHealthScheduler } from './jobs/tenant-health.job.js';
import { startDunningScheduler } from './jobs/dunning.job.js';
import { startTenantOpsDailyScheduler } from './jobs/tenant-ops-daily.job.js';
import { startProfilerCollection } from './common/profiler-collection.js';
import { snapshotPgStatStatements } from './common/profiler.js';
import { startExceptionsCadence } from './modules/exceptions/exceptions.routes.js';
startExceptionsCadence();
import { startWebhooksCadence } from './modules/webhooks/webhooks.service.js';
startWebhooksCadence();
// [SUPPORT] guest support tickets — staff desk + guest portal + SLA engine

import { healthRouter } from './modules/health/health.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { propertiesRouter } from './modules/properties/properties.routes.js';
import { guestsRouter } from './modules/guests/guests.routes.js';
import { reservationsRouter } from './modules/reservations/reservations.routes.js';
import { roomsRouter } from './modules/rooms/rooms.routes.js';
import { roomTypesRouter } from './modules/room-types/room-types.routes.js';
import { ratesRouter } from './modules/rates/rates.routes.js';
import { pricingRulesRouter } from './modules/rates/pricing-rules.routes.js';
import { foliosRouter } from './modules/folios/folios.routes.js';
import { groupBillingRouter } from './modules/folios/group-billing.routes.js';
import { startGroupBillingScheduler } from './jobs/group-billing.job.js';
import { loyaltyRouter } from './modules/loyalty/loyalty.routes.js';
import { channelRouter } from './modules/channel/channel.routes.js';
import { housekeepingRouter } from './modules/housekeeping/housekeeping.routes.js';
import { nightAuditRouter } from './modules/night-audit/night-audit.routes.js';
import { smsRouter } from './modules/sms/sms.routes.js';
import { guestPortalRouter } from './modules/guest-portal/guest-portal.routes.js';
import { guestCheckinRouter } from './modules/checkin/checkin.guest.routes.js';

import { guestPortalMyStaysRouter } from './modules/guest-portal/my-stays.routes.js';
import { guestBookingRouter } from './modules/guest-portal/guest-booking.routes.js';
import { guestBillingRouter } from './modules/guest-portal/guest-billing.routes.js';
import { guestPayRouter } from './modules/guest-portal/guest-pay.routes.js';
import { guestLoyaltyRouter } from './modules/guest-portal/guest-loyalty.routes.js';
import { guestProfileRouter } from './modules/guest-portal/guest-profile.routes.js';
import { guestCommerceRouter } from './modules/guest-portal/guest-commerce.routes.js';
import { guestCommsRouter } from './modules/guest-portal/guest-comms.routes.js';
import { guestPortalRefreshRouter } from './modules/guest-portal/refresh.routes.js';
import { commsRouter } from './modules/guest-portal/comms.routes.js';
import { notificationRouter } from './modules/notifications/notification.routes.js';
// [A3] transactional email center (email logs + manual triggers)
import { transactionalEmailRouter } from './modules/notifications/transactional.routes.js';
import { apiKeysRouter } from './modules/rbac/api-key.routes.js';
import { rbacRouter } from './modules/rbac/rbac.routes.js';
import { pushRouter } from './modules/push/push.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
// [PAYMENTS] Paystack payments router + public webhook router
import { paymentsRouter } from './modules/payments/payments.routes.js';
import { rateGridsRouter } from './modules/rates/rate-grids.routes.js';
import { channelObservabilityRouter } from './modules/channel/channel.observability.routes.js';
import { todayDashboardRouter } from './modules/dashboard/dashboard.today.routes.js';
import { todayV2Router } from './modules/dashboard/today-v2.routes.js';
import { marketingConsentRouter } from './modules/marketing/marketing.consent.routes.js';
import { winbackRouter } from './modules/marketing/winback.routes.js';
import { reservationWorkspaceRouter } from './modules/reservations/reservations.workspace.routes.js';
import { roomBoardRouter } from './modules/housekeeping/room-board.routes.js';
import { paymentExceptionsRouter } from './modules/payments/payment-exceptions.routes.js';
import { exceptionsRouter } from './modules/exceptions/exceptions.routes.js';
import { paymentsWebhookRouter } from './modules/payments/payments.webhook.js';
// [DEPOSIT-AUTOMATION] payment requests router
import { paymentRequestsRouter } from './modules/payments/payment-requests.routes.js';
// [A4] public booking engine (no auth — rate limited at mount)
import { publicRouter } from './modules/public/public.routes.js';
// [A5] SARS-compliant tax invoices & receipts
import { invoicesRouter } from './modules/invoices/invoices.routes.js';
// [T1] tasks + rules engine
import { tasksRouter } from './modules/tasks/tasks.routes.js';
// [T5] task push — staff trigger + public one-tap page (mounted before tasksRouter)
import { taskPushStaffRouter } from './modules/tasks/task-push.routes.js';
import { tasksPublicRouter } from './modules/tasks/task-push.public.routes.js';
// [T2] Minibar logging + housekeeping supervisor surface
import { minibarRouter } from './modules/minibar/minibar.routes.js';
import { housekeepingSupervisorRouter } from './modules/housekeeping/housekeeping.supervisor.routes.js';
// [T3] Concierge board (transfers, wake-up calls, bookings, upsells)
import { conciergeRouter } from './modules/concierge/concierge.routes.js';
import { conciergeGuestRouter } from './modules/concierge/concierge.guest.routes.js';
// [T6] Parking board (bays, valet, transactions)
import { parkingRouter } from './modules/parking/parking.routes.js';
// [C1] Chains + property switcher
import { chainsRouter } from './modules/chains/chains.routes.js';
import { chainDashboardRouter } from './modules/chain-dashboard/chain-dashboard.routes.js';
import { guestIdentityRouter } from './modules/guest-identity/guest-identity.routes.js';
import { centralReservationsRouter } from './modules/central-reservations/central-reservations.routes.js';
import { chainBillingRouter } from './modules/chain-billing/chain-billing.routes.js';
// [USERS] tenant staff user management (list/create/update/suspend/audit)
import { usersRouter } from './modules/users/users.routes.js';
import { webhooksRouter } from './modules/webhooks/webhooks.routes.js';
import { vouchersRouter } from './modules/vouchers/vouchers.routes.js';
import { agentsRouter } from './modules/agents/agents.routes.js';
import { tomsaRouter } from './modules/tomsa/tomsa.routes.js';
import { paymentProofsRouter } from './modules/payment-proofs/payment-proofs.routes.js';
import { shiftPackRouter } from './modules/shift-pack/shift-pack.routes.js';
import { complianceRouter } from './modules/compliance/compliance.routes.js';
import { readinessRouter } from './modules/onboarding/readiness.routes.js';
import { stayBannerRouter } from './modules/guest-portal/stay-banner.routes.js';
import { fnbPublicRouter } from './modules/fnb/fnb.public.routes.js';
import { fnbStaffRouter } from './modules/fnb/fnb.staff.routes.js';
import { fnbTablesRouter } from './modules/fnb/fnb.tables.routes.js';
import { fnbFloorRouter } from './modules/fnb/fnb.floor.routes.js';
import { stockRouter } from './modules/stock/stock.routes.js';
import { automationsRouter } from './modules/automations/automations.routes.js';
import { contentRouter } from './modules/content/content.routes.js';
import { tenantThemeRouter } from './modules/tenant-theme/tenant-theme.routes.js';
import { filesRouter } from './modules/files/files.routes.js';
import { preauthRouter } from './modules/preauth/preauth.routes.js';
import { tillRouter } from './modules/till/till.routes.js';
import { bookingReadinessRouter } from './modules/booking/readiness.routes.js';
// [AUDIT] tenant-scoped audit trail (users > audit logs)
import { auditLogsRouter } from './modules/audit/audit.routes.js';
// [G1] Groups module — group blocks, rooming list, master folio
import { groupsRouter } from './modules/groups/groups.routes.js';
// [S&C] Sales & Catering — events pipeline, clients, BEOs, catering catalogs
import { salesCateringRouter } from './modules/sales-catering/sales-catering.routes.js';
// [CRM] Guest 360, segments, follow-ups, corporate accounts
import { crmRouter } from './modules/crm/index.js';
// [I1] Inventory — sellable room inventory engine (grid, holds, restrictions, overbooking)
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
// [I1] Nightly inventory cache refresh (03:40)
import { startInventoryCacheScheduler } from './modules/inventory/inventory.cache.js';
import { startOverbookingAlertScheduler } from './modules/inventory/inventory.cache.js';
// [T7] Meal plans — board-basis packages, restaurants, covers & posting log
import { mealsRouter } from './modules/meals/meals.routes.js';
// [SUPPORT] guest support tickets — staff desk + guest portal + SLA engine
import { ticketsRouter } from './modules/tickets/tickets.routes.js';
// [F8-02] Staff "Guest requests" lens — claim aggregate + canonical dispatch
import { guestRequestsStaffRouter } from './modules/guest-requests/guest-requests.routes.js';
// [LOGBOOK] shift handover notes
import { logbookRouter } from './modules/logbook/logbook.routes.js';
// [KEYS] V1-prime key issuance registry
import { keysRouter } from './modules/keys/keys.routes.js';
import { onboardingRouter } from './modules/onboarding/onboarding.routes.js';
import { chainLoyaltyRouter } from './modules/chain-loyalty/chain-loyalty.routes.js';
import { ticketsGuestRouter } from './modules/tickets/tickets.guest.routes.js';
import { guestRequestsRouter } from './modules/guest-portal/guest-requests.routes.js';
import { ticketWorker, startTicketScheduler } from './jobs/tickets.job.js';
import { tenantSettingsRouter } from './modules/tenant-settings/tenant-settings.routes.js';
import { onboardingProgressRouter } from './modules/onboarding/progress.routes.js';
// [AR] Accounts Receivable — corporate ledger
import { arRouter } from './modules/ar/ar.routes.js';
// [MARKETING] campaigns, analytics, automation workflows, templates, segments
import { marketingRouter } from './modules/marketing/marketing.routes.js';
// [REPORTS] tenant-scoped reporting — library, builder, scheduler, history
import { reportsRouter } from './modules/reports/reports.routes.js';
import flagsEvalRouter from './modules/flags/flags.eval.routes.js';
import roomPlanRoutes from './modules/room-plan/room-plan.routes.js';
import { startDlqAlertScheduler } from './jobs/dlq-alert.job.js';
import { accountingRouter } from './modules/accounting/accounting.routes.js';
// [ADMIN] legacy platform admin — KPIs, health, alerts, reports, jobs, billing
import { adminRouter } from './modules/admin/admin.routes.js';
import { integrationsAdminRouter } from './modules/integrations/integrations.admin.routes.js';
import featureFlagsRouter from './modules/admin/admin.feature-flags.routes.js';
import { installHeartbeatPatch } from './common/heartbeat.js';
import { adminHealthRouter } from './modules/admin/admin.health.routes.js';
import { profilerMiddleware } from './common/profiler.js';
import { adminProfilerRouter } from './modules/admin/admin.profiler.routes.js';
import {
  demoAccessAdminRouter,
  demoAccessPublicRouter,
} from './modules/admin/admin.demo-access.routes.js';
import { publicStatusRouter } from './modules/health/public.status.routes.js';
// [MARKETING-LEADS] public lead capture (unauthenticated, IP-rate-limited)
import { leadsRouter } from './modules/leads/leads.routes.js';
import { adminJobsRouter } from './modules/admin/admin.jobs.routes.js';
import { adminReportsRouter } from './modules/admin/admin.reports.routes.js';
import { upsellRouter } from './modules/upsell/upsell.routes.js';
import { importersRouter } from './modules/importers/importers.routes.js';
import { biRouter } from './modules/bi/bi.routes.js';
import { backupsDrRouter, startBackupsDrSchedulers } from './modules/admin/backups.dr.routes.js';

const app = express();
const server = createServer(app);
// Chrome/Node keep-alive race fix: Node's default 5s idle close kills sockets
// Chrome reuses — GETs auto-retry so they survive, POSTs hang until client
// abort. Standard remedy (AWS ALB / Node docs): keepAlive > any LB/client idle.
server.keepAliveTimeout = 61_000;
server.headersTimeout = 62_000;
const PORT = env.PORT;

// Workers start on import (module-level createWorker) — track them for shutdown
const activeWorkers = [
  emailWorker,

  billingWorker,
  reportWorker,
  gdprWorker,
  deadLetterWorker,
  paymentWorker, // [PAYMENTS]
  paymentRequestWorker, // [DEPOSIT-AUTOMATION]
  transactionalEmailWorker, // [A3]
  taskWorker, // [T1] + [T3] concierge-generate jobs
  taskPushWorker, // [T5]
  groupsWorker, // [G1]
  mealsWorker, // [T7]
  ticketWorker, // [SUPPORT] SLA breach scans
  arWorker, // [AR] overdue dunning
];

async function bootstrap() {
  installHeartbeatPatch();
  // Initialize Redis for rate limiting + job queues
  await initRateLimitRedis();

  // Security middleware
  app.use(helmet());

  // Compression for responses
  app.use(
    compression({
      filter: (req: any, res: any) => {
        if (req.headers['x-no-compression']) return false;
        return compression.filter(req, res);
      },
      level: 6,
    })
  );

  // ─── 1C.3: CORS hardening ───
  const corsOrigins = (() => {
    if (env.NODE_ENV === 'production') {
      if (!env.CORS_ORIGINS || env.CORS_ORIGINS.length === 0) {
        logger.warn('CORS_ORIGINS not set in production — defaulting to WEB_URL');
        return [env.WEB_URL];
      }
      return env.CORS_ORIGINS;
    }
    return env.CORS_ORIGINS ?? [env.WEB_URL, 'http://localhost:5173', 'http://localhost:3000'];
  })();

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (corsOrigins.includes(origin)) return callback(null, true);
        logger.warn({ origin, allowedOrigins: corsOrigins }, 'CORS blocked request');
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'x-request-id',
        'x-api-version',
        'idempotency-key',
        'x-property-id', // [C1] property switcher
      ],
      exposedHeaders: ['x-request-id', 'x-api-version', 'RateLimit-*', 'Idempotency-Key'],
      maxAge: 86400,
    })
  );

  // Request ID + structured logging
  app.use(requestLogger);

  // Prometheus metrics instrumentation
  app.use(metricsMiddleware);
  app.use(profilerMiddleware);

  // Body parsing
  // [PAYMENTS] `verify` captures the raw body so the Paystack webhook can
  // verify its HMAC-SHA512 signature against the untouched payload.
  app.use(
    express.json({
      limit: '10mb',
      verify: (req: any, _res: any, buf: Buffer) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Input sanitization
  app.use(sanitizeMiddleware);

  // API Versioning
  app.use(versionMiddleware);

  // Idempotency middleware (for mutating operations)
  app.use(idempotencyMiddleware);

  // ─── Usage metering: record API calls per tenant ───
  app.use((req: any, res, next) => {
    res.on('finish', () => {
      if (req.auth?.tenantId) {
        recordApiUsage(req.auth.tenantId, 1, {
          method: req.method,
          path: req.path,
          status: res.statusCode,
        });
      }
    });
    next();
  });

  // ─── Prometheus scrape endpoint (bearer-token protected in production) ───
  app.get('/metrics', metricsHandler);

  // Rate limiting
  const tieredLimiter = createTieredRateLimiter();
  const strictLimiter = createStrictRateLimiter();
  const apiLimiter = createApiRateLimiter();
  // [A4] Public booking endpoints — guests have no login, so limit per IP.
  // 30 req/min/IP: generous for a real guest flow, hostile to scraping/carding.
  const publicLimiter = createStrictRateLimiter(60 * 1000, 30);

  app.use(apiLimiter);

  // ─── API Documentation ───
  const docsAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (env.NODE_ENV !== 'production') return next();

    const docsUser = process.env.DOCS_USERNAME;
    const docsPass = process.env.DOCS_PASSWORD;

    if (!docsUser || !docsPass) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
      return;
    }

    const header = req.headers.authorization ?? '';
    const [scheme, encoded] = header.split(' ');
    if (scheme === 'Basic' && encoded) {
      const [user, pass] = Buffer.from(encoded, 'base64').toString('utf8').split(':');
      if (user === docsUser && pass === docsPass) return next();
    }

    res.setHeader('WWW-Authenticate', 'Basic realm="Vimad API Docs"');
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
  };

  app.use('/api-docs', docsAuth, swaggerUi.serve, swaggerUi.setup(generateOpenAPIDocument()));
  app.get('/openapi.json', docsAuth, (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(generateOpenAPIDocument());
  });

  // ─── Health (unversioned, no auth) ───
  app.get('/', (_req, res) => {
    res.json({
      name: 'Vimad PMS API',
      version: '0.0.0',
      status: 'ok',
      environment: env.NODE_ENV,
      documentation: env.NODE_ENV === 'production' ? undefined : '/api-docs',
    });
  });
  app.use('/health', healthRouter);

  // ─── Auth (strict rate limit on sensitive endpoints) ───
  app.use('/auth/login', strictLimiter);
  app.use('/auth/register', strictLimiter);
  app.use('/auth/forgot-password', strictLimiter);
  app.use('/auth/reset-password', strictLimiter);
  app.use('/auth', authRouter);

  // ─── Versioned API Routes (per-plan tiered rate limits) ───
  // Single mount point per router — the legacy non-versioned duplicates were
  // cut: they doubled rate-limit passes, doubled the API surface, and
  // /invoices was even mounted three times in total.
  app.use('/v1/public/demo-access', demoAccessPublicRouter);
  app.use('/v1/public/status', publicLimiter, publicStatusRouter);
  app.use('/v1/public/leads', publicLimiter, leadsRouter);
  app.use('/v1', tieredLimiter);
  app.use('/v1', pastDueGuard);

  // [PAYMENTS] Webhook is PUBLIC (HMAC-signed, no JWT) — must mount BEFORE
  // the auth'd payments router, otherwise it would 401.
  app.use('/v1/rates', rateGridsRouter);
  app.use('/v1/channel', channelObservabilityRouter);

  app.use('/v1/dashboard', todayDashboardRouter);
  app.use('/v1/dashboard', todayV2Router);
  app.use('/v1/reservation-workspace', reservationWorkspaceRouter);
  app.use('/v1/room-board', roomBoardRouter);
  app.use('/v1/payment-exceptions', paymentExceptionsRouter);
  app.use('/v1/exceptions', exceptionsRouter);
  app.use('/v1/marketing', marketingConsentRouter);
  app.use('/v1/marketing', winbackRouter);
  app.use('/v1/payments/webhook', paymentsWebhookRouter);
  app.use('/v1/payments', paymentsRouter);
  // [DEPOSIT-AUTOMATION] Payment requests (auth'd)
  app.use('/v1/payment-requests', paymentRequestsRouter);
  // [A3] Transactional email center (auth'd)
  app.use('/v1/communications', transactionalEmailRouter);
  // [A4] Public booking engine (unauthenticated, per-IP rate limited)

  app.use('/v1/public', publicLimiter, publicRouter);

  app.use('/v1/fnb', publicLimiter, fnbPublicRouter);

  app.use('/v1/fnb/staff', fnbStaffRouter);
  app.use('/v1/fnb/tables', fnbTablesRouter);
  app.use('/v1/fnb', fnbFloorRouter);
  app.use('/v1/stock', stockRouter);
  app.use('/v1/automations', automationsRouter);
  app.use('/v1/content', contentRouter);
  app.use('/v1/tenant-theme', tenantThemeRouter);
  app.use('/v1/files', filesRouter);
  app.use('/v1/preauth', preauthRouter);
  app.use('/v1/till', tillRouter);
  // [A5] Tax invoices & receipts (auth'd)
  app.use('/v1/invoices', invoicesRouter);

  app.use('/v1/properties', propertiesRouter);
  // [C1] Chains + property switcher scope (auth'd)
  app.use('/v1/chains', chainsRouter);
  app.use('/v1/chain-dashboard', chainDashboardRouter);
  app.use('/v1/guest-identity', guestIdentityRouter);
  app.use('/v1/central-reservations', centralReservationsRouter);
  app.use('/v1/chain-billing', chainBillingRouter);
  app.use('/v1/guests', guestsRouter);
  app.use('/v1/reservations', reservationsRouter);
  app.use('/v1/room-plan', roomPlanRoutes);
  app.use('/v1/rooms', roomsRouter);
  app.use('/v1/room-types', roomTypesRouter);
  app.use('/v1/rates', pricingRulesRouter);
  app.use('/v1/rates', ratesRouter);
  app.use('/v1/folios', foliosRouter);
  app.use('/v1/folios', groupBillingRouter);
  // Loyalty — previously built but never mounted (frontend Loyalty page 404'd)
  app.use('/v1/loyalty', loyaltyRouter);
  app.use('/v1/channel', channelRouter);
  app.use('/v1/housekeeping', housekeepingRouter);
  app.use('/v1/dashboard', dashboardRouter);
  app.use('/v1/night-audit', nightAuditRouter);
  app.use('/v1/sms', smsRouter);
  app.use('/v1/notifications', notificationRouter);
  app.use('/v1/api-keys', apiKeysRouter);
  app.use('/v1/rbac', rbacRouter);
  // [USERS] tenant staff management — sits next to RBAC (roles come from /v1/rbac)
  app.use('/v1/users', usersRouter);
  app.use('/v1/webhooks', webhooksRouter);
  app.use('/v1/vouchers', vouchersRouter);
  app.use('/v1/agents', agentsRouter);
  app.use('/v1/tomsa', tomsaRouter);
  app.use('/v1/payment-proofs', paymentProofsRouter);
  app.use('/v1/shift-pack', shiftPackRouter);
  app.use('/v1/compliance', complianceRouter);
  app.use('/v1/readiness', readinessRouter);
  app.use('/v1/guest-portal/banner', stayBannerRouter);
  app.use('/v1/booking-engine/readiness', bookingReadinessRouter);
  // [AUDIT] tenant-scoped audit trail (auth'd — report:read or audit:read)
  app.use('/v1/audit-logs', auditLogsRouter);
  app.use('/v1/push', pushRouter);
  // [SUPPORT] Guest-facing support tickets (portal-token auth, path-scoped).
  // MUST mount BEFORE /v1/guest-portal — the main portal router would intercept.
  app.use('/v1/guest-portal/support', ticketsGuestRouter);
  app.use('/v1/guest-portal', guestRequestsRouter);
  // [CHECKIN] Online check-in sessions (portal-token auth) — mounted before the
  // main portal router; its paths (/start, /sessions/*, /deposit/*) don't overlap.
  app.use('/v1/guest-portal/checkin', guestCheckinRouter);
  // [CHECKIN] Online check-in sessions (portal-token auth) — mounted before the
  // main portal router; its paths (/start, /sessions/*, /deposit/*) don't overlap.

  app.use('/v1/guest-portal', guestPortalMyStaysRouter);
  // [G1] Guest booking management (modify/cancel) + guest billing (folio,
  // invoices, preferences, documents). MUST mount BEFORE the main portal
  // router so their paths win over the generic /:token handlers.
  app.use('/v1/guest-portal', guestBookingRouter);
  app.use('/v1/guest-portal', guestBillingRouter);
  // [G2] Guest checkout + split billing (portal-token auth; strictLimiter — these mint payment sessions).
  // MUST mount BEFORE the main portal router.
  app.use('/v1/guest-portal/pay', strictLimiter, guestPayRouter);
  // [G3] Loyalty + guest profile/documents (portal-token auth).
  app.use('/v1/guest-portal/loyalty', strictLimiter, guestLoyaltyRouter);
  app.use('/v1/guest-portal/profile', strictLimiter, guestProfileRouter);
  // [G4] In-stay commerce: menu, room-service orders, upsells, timeline.
  app.use('/v1/guest-portal/commerce', strictLimiter, guestCommerceRouter);
  // [G5] Guest chat + reviews + announcements (portal-token auth).
  app.use('/v1/guest-portal/comms', strictLimiter, guestCommsRouter);
  app.use('/v1/guest-portal', strictLimiter, guestPortalRefreshRouter);
  // [G5] Staff comms desk (staff auth): chat inbox, review moderation, announcements.
  app.use('/v1/comms', commsRouter);
  app.use('/v1/guest-portal', guestPortalRouter);
  // [T5] Public one-tap task links (tokenized capability URL, per-IP limited).
  // MUST mount BEFORE /v1/tasks — the staff routers' auth would 401 it.
  app.use('/v1/tasks/t', publicLimiter, tasksPublicRouter);
  // [T5] Staff push trigger — only owns POST /:id/push, falls through otherwise
  app.use('/v1/tasks', taskPushStaffRouter);
  // [T1] Tasks + rules engine (auth'd)
  app.use('/v1/tasks', tasksRouter);
  // [T2] Minibar checks (photo proof → folio charge)
  app.use('/v1/minibar', minibarRouter);
  // [T2] Supervisor board: reassign / override / SLA / unassigned pool.
  // Mounted AFTER the base housekeeping router so /v1/housekeeping/* spine
  // routes keep priority; supervisor lives at /v1/housekeeping/supervisor/*.
  app.use('/v1/housekeeping/supervisor', housekeepingSupervisorRouter);
  // [T3] Guest-facing concierge endpoints (portal-token auth, not staff auth).
  // MUST mount BEFORE /v1/concierge — the staff router's authMiddleware would
  // otherwise intercept /guest/* paths and reject portal tokens.
  app.use('/v1/concierge/guest', conciergeGuestRouter);
  // [T3] Concierge board — the department is a revenue surface
  app.use('/v1/concierge', conciergeRouter);
  // [T6] Parking (auth'd)
  app.use('/v1/parking', parkingRouter);
  // [G1] Groups — room blocks, rooming list, master folio (auth'd)
  app.use('/v1/groups', groupsRouter);
  // [S&C] Sales & Catering — pipeline, clients, BEOs, catering catalogs (auth'd)
  app.use('/v1/sales-catering', salesCateringRouter);
  // [CRM] Guest 360, segments, follow-ups, corporate accounts (auth'd)
  app.use('/v1/crm', crmRouter);
  // [I1] Inventory — sellable room inventory (auth'd)
  app.use('/v1/inventory', inventoryRouter);
  // [T7] Meal plans — plans, restaurants, assignments, covers, posting log
  app.use('/v1/meal-plans', mealsRouter);
  // [SUPPORT] Staff Support Desk (auth'd)
  app.use('/v1/tickets', ticketsRouter);
  // [F8-02] Staff guest-requests lens (auth'd; task:read / task:update)
  app.use('/v1/guest-requests', guestRequestsStaffRouter);
  app.use('/v1/logbook', logbookRouter);
  app.use('/v1/keys', keysRouter);
  app.use('/v1/onboarding', onboardingRouter);
  app.use('/v1/chain-loyalty', chainLoyaltyRouter);
  app.use('/v1/tenant', tenantSettingsRouter);
  app.use('/v1/onboarding-progress', onboardingProgressRouter);
  // [AR] Accounts Receivable — corporate ledger (auth'd)
  app.use('/v1/ar', arRouter);
  // [MARKETING] marketing module (auth'd)
  app.use('/v1/marketing', marketingRouter);
  // [REPORTS] tenant-scoped reports — library, builder, scheduler, history
  app.use('/v1/accounting', accountingRouter);
  app.use('/v1/flags', flagsEvalRouter);
  app.use('/v1/reports', reportsRouter);
  app.use('/v1/upsell', upsellRouter);
  app.use('/v1/importers', importersRouter);
  app.use('/v1/bi', biRouter);

  // ─── Admin (legacy platform admin: KPIs, health, alerts, reports, jobs, billing) ───

  // ─── Phase 3: Queue Dashboard (protected) ───
  app.use('/admin/queues', ...queueDashboardMiddleware());
  app.use('/admin/feature-flags', featureFlagsRouter);

  app.use('/admin', adminJobsRouter);
  app.use('/admin', adminReportsRouter);
  app.use('/v1/admin/integrations', integrationsAdminRouter);
  app.use('/admin', adminRouter);
  app.use('/admin', backupsDrRouter);
  startBackupsDrSchedulers();
  app.use('/admin', adminHealthRouter);
  app.use('/admin', adminProfilerRouter);
  app.use('/admin', demoAccessAdminRouter);

  // ─── Error Handling ───
  app.use(sentryErrorHandler);
  app.use(errorHandler);

  // ─── Test mode: the app stays fully mounted for supertest, but listeners,
  // schedulers, signal handlers and worker wiring are skipped — importing
  // this module under vitest must never bind a port or register SIGTERM/SIGINT
  // handlers (that caused EADDRINUSE + "w.close is not a function" crashes).
  if (process.env.VITEST === 'true') {
    return;
  }

  // ─── Dead-letter handlers ───
  attachDeadLetterHandler('email');
  attachDeadLetterHandler('night-audit');
  attachDeadLetterHandler('billing');
  attachDeadLetterHandler('report');
  attachDeadLetterHandler('gdpr');
  // [PAYMENTS] payment side-effects (webhook → folio) retry into the DLQ too
  attachDeadLetterHandler('payments');
  // [DEPOSIT-AUTOMATION] reminder/expire jobs retry into the DLQ too
  attachDeadLetterHandler('payment-requests');
  // [A3] pre-arrival jobs retry into the DLQ too
  attachDeadLetterHandler('transactional-email');
  // [T1] task-rule evaluation jobs retry into the DLQ too
  attachDeadLetterHandler('tasks');
  // [T5] task push retries into the DLQ too
  attachDeadLetterHandler('task-push');
  // [G1] group cutoff release retries into the DLQ too
  attachDeadLetterHandler('groups');

  // [T7] meal posting retries into the DLQ too
  attachDeadLetterHandler('meals');
  // [SUPPORT] SLA scans retry into the DLQ too
  attachDeadLetterHandler('tickets');
  // [AR] dunning jobs retry into the DLQ too
  attachDeadLetterHandler('ar');
  void startNightAuditScheduler(); // cron-driven scheduled audits (node-cron, every minute)
  void startPaymentRequestScheduler(); // [DEPOSIT-AUTOMATION] reminders + expiry (every 5 min)
  void startTransactionalEmailScheduler(); // [A3] pre-arrival scan (every hour)
  void startTaskScheduler(); // [T1] rule scan + SLA flags (every min) · [T3] concierge generators (every 15 min)
  void startWakeUpDigestScheduler(); // [T3] 05:00 property-local wake-up digest
  void startTaskPushScheduler();
  void startFlightStatusScheduler();
  void startHousekeepingScheduler();
  startPopiaScheduler();
  void startGroupBillingScheduler(); // [T3+] group billing auto-send // [T2+] HK auto-status rules // [0.4] flight status hook // [T5] auto-push scan (every min)
  void startGroupsScheduler(); // [G1] cutoff release scan (every 30 min)
  void startInventoryCacheScheduler(); // [I1] nightly inventory cache refresh (03:40)
  void startOverbookingAlertScheduler(); // [I1] walk-plan alerts (08:00 + 14:00)
  void startMealPostingScheduler(); // [T7] meal auto-post scan (every 15 min)
  void startTicketScheduler(); // [SUPPORT] SLA breach scan + escalation (every 5 min)
  void startArScheduler(); // [AR] overdue dunning scan (every 6h)
  void startAbandonedDepositScheduler(); // [E2x] cancel web bookings whose deposit checkout was abandoned (hourly)
  void startDepositCaptureScheduler(); // [A1'] advance-deposit auto-capture from saved cards (daily 06:23)
  void startDlqAlertScheduler(); // [B3] notify tenants on unresolved dead-lettered jobs (hourly)
  void startReportsScheduler(); // [REPORTS] due scheduled reports (every min)
  void startTenantHealthScheduler(); // [PHASE1] tenant health snapshot (daily 05:00)
  void startDunningScheduler(); // [PHASE1] SaaS dunning day-0 (daily 06:05)
  void startTenantOpsDailyScheduler(); // [PHASE2] TenantOpsDaily rollup (daily 05:10)
  void startProfilerCollection({ snapshotFn: snapshotPgStatStatements }); // [PHASE2] lease-guarded

  // ─── Graceful Shutdown ───
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutdown received, closing server, workers, and queues');
    server.close();
    await Promise.allSettled(activeWorkers.map((w) => w.close()));
    await closeQueues();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  // ─── Real-time Layer ───
  // D2: socket.js verifies tokens standalone (common/socket-auth.ts) -
  // the auth.service -> prisma circular dependency is broken.
  createSocketServer(server);

  // ─── Start Server ───
  server.listen(PORT, () => {
    logger.info(
      {
        port: PORT,
        env: env.NODE_ENV,
        rateLimitEnabled: env.RATE_LIMIT_ENABLED,
        redisConnected: !!getRedisClient(),
        workersActive: activeWorkers.length,
      },
      `🚀 API server listening on port ${PORT}`
    );
  });
}

bootstrap().catch((err) => {
  logger.fatal(err, 'Failed to start server');
  process.exit(1);
});

export { app };

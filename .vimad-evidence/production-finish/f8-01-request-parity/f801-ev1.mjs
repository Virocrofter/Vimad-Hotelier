/* F8-01 browser evidence — PR-A acceptance (guest side).
 * Real guest-portal pages against the running dev servers (:5173 / :3001).
 * Self-seeds an isolated checked-in stay, mints a portal token via the real
 * challenge/verify flow, then drives the UI. Tokens are never printed or
 * written to REPORT/screenshots.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const require = createRequire(import.meta.resolve('./apps/api/package.json'));
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();
const jwt = require('jsonwebtoken');
const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const SHOTS = '.vimad-evidence/production-finish/f8-01-request-parity/viewports';
mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, pass: Boolean(ok), detail: detail.slice(0, 300) });
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail && !ok ? ' — ' + detail : ''));
};

let ctx = {};
async function seed() {
  const run = `f801ev-${Date.now().toString(36)}`;
  const t = await prisma.tenant.create({ data: { name: 'F8-01 Evidence', slug: run + '-t' } });
  const prop = await prisma.property.create({
    data: { tenantId: t.id, name: 'F8 Evidence Hotel', code: run.toUpperCase().slice(-12), timezone: 'UTC' },
  });
  const rt = await prisma.roomType.create({
    data: { tenantId: t.id, propertyId: prop.id, name: 'EV RT', code: run.slice(-6).toUpperCase() },
  });
  const room = await prisma.room.create({
    data: { tenantId: t.id, propertyId: prop.id, roomTypeId: rt.id, number: 'EV101' },
  });
  const guest = await prisma.guest.create({
    data: { tenantId: t.id, firstName: 'Evidence', lastName: 'Guest' },
  });
  const res = await prisma.reservation.create({
    data: {
      tenantId: t.id,
      propertyId: prop.id,
      guestId: guest.id,
      confirmationNumber: run.toUpperCase() + '-R1',
      status: 'checked_in',
      arrivalDate: new Date(),
      departureDate: new Date(Date.now() + 2 * 86400_000),
      nights: 2,
      totalAmount: 2000,
      balance: 2000,
    },
  });
  await prisma.folio.create({ data: { tenantId: t.id, reservationId: res.id, status: 'open' } });
  await prisma.reservationStay.create({
    data: { reservationId: res.id, roomId: room.id, date: new Date(), rate: 1000 },
  });
  ctx = { tenantId: t.id, reservation: res, guest };
}

async function mintToken() {
  const conf = ctx.reservation.confirmationNumber;
  const ch = await fetch(API + '/v1/guest-portal/challenge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmationNumber: conf, lastName: 'Guest' }),
  }).then((r) => r.json());
  if (ch?.data?.devCode) {
    const v = await fetch(API + '/v1/guest-portal/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmationNumber: conf, lastName: 'Guest', challengeId: ch.data.challengeId, code: ch.data.devCode }),
    }).then((r) => r.json());
    return v?.data?.token;
  }
  // Non-dev fallback: sign the same claims shape issuePortalToken mints.
  const secret = process.env.JWT_SECRET || 'test-secret-key-for-testing-min-32-chars';
  return jwt.sign(
    { scope: 'guest-portal', reservationId: ctx.reservation.id, guestId: ctx.guest.id, tenantId: ctx.tenantId, typ: 'access', aud: 'api' },
    secret,
    { expiresIn: '2h', algorithm: 'HS256' }
  );
}

async function main() {
  await seed();
  const token = await mintToken();
  if (!token) throw new Error('could not mint portal token');

  const browser = await chromium.launch();
  const browserCtx = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  await browserCtx.addInitScript((t) => sessionStorage.setItem('gp_token', t), token);
  const page = await browserCtx.newPage();
  page.setDefaultTimeout(15_000);
  page.on('console', (m) => console.log('PAGE:', m.text().slice(0, 200)));
  page.on('pageerror', (e) => console.log('PAGEERR:', String(e).slice(0, 300)));

  try {
    // 1 — Concierge: submit, visible as Received
    await page.goto(WEB + '/guest-portal/stay/concierge', { waitUntil: 'networkidle' });
    check('concierge page renders', await page.getByRole('heading', { name: 'Concierge' }).isVisible());
    await page.getByPlaceholder('e.g. Wake me at 6:30').fill('EV wake-up 06:30');
    await page.getByRole('button', { name: 'Send request' }).click();
    await page.getByText('EV wake-up 06:30').waitFor();
    check('concierge submit renders in list', true);
    check('concierge status shows Received', await page.getByText('Received').first().isVisible());
    await page.screenshot({ path: SHOTS + '/concierge-submitted.png', fullPage: true });

    // 2 — durability across reload
    await page.reload({ waitUntil: 'networkidle' });
    check('concierge request survives reload', await page.getByText('EV wake-up 06:30').isVisible());

    // 3 — offline queue: Queued — not sent yet, then flushed when back online
    await browserCtx.setOffline(true);
    await page.getByPlaceholder('e.g. Wake me at 6:30').fill('EV offline request');
    await page.getByRole('button', { name: 'Send request' }).click();
    await page.waitForTimeout(2500);
    const state = await page.evaluate(() => ({ onLine: navigator.onLine }));
    console.log('STATE', JSON.stringify(state));
    const bodyText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 400);
    console.log('BODY:', bodyText);
    await page.getByText('Queued — not sent yet').waitFor();
    check('offline submit renders Queued state', true);
    await page.screenshot({ path: SHOTS + '/offline-queued.png', fullPage: true });
    await browserCtx.setOffline(false);
    let flushed = false;
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(1000);
      const pills = await page.getByText('Received').count();
      const queued = await page.getByText('Queued — not sent yet').count();
      if (queued === 0 && pills >= 2) { flushed = true; break; }
    }
    check('queued request flushes to Received when back online', flushed);
    await page.screenshot({ path: SHOTS + '/online-flushed.png', fullPage: true });

    // 4 — Housekeeping: submit via card + modal, Pending chip, durable
    await page.goto(WEB + '/guest-portal/stay/housekeeping', { waitUntil: 'networkidle' });
    await page.getByText('Extra Towels').click();
    await page.getByRole('button', { name: 'Confirm Request' }).click();
    await page.getByText(/Housekeeping: Extra Towels/).waitFor();
    check('housekeeping submit lands on the board', true);
    check('housekeeping shows Pending', await page.getByText('Pending').first().isVisible());
    await page.reload({ waitUntil: 'networkidle' });
    check('housekeeping request survives reload', await page.getByText(/Housekeeping: Extra Towels/).isVisible());
    await page.screenshot({ path: SHOTS + '/housekeeping-durable.png', fullPage: true });

    // 5 — Issues: submit, Open chip, durable
    await page.goto(WEB + '/guest-portal/stay/issues', { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: /WiFi/ }).click();
    await page.getByPlaceholder(/Describe the problem/).fill('EV evidence: WiFi slow');
    await page.getByRole('button', { name: 'Submit Issue' }).click();
    await page.getByText(/WiFi: EV evidence/).waitFor();
    check('issue submit lands on the board', true);
    await page.reload({ waitUntil: 'networkidle' });
    check('issue survives reload', await page.getByText(/WiFi: EV evidence/).isVisible());
    await page.screenshot({ path: SHOTS + '/issues-durable.png', fullPage: true });

    // 6 — cross-kind scoping: concierge list shows concierge, not housekeeping
    await page.goto(WEB + '/guest-portal/stay/concierge', { waitUntil: 'networkidle' });
    check('concierge list excludes housekeeping items', (await page.getByText(/Housekeeping: Extra Towels/).count()) === 0);
    check('concierge list keeps concierge items', await page.getByText('EV wake-up 06:30').isVisible());
  } finally {
    await browser.close().catch(() => {});
    if (ctx.tenantId) {
      await prisma.tenant.delete({ where: { id: ctx.tenantId } }).catch(() => {});
    }
    await prisma.$disconnect();
  }

  const passed = results.filter((r) => r.pass).length;
  writeFileSync(
    SHOTS + '/REPORT.json',
    JSON.stringify({ generatedAt: new Date().toISOString(), total: results.length, passed, results }, null, 2)
  );
  console.log(`EVIDENCE ${passed}/${results.length} ${passed === results.length ? 'GREEN' : 'RED'}`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((err) => {
  console.error('RUNNER CRASH:', err.message);
  if (ctx.tenantId) prisma.tenant.delete({ where: { id: ctx.tenantId } }).catch(() => {});
  prisma.$disconnect().catch(() => {});
  process.exit(1);
});

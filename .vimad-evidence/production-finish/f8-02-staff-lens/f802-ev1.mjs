/* F8-02 browser evidence — staff Guest requests lens.
 * Real staff + guest-portal pages against the running dev servers (:5173 / :3001).
 * Self-seeds an isolated checked-in stay + a staff user (Owner-permissioned via
 * the global Owner role, exactly what /auth/register mints), drives the whole
 * lifecycle: guest submits concierge request -> staff lens lists it -> assign ->
 * ack -> guest sees in_progress -> complete -> guest notification centre shows
 * the completion. Tokens are never printed or written to REPORT/screenshots.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const require = createRequire(import.meta.resolve('./apps/api/package.json'));
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const prisma = new PrismaClient();
const API = 'http://localhost:3001';
const WEB = 'http://localhost:5173';
const SHOTS = '.vimad-evidence/production-finish/f8-02-staff-lens/viewports';
mkdirSync(SHOTS, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, pass: Boolean(ok), detail: detail.slice(0, 300) });
  console.log((ok ? 'PASS' : 'FAIL') + ' ' + name + (detail && !ok ? ' — ' + detail : ''));
};

let ctx = {};
async function seed() {
  const run = `f802ev-${Date.now().toString(36)}`;
  const t = await prisma.tenant.create({ data: { name: 'F8-02 Evidence', slug: run + '-t' } });
  const prop = await prisma.property.create({
    data: { tenantId: t.id, name: 'F8-02 Evidence Hotel', code: run.toUpperCase().slice(-12), timezone: 'UTC' },
  });
  const rt = await prisma.roomType.create({
    data: { tenantId: t.id, propertyId: prop.id, name: 'EV RT', code: run.slice(-6).toUpperCase() },
  });
  await prisma.room.create({
    data: { tenantId: t.id, propertyId: prop.id, roomTypeId: rt.id, number: 'EV201' },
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
  const staffUser = await prisma.user.create({
    data: {
      tenantId: t.id,
      email: `${run}@ev.test`,
      passwordHash: await bcrypt.hash('EvidencePass123!', 10),
      firstName: 'Evidence',
      lastName: 'Staff',
      role: 'staff',
      status: 'active',
    },
  });
  const ownerRole = await prisma.role.findFirst({ where: { name: 'Owner', tenantId: null } });
  if (ownerRole) {
    await prisma.roleAssignment.create({
      data: { userId: staffUser.id, roleId: ownerRole.id, assignedBy: staffUser.id },
    });
  }
  ctx = { tenantId: t.id, tenantSlug: t.slug, reservation: res, guest, staffEmail: staffUser.email };
}

async function staffLogin() {
  const r = await fetch(API + '/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantSlug: ctx.tenantSlug, email: ctx.staffEmail, password: 'EvidencePass123!' }),
  });
  const body = await r.json();
  const token = body?.data?.token ?? body?.token;
  if (!token) throw new Error('staff login failed: ' + JSON.stringify(body).slice(0, 200));
  return { token, refreshToken: body?.data?.refreshToken ?? body?.refreshToken ?? '' };
}

async function mintGuestToken() {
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
  return null;
}

async function cleanup() {
  const t = ctx.tenantId;
  if (!t) return;
  const steps = [
    () => prisma.task.deleteMany({ where: { tenantId: t } }),
    () => prisma.guestRequestNote.deleteMany({ where: { tenantId: t } }),
    () => prisma.guestRequestClaim.deleteMany({ where: { tenantId: t } }),
    () => prisma.ticketMessage.deleteMany({ where: { ticket: { tenantId: t } } }),
    () => prisma.ticket.deleteMany({ where: { tenantId: t } }),
    () => prisma.housekeepingTask.deleteMany({ where: { tenantId: t } }),
    () => prisma.conciergeItem.deleteMany({ where: { tenantId: t } }),
    () => prisma.notification.deleteMany({ where: { tenantId: t } }),
    () => prisma.reservationStay.deleteMany({ where: { reservation: { tenantId: t } } }),
    () => prisma.folio.deleteMany({ where: { tenantId: t } }),
    () => prisma.reservation.deleteMany({ where: { tenantId: t } }),
    () => prisma.guest.deleteMany({ where: { tenantId: t } }),
    () => prisma.user.deleteMany({ where: { tenantId: t } }),
    () => prisma.room.deleteMany({ where: { tenantId: t } }),
    () => prisma.roomType.deleteMany({ where: { tenantId: t } }),
    () => prisma.property.deleteMany({ where: { tenantId: t } }),
  ];
  for (const step of steps) {
    try {
      await step();
    } catch (e) {
      console.log('CLEANUP SKIP:', String(e?.message ?? e).slice(0, 120));
    }
  }
  try {
    await prisma.tenant.delete({ where: { id: t } });
    console.log('CLEANUP_OK');
  } catch (e) {
    console.log('CLEANUP TENANT DELETE FAILED (rows orphaned):', String(e?.message ?? e).slice(0, 200));
    try {
      const leftovers = {
        auditLog: await prisma.auditLog.count({ where: { tenantId: t } }),
        task: await prisma.task.count({ where: { tenantId: t } }).catch(() => -1),
        claims: await prisma.guestRequestClaim.count({ where: { tenantId: t } }),
        items: await prisma.conciergeItem.count({ where: { tenantId: t } }),
        notifs: await prisma.notification.count({ where: { tenantId: t } }),
      };
      console.log('LEFTOVERS', JSON.stringify(leftovers));
    } catch {}
  }
}

async function main() {
  await seed();
  const guestToken = await mintGuestToken();
  if (!guestToken) throw new Error('could not mint portal token');
  const staff = await staffLogin();

  const browser = await chromium.launch();

  const guestCtx = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  await guestCtx.addInitScript((tk) => sessionStorage.setItem('gp_token', tk), guestToken);
  const guestPage = await guestCtx.newPage();
  guestPage.setDefaultTimeout(15_000);

  const staffCtx = await browser.newContext({ viewport: { width: 1440, height: 1600 } });
  await staffCtx.addInitScript(
    ({ token, refreshToken, email }) => {
      localStorage.setItem('vimad_access_token', token);
      if (refreshToken) localStorage.setItem('vimad_refresh_token', refreshToken);
      localStorage.setItem(
        'auth-storage',
        JSON.stringify({
          state: {
            user: { id: 'evidence-staff', email, role: 'staff', tenantId: 'unknown' },
            token,
            refreshToken: refreshToken ?? null,
            isAuthenticated: true,
            permissions: [],
          },
          version: 0,
        })
      );
    },
    { token: staff.token, refreshToken: staff.refreshToken, email: ctx.staffEmail }
  );
  const staffPage = await staffCtx.newPage();
  staffPage.setDefaultTimeout(15_000);
  staffPage.on('pageerror', (e) => console.log('STAFF PAGEERR:', String(e).slice(0, 300)));

  try {
    // 1 — guest submits a concierge request through the real portal UI
    await guestPage.goto(WEB + '/guest-portal/stay/concierge', { waitUntil: 'networkidle' });
    await guestPage.getByPlaceholder('e.g. Wake me at 6:30').fill('EV802 late checkout');
    await guestPage.getByRole('button', { name: 'Send request' }).click();
    await guestPage.getByText('EV802 late checkout').waitFor();
    check('guest concierge submit lands on portal list', true);

    // 2 — staff lens lists the request
    await staffPage.goto(WEB + '/app/tasks', { waitUntil: 'networkidle' });
    await staffPage.getByRole('tab', { name: 'Guest requests' }).click();
    await staffPage.getByText('EV802 late checkout').waitFor();
    check('staff lens lists guest submission', true);
    check('lens shows concierge kind badge', await staffPage.locator('tr', { hasText: 'EV802 late checkout' }).getByText('Concierge').isVisible());
    check('lens shows guest name', await staffPage.getByText('Evidence Guest').first().isVisible());
    await staffPage.screenshot({ path: SHOTS + '/staff-lens-listed.png', fullPage: true });

    // 3 — inspector opens, assign via staff picker (if picker has members)
    await staffPage.locator('tr', { hasText: 'EV802 late checkout' }).first().click();
    await staffPage.waitForTimeout(1000);
    console.log('BODY_AFTER_CLICK:', (await staffPage.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 700));
    await staffPage.screenshot({ path: SHOTS + '/drawer-debug.png', fullPage: true });
    await staffPage.getByText('Assign to staff').waitFor();
    await staffPage.screenshot({ path: SHOTS + '/staff-drawer.png', fullPage: true });
    let assigned = false;
    try {
      await staffPage.getByText('Select staff…').click();
      const opt = staffPage.getByText('Evidence Staff', { exact: true });
      await opt.waitFor({ timeout: 4000 });
      check('assign picker offers staff members', true);
      await opt.click();
      await staffPage.getByRole('button', { name: 'Assign' }).click();
      await staffPage.getByText(/Request assigned/).first().waitFor();
      assigned = true;
    } catch (e) {
      check('assign picker offers staff members', false, String(e).slice(0, 160));
      await staffPage.keyboard.press('Escape').catch(() => {});
      await staffPage
        .locator('tr', { hasText: 'EV802 late checkout' })
        .first()
        .click()
        .catch(() => {});
    }
    console.log('ASSIGNED', assigned);

    // 4 — ack flips canonical status; guest sees it live
    await staffPage.getByRole('button', { name: 'Acknowledge' }).click();
    await staffPage.getByText(/Request acked/).waitFor();
    check('acknowledge dispatches to canonical writer', true);
    await staffPage.screenshot({ path: SHOTS + '/staff-acked.png', fullPage: true });

    await guestPage.reload({ waitUntil: 'networkidle' });
    let guestSeesProgress = true;
    try {
      await guestPage.getByText('In progress').first().waitFor({ timeout: 5000 });
    } catch {
      guestSeesProgress = false;
    }
    check('guest sees In progress after staff ack', guestSeesProgress);
    await guestPage.screenshot({ path: SHOTS + '/guest-in-progress.png', fullPage: true });

    // 5 — complete mints a guest notification
    await staffPage.getByRole('button', { name: 'Complete' }).click();
    let done = false;
    let doneItem = null;
    for (let i = 0; i < 20; i++) {
      await staffPage.waitForTimeout(400);
      doneItem = await prisma.conciergeItem.findFirst({
        where: { tenantId: ctx.tenantId, title: 'EV802 late checkout' },
      });
      if (doneItem?.status === 'done') { done = true; break; }
    }
    check('complete dispatches to canonical writer', done, 'item=' + JSON.stringify(doneItem ?? {}).slice(0, 140));
    if (!done) {
      console.log('COMPLETE_DBG:', (await staffPage.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 500));
    }
    await staffPage.screenshot({ path: SHOTS + '/staff-completed.png', fullPage: true });

    const notif = await fetch(API + '/v1/guest-portal/comms/notifications/' + guestToken).then((r) => r.json());
    const rows = notif?.data?.notifications ?? notif?.notifications ?? notif?.data ?? (Array.isArray(notif) ? notif : []);
    const hit = Array.isArray(rows)
      ? rows.find((n) => n.type === 'guest_request' && /completed/i.test(n.title ?? ''))
      : null;
    check('guest notification minted on complete', Boolean(hit), JSON.stringify(rows).slice(0, 160));

    let notifUi = false;
    for (const url of ['/guest-portal/stay', '/guest-portal/messages/notifications']) {
      try {
        await guestPage.goto(WEB + url, { waitUntil: 'networkidle' });
        await guestPage.getByText(/completed/i).first().waitFor({ timeout: 6000 });
        notifUi = true;
        break;
      } catch {}
    }
    if (!notifUi) {
      console.log('NOTIF_UI_DBG:', (await guestPage.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 500));
    }
    check('notification visible in guest notification centre', notifUi);
    await guestPage.screenshot({ path: SHOTS + '/guest-notification.png', fullPage: true });
  } finally {
    await browser.close().catch(() => {});
    await cleanup();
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
  cleanup()
    .then(() => prisma.$disconnect())
    .finally(() => process.exit(1));
});

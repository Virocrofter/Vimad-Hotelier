import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

test('diagnose palette row model', async ({ page }) => {
  const email = process.env.PLAYWRIGHT_STAFF_EMAIL ?? '';
  const password = process.env.PLAYWRIGHT_STAFF_PASSWORD ?? '';
  if (!email || !password)
    throw new Error('Set PLAYWRIGHT_STAFF_EMAIL and PLAYWRIGHT_STAFF_PASSWORD');

  await page.goto('/auth/login');
  await page
    .locator('input[type="email"]')
    .first()
    .waitFor({ state: 'visible', timeout: 10000 })
    .catch(() => console.log('EMAIL INPUT NEVER APPEARED'));
  const inputs = await page.locator('input').evaluateAll((els) =>
    els.map((e) => ({
      type: (e as HTMLInputElement).type,
      name: (e as HTMLInputElement).name,
      placeholder: e.getAttribute('placeholder'),
      aria: e.getAttribute('aria-label'),
    }))
  );
  console.log('LOGIN INPUTS ' + JSON.stringify(inputs));

  const emailInput = page.locator('input[type="email"]').first();
  const passInput = page.locator('input[type="password"]').first();
  await emailInput.fill(email);
  await passInput.fill(password);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15000 }),
    page.keyboard.press('Enter'),
  ]).catch(async () => {
    await page.locator('button[type="submit"]').first().click();
    await page.waitForURL((u) => !u.pathname.includes('/auth/login'), { timeout: 15000 });
  });

  const search = page.getByLabel(/Search \(Cmd\+K\)/i);
  await expect(search).toBeVisible({ timeout: 15000 });
  console.log('LOGGED IN');

  await page.keyboard.press('Control+k');
  const paletteInput = page.locator('[role="dialog"] input, [role="combobox"] input').first();
  await expect(paletteInput).toBeVisible({ timeout: 10000 });
  await paletteInput.fill('a');
  await page.waitForTimeout(800);

  const rows = page.locator('[data-active], [aria-selected]');
  const count = await rows.count();
  console.log('ROW COUNT ' + count);
  for (let i = 0; i < Math.min(count, 5); i++) {
    console.log(
      'ROW ' +
        i +
        ' ' +
        JSON.stringify(
          await rows.nth(i).evaluate((e) => ({
            text: (e.textContent ?? '').slice(0, 60),
            active: e.getAttribute('data-active'),
            selected: e.getAttribute('aria-selected'),
          }))
        )
    );
  }

  for (let step = 0; step < 3; step++) {
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(150);
    const active = await page
      .locator('[data-active="true"]')
      .first()
      .evaluate((e) => (e.textContent ?? '').slice(0, 60))
      .catch(() => 'NONE');
    console.log('AFTER ARROW ' + (step + 1) + ' ACTIVE=' + active);
  }

  await page.keyboard.press('Escape');
  await expect(paletteInput)
    .toBeHidden({ timeout: 5000 })
    .catch(() => console.log('ESCAPE DID NOT CLOSE'));
  console.log('DIAG DONE');
});

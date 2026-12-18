let chromium;
try { ({ chromium } = await import('playwright')); } catch { ({ chromium } = await import('@playwright/test')); }
const b = await chromium.launch();
const p = await b.newPage();
const respP = p.waitForResponse((r) => r.url().includes('/auth') && r.request().method() === 'POST', { timeout: 15000 }).catch(() => null);
await p.goto('http://localhost:5173/auth/login', { waitUntil: 'networkidle' });
await p.fill('#tenantSlug', process.env.CAPTURE_TENANT || 'demo');
await p.fill('#email', 'owner@demo.com');
await p.fill('#password', 'owner123');
await p.click('button[type="submit"]');
const r = await respP;
if (r) { const t = await r.text().catch(() => ''); console.log('POST', r.status(), r.url(), t.slice(0, 200)); }
else console.log('NO POST response — API unreachable');
await p.waitForTimeout(1500);
const err = await p.locator('.auth-form__error').textContent().catch(() => '(no banner)');
console.log('banner:', err.trim(), '| url now:', p.url());
await b.close();

import fs from 'node:fs';
import jwt from 'jsonwebtoken';

for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] = m[2];
}
const { PrismaClient } = await import('@prisma/client');
const p = new PrismaClient();
const B = 'http://localhost:3001';
const u = (await p.$queryRawUnsafe(`SELECT id, email, "tenantId" FROM users WHERE lower(email)=lower($1) LIMIT 1`, 'efeohise@gmail.com'))[0];
const mk = (role) => jwt.sign({ userId: u.id, tenantId: u.tenantId, email: u.email, role }, process.env.JWT_SECRET, { expiresIn: '10m' });
const founder = { Authorization: 'Bearer ' + mk('FOUNDER') };
const admin = { Authorization: 'Bearer ' + mk('owner') };
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (extra ? '  | ' + extra : '')); };

// 1. Generate traffic: 60 mixed requests across profiler + tenant endpoints
const routes = ['/admin/profiler/summary', '/admin/profiler/endpoints-window?range=1', '/admin/profiler/tenants', '/admin/profiler/collector-health', '/admin/profiler/runtime'];
let fired = 0;
for (let i = 0; i < 60; i++) {
  const r = routes[i % routes.length];
  const res = await fetch(B + r, { headers: admin }).catch(() => null);
  if (res) fired++;
}
check('traffic generated (60 requests fired)', fired >= 55, fired + '/60 got responses');

// 2. Wait out the flush cadence (samples 10s, buckets 30s)
console.log('waiting 40s for flush cadence...');
await new Promise((r) => setTimeout(r, 40_000));

// 3. Buffer counters via collector-health
const ch = await (await fetch(B + '/admin/profiler/collector-health', { headers: admin })).json();
const buf = ch.data?.buffer ?? {};
check('samples accepted > 0', (buf.accepted ?? 0) > 0, 'accepted=' + buf.accepted);
check('samples persisted > 0', (buf.persisted ?? 0) > 0, 'persisted=' + buf.persisted);
check('no overflow drops', (buf.droppedOverflow ?? 0) === 0, 'overflow=' + buf.droppedOverflow);
check('instances heartbeating', (ch.data?.instances ?? []).some((i) => i.alive !== false), (ch.data?.instances ?? []).length + ' instance rows');
check('collector runs recorded', (ch.data?.runs ?? []).length > 0, (ch.data?.runs ?? []).length + ' run types');

// 4. Persisted rows
const s = (await p.$queryRawUnsafe(`SELECT count(*)::int n FROM "profiler_request_samples"`))[0].n;
const b = (await p.$queryRawUnsafe(`SELECT count(*)::int n FROM "profiler_metric_buckets"`))[0].n;
check('profiler_request_samples populated', s > 0, s + ' rows');
check('profiler_metric_buckets populated', b > 0, b + ' rows');

// 5. Behavioral shape: endpoints-window percentiles come from merged distributions
const ew = await (await fetch(B + '/admin/profiler/endpoints-window?range=1', { headers: admin })).json();
const eps = ew.data?.endpoints ?? [];
check('endpoints-window returns rows', eps.length > 0, eps.length + ' routes');
const badPct = eps.find((e) => e.p50 != null && e.p95 != null && e.p50 > e.p95);
check('percentile ordering sane (p50 <= p95)', !badPct, badPct ? 'violated at ' + badPct.route : 'ok');
check('every endpoint carries workload + requests', eps.every((e) => e.workload && e.requests >= 0));

// 6. Traces round-trip: pick a sample, lookup by requestId
const tr = await (await fetch(B + '/admin/profiler/traces?limit=10', { headers: admin })).json();
const traceList = tr.data?.traces ?? [];
check('recent traces listed', traceList.length > 0, traceList.length + ' traces');
if (traceList.length) {
  const t = await (await fetch(B + '/admin/profiler/traces/lookup?id=' + encodeURIComponent(traceList[0].traceId), { headers: admin })).json();
  check('trace lookup returns request + spans', !!(t.data?.request && Array.isArray(t.data?.spans)), (t.data?.spans?.length ?? 0) + ' spans');
  check('trace flagged partial', t.data?.partial === true);
}

// 7. Explain contract: owner rejected, founder gets non-executing plan
const q = 'SELECT id FROM tenants LIMIT 5';
const rOwner = await fetch(B + '/admin/profiler/explain', { method: 'POST', headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) });
check('explain rejects non-founder', rOwner.status === 403, 'status=' + rOwner.status);
const rFounder = await fetch(B + '/admin/profiler/explain', { method: 'POST', headers: { ...founder, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) });
const ex = await rFounder.json().catch(() => null);
check('founder explain returns non-executing plan', rFounder.status === 200 && ex?.data?.nonExecuting === true, 'status=' + rFounder.status);
const rBad = await fetch(B + '/admin/profiler/explain', { method: 'POST', headers: { ...founder, 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'DROP TABLE tenants' }) });
check('explain rejects DDL', rBad.status === 400 || rBad.status === 422 || rBad.status === 500, 'status=' + rBad.status);

// 8. Alert rules seeded + evaluation ran (or skipped on low samples)
const rules = await (await fetch(B + '/admin/profiler/alert-rules', { headers: admin })).json();
check('3 seeded SLO rules present', (rules.data?.length ?? 0) === 3, (rules.data?.length ?? 0) + ' rules');
const evalRun = (ch.data?.runs ?? []).find((r) => r.collector === 'alert-evaluation');
check('alert evaluation ran under lease', !!evalRun, evalRun ? evalRun.status + ' x' + evalRun.runs : 'no run yet (needs 5 min uptime)');

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);

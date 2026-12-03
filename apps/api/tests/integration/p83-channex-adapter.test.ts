/* P83 — Batch-8: Channex adapter (first real provider behind the marketplace).
 * test() pings the property with the stored key (ok/failed recorded with the
 * provider message); sync() reconciles Channex room-type/rate-plan counts
 * against this tenant and never reports success when nothing is mapped.
 * The Channex boundary is stubbed at global fetch.
 */
import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';

const prisma: any = new PrismaClient();
const runId = Date.now().toString(36);
let app: any;
let agent: any;
let installId = '';

function stubChannex(handler: (url: string, init: any) => any) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: any, init: any) => {
      const out = handler(String(url), init ?? {});
      return { ok: out.ok, status: out.status, json: async () => out.body };
    })
  );
}

beforeAll(async () => {
  const mod: any = await import('../helpers/server.js');
  app = mod.buildTestApp?.() ?? mod.app;
  agent = await mod.registerTestAgent(app);
  const r = await request(app)
    .post('/v1/admin/integrations/connect')
    .set({ Authorization: 'Bearer ' + agent.token })
    .send({
      provider: 'channex',
      credentials: { apiKey: 'cxk_test_' + runId },
      config: { propertyId: 'prop-' + runId, baseUrl: 'https://staging.example' },
    });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  installId = r.body.data.id;
  console.log('P83 install', installId);
}, 90000);

afterEach(() => vi.unstubAllGlobals());

describe('P83 channex adapter', () => {
  it('S1: test() pings the property — ok on readable property, failed with the provider message otherwise', async () => {
    stubChannex((url) => {
      if (url.includes('/properties/')) {
        return {
          ok: true,
          status: 200,
          body: { data: { id: 'prop-x', attributes: { name: 'Vimad Demo' } } },
        };
      }
      return { ok: false, status: 404, body: { message: 'not found' } };
    });
    const ok = await request(app)
      .post('/v1/admin/integrations/test')
      .set({ Authorization: 'Bearer ' + agent.token })
      .send({ id: installId });
    expect(ok.status).toBe(200);
    expect(ok.body.data.lastSyncStatus).toBe('ok');
    expect(ok.body.data.lastSyncError).toBeNull();

    stubChannex(() => ({
      ok: false,
      status: 401,
      body: { error: { message: 'Invalid API key' } },
    }));
    const bad = await request(app)
      .post('/v1/admin/integrations/test')
      .set({ Authorization: 'Bearer ' + agent.token })
      .send({ id: installId });
    expect(bad.body.data.lastSyncStatus).toBe('failed');
    expect(bad.body.data.lastSyncError).toContain('Invalid API key');
    console.log('P83 S1 OK — real ping, honest failure');
  }, 60000);

  it('S2: sync() reconciles mappings and refuses to call an empty property a success', async () => {
    stubChannex((url) => {
      if (url.includes('/properties/'))
        return { ok: true, status: 200, body: { data: { id: 'p', attributes: { name: 'Demo' } } } };
      if (url.includes('/room_types')) return { ok: true, status: 200, body: { data: [] } }; // nothing mapped yet
      if (url.includes('/rate_plans')) return { ok: true, status: 200, body: { data: [] } };
      return { ok: false, status: 404, body: {} };
    });
    const r = await request(app)
      .post('/v1/admin/integrations/sync')
      .set({ Authorization: 'Bearer ' + agent.token })
      .send({ id: installId });
    expect(r.status).toBe(200);
    expect(r.body.data.lastSyncStatus).toBe('ok');
    expect(r.body.data.lastSyncError).toContain('no room types');
    expect(r.body.data.reconciliation.channexRoomTypes).toBe(0);

    stubChannex((url) => {
      if (url.includes('/properties/'))
        return { ok: true, status: 200, body: { data: { id: 'p', attributes: { name: 'Demo' } } } };
      if (url.includes('/room_types'))
        return {
          ok: true,
          status: 200,
          body: { data: [{ id: 'rt1', attributes: { name: 'Standard' } }] },
        };
      if (url.includes('/rate_plans'))
        return {
          ok: true,
          status: 200,
          body: { data: [{ id: 'rp1', attributes: { name: 'Rack' } }] },
        };
      return { ok: false, status: 404, body: {} };
    });
    const r2 = await request(app)
      .post('/v1/admin/integrations/sync')
      .set({ Authorization: 'Bearer ' + agent.token })
      .send({ id: installId });
    expect(r2.body.data.lastSyncError).toBeNull();
    expect(r2.body.data.reconciliation).toMatchObject({ channexRoomTypes: 1, channexRatePlans: 1 });
    console.log('P83 S2 OK — reconciliation honest');
  }, 60000);

  it('S3: a 200 HTML page can never impersonate a successful ping', async () => {
    stubChannex(() => ({ ok: true, status: 200, body: {} }));
    const r = await request(app)
      .post('/v1/admin/integrations/test')
      .set({ Authorization: 'Bearer ' + agent.token })
      .send({ id: installId });
    expect(r.body.data.lastSyncStatus).toBe('failed');
    expect(r.body.data.lastSyncError).toBeTruthy();
    console.log('P83 S3 OK — HTML 200 rejected');
  }, 60000);
});

afterAll(async () => {
  await prisma.$disconnect();
});

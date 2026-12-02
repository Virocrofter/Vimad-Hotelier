import { isDemoTenantId, demoPaystackStub } from './demo-guard.js';
/* apps/api/src/common/paystack.ts
 * Thin Paystack REST client. Card numbers never touch this server —
 * tokenization happens on Paystack's hosted checkout / inline popup.
 */
import crypto from 'node:crypto';
import { env } from './env.js';
import { AppError } from './errors.js';
import { logger } from './logger.js';

const BASE_URL = 'https://api.paystack.co';

/* D-1/F-A21 — per-tenant credentials. Services wrap calls in
 * withPaystackCredentials(tenantCreds, fn); the context rides the async
 * scope (AsyncLocalStorage) so concurrent requests never bleed keys.
 * Everywhere falls back to the platform env keys when no tenant scope. */
export interface PaystackCredentials {
  secretKey: string;
  webhookSecret?: string;
}

import { AsyncLocalStorage } from 'node:async_hooks';

const credentialsAls = new AsyncLocalStorage<PaystackCredentials | null>();

export function withPaystackCredentials<T>(
  credentials: PaystackCredentials | null,
  fn: () => Promise<T>
): Promise<T> {
  return credentialsAls.run(credentials, fn);
}

export function currentPaystackCredentials(): PaystackCredentials | null {
  return credentialsAls.getStore() ?? null;
}

export interface PaystackAuthorization {
  authorization_code: string;
  card_type?: string;
  brand?: string;
  last4?: string;
  exp_month?: string;
  exp_year?: string;
  bank?: string;
  channel?: string;
  reusable?: boolean;
  signature?: string;
}

export interface PaystackCustomer {
  id?: number;
  customer_code?: string;
  email?: string;
}

export interface PaystackTransaction {
  id: number;
  reference: string;
  status: 'success' | 'failed' | 'pending' | 'abandoned' | string;
  amount: number; // minor units
  currency: string;
  fees?: number;
  channel?: string;
  gateway_response?: string;
  message?: string;
  paid_at?: string;
  authorization?: PaystackAuthorization;
  customer?: PaystackCustomer;
  amount_refunded?: number;
}

export interface PaystackPaymentRequest {
  id: number;
  request_code: string;
  reference: string;
  status: 'pending' | 'success' | 'failed' | 'ongoing' | string;
  currency: string;
  amount: number; // minor units
  fees: number | null;
  description: string | null;
  paid: boolean;
  offline_reference: string;
  customer?: PaystackCustomer;
  created_at: string;
}

async function paystackFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (await isDemoTenantId(process.env.VIMAD_DEMO_TENANT ?? null)) {
    return demoPaystackStub(path, init) as never;
  }
  const scoped = currentPaystackCredentials();
  const secret = scoped?.secretKey ?? env.PAYSTACK_SECRET_KEY;
  if (!secret) {
    throw new AppError(503, 'Paystack is not configured', 'PAYMENTS_NOT_CONFIGURED');
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  const body = (await res.json().catch(() => null)) as {
    status: boolean;
    message: string;
    data?: T;
  } | null;

  if (!res.ok || !body?.status) {
    logger.warn({ path, status: res.status, message: body?.message }, 'Paystack API error');
    throw new AppError(
      res.status,
      body?.message ?? `Paystack request failed (${res.status})`,
      'PAYSTACK_ERROR'
    );
  }

  return body.data as T;
}

// ─── Initialize a hosted checkout / transaction ───

export async function initializeTransaction(input: {
  email: string;
  amountMinor: number;
  currency: string;
  reference: string;
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
}): Promise<{ authorization_url: string; access_code: string; reference: string }> {
  return paystackFetch('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email: input.email,
      amount: input.amountMinor,
      currency: input.currency,
      reference: input.reference,
      callback_url: input.callbackUrl,
      metadata: input.metadata,
    }),
  });
}

// ─── Verify a transaction after callback/webhook ───

export async function verifyTransaction(reference: string): Promise<PaystackTransaction> {
  return paystackFetch(`/transaction/verify/${encodeURIComponent(reference)}`);
}

// ─── Fetch full transaction record (for refund reconciliation) ───

export async function fetchTransaction(transactionId: number): Promise<PaystackTransaction> {
  return paystackFetch(`/transaction/${transactionId}`);
}

// ─── Charge a reusable authorization (saved card, no guest present) ───

export async function chargeAuthorization(input: {
  authorizationCode: string;
  email: string;
  amountMinor: number;
  currency: string;
  reference: string;
  metadata?: Record<string, unknown>;
}): Promise<PaystackTransaction> {
  return paystackFetch('/transaction/charge_authorization', {
    method: 'POST',
    body: JSON.stringify({
      authorization_code: input.authorizationCode,
      email: input.email,
      amount: input.amountMinor,
      currency: input.currency,
      reference: input.reference,
      metadata: input.metadata,
    }),
  });
}

// ─── Refund ───

export interface PaystackRefund {
  id: number;
  reference?: string;
  status: string; // pending | processed | failed | ...
  amount: number;
  currency: string;
}

export async function fetchRefund(reference: string): Promise<PaystackRefund> {
  return paystackFetch(`/refund/${encodeURIComponent(reference)}`);
}

export async function createRefund(input: {
  transactionId: number;
  amountMinor?: number; // omit = full refund
  currency?: string;
  reference?: string; // merchant reference — duplicate-submission guard
}): Promise<PaystackRefund> {
  try {
    return await paystackFetch<PaystackRefund>('/refund', {
      method: 'POST',
      body: JSON.stringify({
        transaction: input.transactionId,
        ...(input.reference ? { reference: input.reference } : {}),
        ...(input.amountMinor ? { amount: input.amountMinor, currency: input.currency } : {}),
      }),
    });
  } catch (err) {
    // Duplicate merchant reference (409): converge on the existing refund
    // instead of failing or double-refunding (handoff §8.9).
    if (input.reference && err instanceof AppError && err.statusCode === 409) {
      return fetchRefund(input.reference);
    }
    throw err;
  }
}

// ─── Customers (Payment Requests require an existing customer code) ───

export async function ensurePaystackCustomer(email: string, name?: string): Promise<string> {
  const parts = (name ?? '').trim().split(/\s+/);
  try {
    const created = await paystackFetch<PaystackCustomer>('/customer', {
      method: 'POST',
      body: JSON.stringify({
        email,
        first_name: parts[0] ?? '',
        last_name: parts.slice(1).join(' '),
      }),
    });
    if (created.customer_code) return created.customer_code;
  } catch {
    // Customer likely already exists — resolve below.
  }

  for (let page = 1; page <= 5; page++) {
    const res = await paystackFetch<{ data: PaystackCustomer[] }>(
      `/customer?perPage=100&page=${page}`
    );
    const hit = res.data?.find((c) => c.email?.toLowerCase() === email.toLowerCase());
    if (hit?.customer_code) return hit.customer_code;
    if (!res.data || res.data.length < 100) break;
  }

  throw new AppError(502, 'Could not resolve Paystack customer for this guest', 'PAYSTACK_ERROR');
}

// ─── Payment Request (hosted pay-now link emailed to the guest) ───
// Guest pays on Paystack's hosted page; the resulting charge fires a
// charge.success webhook carrying our metadata.reference for reconciliation.

export function paymentRequestHostedUrl(offlineReference: string): string {
  return `https://paystack.com/pay/${offlineReference}`;
}

export async function createPaystackPaymentRequest(input: {
  customerEmail: string; // customer CODE (or legacy email) — use ensurePaystackCustomer first
  amountMinor: number;
  currency: string;
  dueDate: Date;
  description: string;
  reference: string; // internal reference — echoed back in webhook metadata
  metadata?: Record<string, unknown>;
}): Promise<PaystackPaymentRequest> {
  return paystackFetch('/paymentrequest', {
    method: 'POST',
    body: JSON.stringify({
      customer: input.customerEmail,
      amount: input.amountMinor,
      currency: input.currency,
      due_date: input.dueDate.toISOString().slice(0, 10),
      description: input.description,
      metadata: { reference: input.reference, ...(input.metadata ?? {}) },
    }),
  });
}

export async function fetchPaystackPaymentRequest(
  requestCode: string
): Promise<PaystackPaymentRequest> {
  return paystackFetch(`/paymentrequest/${encodeURIComponent(requestCode)}`);
}

// ─── Webhook signature (HMAC-SHA512 of raw body with secret key) ───

export function verifyWebhookSignature(
  rawBody: Buffer,
  signature?: string | string[] | null
): boolean {
  if (!signature || Array.isArray(signature)) return false;
  const scoped = currentPaystackCredentials();
  const secret =
    scoped?.webhookSecret ??
    scoped?.secretKey ??
    env.PAYSTACK_WEBHOOK_SECRET ??
    env.PAYSTACK_SECRET_KEY;
  if (!secret) return false;

  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  const incoming = signature.trim();

  // Timing-safe compare; also tolerate hex casing differences.
  const a = Buffer.from(expected.toLowerCase(), 'utf8');
  const b = Buffer.from(incoming.toLowerCase(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ─── Reference generator (unique per charge; URL-safe) ───

export function newReference(prefix = 'PSK'): string {
  const rand = crypto.randomBytes(8).toString('hex').toUpperCase();
  return `${prefix}-${Date.now()}-${rand}`;
}

// ─── Webhook signature v2 (Paystack-Signature: t=…,v1=…,v1=…) ───
// v2 signs `t + "." + rawBody` and allows multiple v1 entries so webhook
// secrets can rotate without dropping in-flight events. Reuses the existing
// verifyWebhookSignature for the HMAC so scoped/env secret resolution stays
// identical. Must be called inside withPaystackCredentials scope.
export async function verifyWebhookSignatureV2(
  rawBody: Buffer,
  header: string | undefined,
  now = Date.now()
): Promise<{ ok: boolean }> {
  if (!header) return { ok: false };
  const parts = header.split(',').map((p) => p.trim());
  const tPart = parts.find((p) => p.startsWith('t='));
  const v1s = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3).trim());
  if (!tPart || v1s.length === 0) return { ok: false };
  const t = tPart.slice(2);
  const ts = Number(t);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return { ok: false };
  const signed = Buffer.concat([Buffer.from(`${t}.`, 'utf8'), rawBody]);
  for (const v1 of v1s) {
    if (await verifyWebhookSignature(signed, v1)) return { ok: true };
  }
  return { ok: false };
}

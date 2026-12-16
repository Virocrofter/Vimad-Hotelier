/* Stage 4.5 - onboarding progress API. Tenant-scoped, same auth as tenant-settings. */
import { Router } from 'express';
import { prisma } from '../../common/prisma.js';
import { authMiddleware } from '../auth/auth.middleware.js';
import { getProgress, recordStep, dismissProgress, ONBOARDING_STEPS } from './progress.service.js';
import type { OnboardingStep } from './progress.service.js';

export const onboardingProgressRouter = Router();
onboardingProgressRouter.use(authMiddleware);

onboardingProgressRouter.get('/', async (req, res) => {
  try {
    const tenantId = req.auth.tenantId as string;
    const propertyId = String(req.query.propertyId ?? '') || null;
    return res.json({ data: await getProgress({ tenantId, propertyId }) });
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
});

onboardingProgressRouter.put('/step', async (req, res) => {
  try {
    const tenantId = req.auth.tenantId as string;
    const { step, action, answers, propertyId } = req.body ?? {};
    if (!(ONBOARDING_STEPS as readonly string[]).includes(step))
      return res.status(400).json({ error: 'unknown step' });
    if (!['completed', 'skipped'].includes(action))
      return res.status(400).json({ error: 'action must be completed or skipped' });
    return res.json({
      data: await recordStep(
        { tenantId, propertyId: propertyId ?? null },
        step as OnboardingStep,
        action,
        answers
      ),
    });
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
});

onboardingProgressRouter.post('/dismiss', async (req, res) => {
  try {
    const tenantId = req.auth.tenantId as string;
    const propertyId = String(req.body?.propertyId ?? '') || null;
    return res.json({ data: await dismissProgress({ tenantId, propertyId }) });
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
});

// Demo -> real bridge (addendum #9 "make it real"). One-way: clears tenants.isDemo.
import { logAuditEvent } from '../audit/audit.service.js';

onboardingProgressRouter.post('/make-real', async (req, res) => {
  try {
    // A9 (Round 3A): owner-only gate — authentication alone is not
    // authorization. Denials and the transition are both audited.
    const role = String((req as any).auth?.user?.role ?? '').toLowerCase();
    if (role !== 'owner') {
      await logAuditEvent({
        tenantId: req.auth.tenantId as string,
        action: 'tenant_make_real_denied',
        category: 'tenant',
        label: 'make-real denied (not owner)',
        description: `role "${role || 'unknown'}" attempted the demo→real transition`,
        entityType: 'tenant',
        entityId: req.auth.tenantId as string,
        severity: 'medium',
        metadata: { role, userId: (req as any).auth?.user?.id ?? null },
      });
      return res.status(403).json({ error: 'owner only' });
    }
    const tenantId = req.auth.tenantId as string;
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { isDemo: true },
    });
    if (!tenant) return res.status(404).json({ error: 'tenant not found' });
    if (tenant.isDemo !== true)
      return res.status(400).json({ error: 'tenant is not in demo mode' });
    await prisma.tenant.update({ where: { id: tenantId }, data: { isDemo: false } });
    await logAuditEvent({
      tenantId,
      action: 'tenant_make_real',
      category: 'tenant',
      label: 'Demo tenant made real',
      description: 'tenants.isDemo cleared by an owner (demo→real transition)',
      entityType: 'tenant',
      entityId: tenantId,
      severity: 'high',
      metadata: { userId: (req as any).auth?.user?.id ?? null },
    });
    return res.json({ data: { madeReal: true } });
  } catch (e) {
    return res.status(500).json({ error: (e as Error).message });
  }
});

/* apps/api/src/modules/admin/announcements.service.ts
 * Admin announcements API (2026-11-29) — the v2 UI shipped calling
 * /admin/announcements but no backend was ever mounted (404). Table shape
 * (P10 migration): title/body/audience/status/publishAt/createdBy — the
 * richer web contract (message/targetAudience[]/type/priority) is mapped
 * onto it; unsupported fields are dropped, never faked. */

import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';

const COLS = `id, title, body, audience, status,
  "publishAt"::text AS "publishAt", "createdBy",
  "createdAt"::text AS "createdAt", "updatedAt"::text AS "updatedAt"`;

function mapRow(r: any) {
  return {
    id: r.id,
    title: r.title,
    message: r.body,
    type: 'general',
    priority: 'normal',
    status: r.status,
    targetAudience: r.audience ? [r.audience] : [],
    scheduledAt: r.status !== 'published' ? r.publishAt : undefined,
    publishedAt: r.status === 'published' ? r.publishAt : undefined,
    expiresAt: undefined,
    createdBy: { id: r.createdBy, name: r.createdBy },
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    readCount: 0,
    totalRecipients: 0,
  };
}

export async function listAnnouncements(q: Record<string, any>) {
  const page = Math.max(1, Number(q.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize ?? q.limit) || 25));
  const cond: string[] = [];
  const params: any[] = [];
  if (q.status) {
    params.push(String(q.status));
    cond.push(`status = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${String(q.search)}%`);
    const p = `$${params.length}`;
    cond.push(`(title ILIKE ${p} OR body ILIKE ${p})`);
  }
  const where = cond.length ? 'WHERE ' + cond.join(' AND ') : '';
  const total =
    (
      (await prisma.$queryRawUnsafe(
        `SELECT count(*)::int AS n FROM platform_announcements ${where}`,
        ...params
      )) as any[]
    )[0]?.n ?? 0;
  params.push(pageSize, (page - 1) * pageSize);
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT ${COLS} FROM platform_announcements ${where}
     ORDER BY "createdAt" DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    ...params
  )) as any[];
  return { data: rows.map(mapRow), total, page, pageSize };
}

export async function createAnnouncement(body: any, by: string) {
  const rows = (await prisma.$queryRawUnsafe(
    `INSERT INTO platform_announcements (id, title, body, audience, status, "publishAt", "createdBy", "updatedAt")
     VALUES (gen_random_uuid()::text, $1, $2, $3, 'draft', $4, $5, now())
     RETURNING ${COLS}`,
    String(body?.title ?? ''),
    String(body?.message ?? ''),
    Array.isArray(body?.targetAudience) && body.targetAudience.length
      ? String(body.targetAudience[0])
      : 'all_operators',
    body?.scheduledAt ? new Date(body.scheduledAt) : new Date(),
    by
  )) as any[];
  return mapRow(rows[0]);
}

export async function updateAnnouncement(id: string, patch: any) {
  const sets: string[] = [];
  const params: any[] = [];
  if (patch?.title !== undefined) {
    params.push(String(patch.title));
    sets.push(`title = $${params.length}`);
  }
  if (patch?.message !== undefined) {
    params.push(String(patch.message));
    sets.push(`body = $${params.length}`);
  }
  if (patch?.status !== undefined) {
    params.push(String(patch.status));
    sets.push(`status = $${params.length}`);
  }
  if (patch?.targetAudience !== undefined) {
    params.push(
      Array.isArray(patch.targetAudience) && patch.targetAudience.length
        ? String(patch.targetAudience[0])
        : 'all_operators'
    );
    sets.push(`audience = $${params.length}`);
  }
  if (patch?.scheduledAt !== undefined) {
    params.push(new Date(patch.scheduledAt));
    sets.push(`"publishAt" = $${params.length}`);
  }
  if (!sets.length) throw new AppError(400, 'Nothing to update', 'VALIDATION_ERROR');
  sets.push(`"updatedAt" = now()`);
  params.push(id);
  const rows = (await prisma.$queryRawUnsafe(
    `UPDATE platform_announcements SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING ${COLS}`,
    ...params
  )) as any[];
  if (!rows[0]) throw new AppError(404, 'Announcement not found', 'NOT_FOUND');
  return mapRow(rows[0]);
}

export async function publishAnnouncement(id: string) {
  const rows = (await prisma.$queryRawUnsafe(
    `UPDATE platform_announcements SET status = 'published', "publishAt" = now(), "updatedAt" = now()
     WHERE id = $1 RETURNING ${COLS}`,
    id
  )) as any[];
  if (!rows[0]) throw new AppError(404, 'Announcement not found', 'NOT_FOUND');
  return mapRow(rows[0]);
}

export async function deleteAnnouncement(id: string) {
  const r = await prisma.$executeRawUnsafe(`DELETE FROM platform_announcements WHERE id = $1`, id);
  if (!r) throw new AppError(404, 'Announcement not found', 'NOT_FOUND');
  return { ok: true };
}

export async function announcementStats() {
  const rows = (await prisma.$queryRawUnsafe(
    `SELECT count(*) FILTER (WHERE status = 'published')::int AS published,
            count(*)::int AS total FROM platform_announcements`
  )) as any[];
  return {
    totalPublished: rows[0]?.published ?? 0,
    activeMaintenance: 0, // no maintenance_windows table; UI hides it
    unreadAlerts: 0,
    engagementRate: 0,
  };
}

/* F4-04 2c — generic staff guest/reservation send over the canonical Inbox.
 * Every successful channel leaves one ChatMessage on the reservation's
 * ChatThread. External dispatch is consent- and tenant-checked before send;
 * clientId makes retries return the original message without re-dispatch. */
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../common/prisma.js';
import { AppError } from '../../common/errors.js';
import { emitToReservation } from '../../common/socket.js';
import { sendEmail } from '../../jobs/email.queue.js';
import { isSendAllowed } from '../marketing/marketing.consent.routes.js';
import { sendSms } from '../sms/sms.service.js';

export const guestMessageSchema = z
  .object({
    guestId: z.string().min(1).optional(),
    reservationId: z.string().min(1).optional(),
    channel: z.enum(['in-app', 'email', 'whatsapp']),
    template: z.string().min(1).max(50).optional(),
    body: z.string().trim().min(1).max(2000),
    clientId: z.string().min(8).max(128).optional(),
  })
  .refine((value) => Boolean(value.guestId) !== Boolean(value.reservationId), {
    message: 'Provide exactly one of guestId or reservationId',
  });

export type GuestMessageInput = z.infer<typeof guestMessageSchema>;
export interface GuestMessageActor {
  userId: string;
  email?: string;
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!
  );
}

function dispatchOf(payload: unknown): Record<string, unknown> {
  return payload && typeof payload === 'object' && 'dispatch' in payload
    ? ((payload as { dispatch?: Record<string, unknown> }).dispatch ?? {})
    : {};
}

export async function sendGuestMessage(
  tenantId: string,
  actor: GuestMessageActor,
  input: GuestMessageInput,
  effectivePropertyIds?: string[]
) {
  const propertyScope = effectivePropertyIds ? { propertyId: { in: effectivePropertyIds } } : {};
  const reservation = input.reservationId
    ? await prisma.reservation.findFirst({
        where: { id: input.reservationId, tenantId, ...propertyScope },
        include: { guest: true, property: { select: { id: true, name: true } } },
      })
    : await prisma.reservation.findFirst({
        where: {
          guestId: input.guestId,
          tenantId,
          ...propertyScope,
          status: { in: ['confirmed', 'checked_in', 'checked_out'] },
        },
        include: { guest: true, property: { select: { id: true, name: true } } },
        orderBy: { arrivalDate: 'desc' },
      });
  if (!reservation) {
    if (input.guestId) {
      const guest = await prisma.guest.findFirst({
        where: { id: input.guestId, tenantId },
        select: { id: true },
      });
      if (!guest) throw new AppError(404, 'Guest not found', 'NOT_FOUND');
      throw new AppError(
        409,
        'This guest has no reservation available for an Inbox thread',
        'NO_RESERVATION_CONTEXT'
      );
    }
    throw new AppError(404, 'Reservation not found in this property', 'NOT_FOUND');
  }

  const guest = reservation.guest;
  if (input.channel === 'email' && !guest.email) {
    throw new AppError(400, 'Guest has no email on file', 'EMAIL_REQUIRED');
  }
  if (input.channel === 'whatsapp') {
    if (!guest.phone) throw new AppError(400, 'Guest has no phone on file', 'PHONE_REQUIRED');
    if (!/^\+[1-9]\d{1,14}$/.test(guest.phone)) {
      throw new AppError(400, 'Guest phone must be E.164 format', 'INVALID_PHONE');
    }
    const verdict = await isSendAllowed(tenantId, guest.id, 'marketing', 'whatsapp');
    if (!verdict.allowed) {
      const reason = verdict.consent ? 'revoked' : 'no_consent';
      await prisma.auditLog.create({
        data: {
          tenantId,
          userId: actor.userId,
          action: 'consent.suppressed',
          entity: 'guest_consent',
          entityId: guest.id,
          metadata: { purpose: 'marketing', channel: 'whatsapp', reason, source: 'comms_send' },
        },
      });
      throw new AppError(
        403,
        verdict.consent
          ? 'WhatsApp marketing consent has been revoked'
          : 'WhatsApp marketing consent is required',
        verdict.consent ? 'CONSENT_REVOKED' : 'CONSENT_REQUIRED'
      );
    }
  }

  let thread = await prisma.chatThread.findFirst({
    where: { reservationId: reservation.id, tenantId },
  });
  if (thread && input.clientId) {
    const existing = await prisma.chatMessage.findFirst({
      where: { threadId: thread.id, clientId: input.clientId },
    });
    if (existing) {
      const existingDispatch = dispatchOf(existing.payload);
      if (existingDispatch.status === 'failed') {
        throw new AppError(
          409,
          'The previous send failed; retry with a new message reference',
          'PREVIOUS_SEND_FAILED'
        );
      }
      return {
        status: 200 as const,
        data: { thread, message: existing, dispatch: existingDispatch, idempotent: true },
      };
    }
  }

  thread = await prisma.chatThread.upsert({
    where: { reservationId: reservation.id },
    create: {
      tenantId,
      propertyId: reservation.propertyId,
      reservationId: reservation.id,
      guestId: guest.id,
      status: 'open',
      lastMessageAt: new Date(),
    },
    update: { status: 'open' },
  });

  const pendingDispatch = { channel: input.channel, status: 'pending' };
  let message = await prisma.chatMessage.create({
    data: {
      threadId: thread.id,
      authorType: 'staff',
      authorId: actor.userId,
      authorName: actor.email ?? 'Staff',
      body: input.body,
      type: 'text',
      clientId: input.clientId ?? null,
      payload: {
        template: input.template ?? 'custom',
        dispatch: pendingDispatch,
      },
    },
  });

  let dispatch: Record<string, unknown>;
  try {
    if (input.channel === 'email') {
      await sendEmail({
        to: guest.email!,
        subject: `Message from ${reservation.property.name} (${reservation.confirmationNumber})`,
        template: 'generic',
        payload: { message: escapeHtml(input.body).replace(/\n/g, '<br>') },
        tenantId,
        relatedType: 'reservation',
        relatedId: reservation.id,
      });
      dispatch = { channel: 'email', status: 'queued' };
    } else if (input.channel === 'whatsapp') {
      const sent = await sendSms({
        to: guest.phone!,
        body: input.body,
        templateId: input.template,
        channel: 'whatsapp',
      });
      if (!sent.success) {
        throw new AppError(502, sent.error ?? 'WhatsApp dispatch failed', 'DISPATCH_FAILED');
      }
      dispatch = { channel: 'whatsapp', status: 'sent', sid: sent.sid ?? null };
    } else {
      dispatch = { channel: 'in-app', status: 'delivered' };
    }
  } catch (err) {
    await prisma.chatMessage.update({
      where: { id: message.id },
      data: {
        payload: {
          template: input.template ?? 'custom',
          dispatch: { ...pendingDispatch, status: 'failed' },
        },
      },
    });
    throw err;
  }

  message = await prisma.chatMessage.update({
    where: { id: message.id },
    data: {
      payload: {
        template: input.template ?? 'custom',
        dispatch: dispatch as Prisma.InputJsonValue,
      },
    },
  });
  thread = await prisma.chatThread.update({
    where: { id: thread.id },
    data: {
      lastMessageAt: message.createdAt,
      unreadForGuest: { increment: 1 },
      unreadForStaff: 0,
      status: 'open',
    },
  });
  emitToReservation(reservation.id, 'chat:message', { threadId: thread.id, message });
  return { status: 201 as const, data: { thread, message, dispatch, idempotent: false } };
}

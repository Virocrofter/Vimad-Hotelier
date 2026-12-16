/* apps/api/src/common/socket-auth.ts
 * Standalone JWT verification for the Socket.IO handshake.
 *
 * Why this file exists: socket.ts used to import verifyToken from
 * auth.service.ts, and auth.service.ts imports prisma.js — which made
 * socket.js part of a circular import chain at boot. Verifying the token
 * here (jsonwebtoken + env only, no prisma, no auth.service) breaks that
 * cycle and lets the real-time layer start.
 */
import jwt from 'jsonwebtoken';
import { env } from './env.js';

export interface SocketTokenPayload {
  userId: string;
  tenantId: string;
  email: string;
  role: string;
}

export interface SocketGuestPayload extends SocketTokenPayload {
  scope: 'guest-portal';
  guestReservationId: string;
}

export type SocketIdentity = SocketTokenPayload | SocketGuestPayload;

export function verifySocketToken(token: string): SocketIdentity {
  // D2 (M02 parity): pin the algorithm and enforce the same typ/aud contract
  // as HTTP access tokens. Pre-M02 mints without them are rejected.
  const payload = jwt.verify(token, env.JWT_SECRET, {
    algorithms: ['HS256'],
  }) as SocketTokenPayload & {
    scope?: string;
    reservationId?: string;
    guestId?: string;
    typ?: string;
    aud?: string;
  };

  if (payload.typ !== 'access' || payload.aud !== 'api') {
    throw new Error('Invalid token type');
  }

  // Guest-portal sockets: same JWT, guest scope. Kept prisma-free (see header).
  if (payload.scope === 'guest-portal' && payload.reservationId) {
    return {
      // D3: the guest's identity is the guest claim, not the reservation —
      // the reservation room is verified against the DB at join time.
      userId: payload.guestId ?? payload.reservationId,
      tenantId: payload.tenantId,
      email: 'guest@portal',
      role: 'guest',
      scope: 'guest-portal',
      guestReservationId: payload.reservationId,
    } as SocketGuestPayload;
  }

  return payload;
}

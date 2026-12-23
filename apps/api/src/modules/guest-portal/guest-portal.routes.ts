import { Router, type Request, type Response, type NextFunction } from 'express';
import { OpenAPIRegistry, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { validateBody } from '../../common/validate.js';
import { ErrorResponseSchema } from '../../common/openapi-schemas.js';
import {
  accessChallengeSchema,
  createAccessChallenge,
  lookupReservation,
  verifyIdentity,
  getDigitalKey,
  submitCheckIn,
  getStayDetails,
  requestService,
  updatePreferences,
  verifyIdentitySchema,
  checkInSchema,
  serviceRequestSchema,
} from './guest-portal.service.js';
import { listStayHolds, signDocument, uploadPaymentProof } from './guest-stay-actions.js';

extendZodWithOpenApi(z);

export const registry = new OpenAPIRegistry();

const LookupInputSchema = z
  .object({
    confirmationNumber: z.string(),
    lastName: z.string(),
  })
  .openapi('GuestPortalLookupInput');

const VerifyIdentityInputSchema = verifyIdentitySchema.openapi('VerifyIdentityInput');
const CheckInInputSchema = checkInSchema.openapi('CheckInInput');
const ServiceRequestInputSchema = serviceRequestSchema.openapi('ServiceRequestInput');
const UpdatePreferencesInputSchema = z
  .object({
    preferences: z.record(z.string(), z.string()),
  })
  .openapi('UpdatePreferencesInput');

const TokenParamSchema = z.object({ token: z.string() }).openapi('TokenParam');

const LookupResponseSchema = z
  .object({
    data: z.object({
      found: z.boolean(),
      confirmationNumber: z.string(),
      guestName: z.string(),
      arrivalDate: z.string(),
      departureDate: z.string(),
    }),
  })
  .openapi('GuestPortalLookupResponse');

const VerifyIdentityResponseSchema = z
  .object({
    data: z.object({
      verified: z.boolean(),
      token: z.string(),
      guestName: z.string(),
    }),
  })
  .openapi('VerifyIdentityResponse');

const StayDetailsResponseSchema = z
  .object({
    data: z.object({
      token: z.string(),
      guestName: z.string(),
      roomNumber: z.string(),
      arrivalDate: z.string(),
      departureDate: z.string(),
      checkedIn: z.boolean(),
      digitalKeyReady: z.boolean(),
      // F7-01 phase block
      phase: z.enum(['pre_arrival', 'arrived_dirty', 'in_house', 'departure']),
      phaseAsOf: z.string(),
      businessDate: z.string(),
      propertyTimeZone: z.string(),
      primaryAction: z.object({ label: z.string(), action: z.string() }),
      digitalKey: z.object({
        ready: z.boolean(),
        roomNumber: z.string().nullable(),
        activeFrom: z.string(),
        activeUntil: z.string(),
      }),
      guest: z.object({ firstName: z.string(), lastName: z.string(), name: z.string() }),
      property: z.object({
        id: z.string().nullable(),
        name: z.string().nullable(),
        phone: z.string().nullable(),
        email: z.string().nullable(),
        address: z.string().nullable(),
        timezone: z.string(),
        checkInTime: z.string(),
        checkOutTime: z.string(),
      }),
      balanceMinor: z.number().int(),
    }),
  })
  .openapi('StayDetailsResponse');

const CheckInResponseSchema = z
  .object({
    data: z.object({
      success: z.boolean(),
      token: z.string(),
      checkedIn: z.boolean(),
      estimatedArrivalTime: z.string().optional(),
    }),
  })
  .openapi('CheckInResponse');

const DigitalKeyResponseSchema = z
  .object({
    data: z.object({
      token: z.string(),
      keyCode: z.string(),
      activeFrom: z.string(),
      activeUntil: z.string(),
    }),
  })
  .openapi('DigitalKeyResponse');

const ServiceRequestResponseSchema = z
  .object({
    data: z.object({
      id: z.string(),
      token: z.string(),
      type: z.enum(['housekeeping', 'maintenance', 'concierge', 'amenity']),
      message: z.string(),
      status: z.string(),
      createdAt: z.string(),
    }),
  })
  .openapi('ServiceRequestResponse');

const PreferencesResponseSchema = z
  .object({
    data: z.object({
      token: z.string(),
      preferences: z.record(z.string(), z.string()),
      updatedAt: z.string(),
    }),
  })
  .openapi('PreferencesResponse');

export const guestPortalRouter = Router();

// [P0] lookup/verify mint portal tokens — stricter than A4's 30/min:
// 10 req/min/IP blocks credential stuffing + scraping without hurting
// a real guest retrying a typo.
const guestPortalLookupLimiter = rateLimit({
  windowMs: 60_000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please try again in a minute.' },
  },
});

// Public endpoints — no auth middleware
registry.registerPath({
  method: 'post',
  path: '/lookup',
  tags: ['Guest Portal'],
  description: 'Look up a reservation',
  request: {
    body: {
      description: 'Reservation lookup payload',
      content: { 'application/json': { schema: LookupInputSchema } },
    },
  },
  responses: {
    200: {
      description: 'Reservation lookup result',
      content: { 'application/json': { schema: LookupResponseSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

guestPortalRouter.post(
  '/lookup',
  guestPortalLookupLimiter,
  validateBody(LookupInputSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await lookupReservation(
        (req.validatedBody as { confirmationNumber: string; lastName: string }).confirmationNumber,
        (req.validatedBody as { confirmationNumber: string; lastName: string }).lastName
      );
      res.json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'post',
  path: '/verify',
  tags: ['Guest Portal'],
  description: 'Verify guest identity',
  request: {
    body: {
      description: 'Identity verification payload',
      content: { 'application/json': { schema: VerifyIdentityInputSchema } },
    },
  },
  responses: {
    200: {
      description: 'Identity verified',
      content: { 'application/json': { schema: VerifyIdentityResponseSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

guestPortalRouter.post(
  '/verify',
  guestPortalLookupLimiter,
  validateBody(verifyIdentitySchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await verifyIdentity(
        req.validatedBody as z.infer<typeof verifyIdentitySchema>
      );
      res.json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

guestPortalRouter.post(
  '/challenge',
  guestPortalLookupLimiter,
  validateBody(accessChallengeSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await createAccessChallenge(
        req.validatedBody as z.infer<typeof accessChallengeSchema>
      );
      res.json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

// Authenticated guest endpoints (token from verify)
registry.registerPath({
  method: 'get',
  path: '/stay/{token}',
  tags: ['Guest Portal'],
  description: 'Get stay details by token',
  request: {
    params: TokenParamSchema,
  },
  responses: {
    200: {
      description: 'Stay details',
      content: { 'application/json': { schema: StayDetailsResponseSchema } },
    },
    404: {
      description: 'Stay not found',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

guestPortalRouter.get('/stay/:token', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await getStayDetails(req.params.token);
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

registry.registerPath({
  method: 'post',
  path: '/check-in',
  tags: ['Guest Portal'],
  description: 'Submit check-in',
  request: {
    body: {
      description: 'Check-in payload',
      content: { 'application/json': { schema: CheckInInputSchema } },
    },
  },
  responses: {
    200: {
      description: 'Check-in submitted',
      content: { 'application/json': { schema: CheckInResponseSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

guestPortalRouter.post(
  '/check-in',
  validateBody(checkInSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await submitCheckIn(req.validatedBody as z.infer<typeof checkInSchema>);
      res.json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'get',
  path: '/digital-key/{token}',
  tags: ['Guest Portal'],
  description: 'Get digital key by token',
  request: {
    params: TokenParamSchema,
  },
  responses: {
    200: {
      description: 'Digital key',
      content: { 'application/json': { schema: DigitalKeyResponseSchema } },
    },
    404: {
      description: 'Stay not found',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

guestPortalRouter.get(
  '/digital-key/:token',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await getDigitalKey(req.params.token);
      res.json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'post',
  path: '/service-request',
  tags: ['Guest Portal'],
  description: 'Submit a service request',
  request: {
    body: {
      description: 'Service request payload',
      content: { 'application/json': { schema: ServiceRequestInputSchema } },
    },
  },
  responses: {
    201: {
      description: 'Service request received',
      content: { 'application/json': { schema: ServiceRequestResponseSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

guestPortalRouter.post(
  '/service-request',
  validateBody(serviceRequestSchema),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await requestService(
        req.validatedBody as z.infer<typeof serviceRequestSchema>
      );
      res.status(201).json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

registry.registerPath({
  method: 'patch',
  path: '/preferences/{token}',
  tags: ['Guest Portal'],
  description: 'Update guest preferences',
  request: {
    params: TokenParamSchema,
    body: {
      description: 'Preferences payload',
      content: { 'application/json': { schema: UpdatePreferencesInputSchema } },
    },
  },
  responses: {
    200: {
      description: 'Preferences updated',
      content: { 'application/json': { schema: PreferencesResponseSchema } },
    },
    400: {
      description: 'Validation error',
      content: { 'application/json': { schema: ErrorResponseSchema } },
    },
  },
});

guestPortalRouter.patch(
  '/preferences/:token',
  validateBody(z.object({ preferences: z.record(z.string(), z.string()) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await updatePreferences(
        req.params.token,
        (req.validatedBody as { preferences: Record<string, string> }).preferences
      );
      res.json({ data: result });
    } catch (err) {
      next(err);
    }
  }
);

/* ─── F7-03 G1: guest proof-of-payment upload (token-is-capability) ─── */
guestPortalRouter.post(
  '/stay/:token/payment-proofs',
  validateBody(
    z.object({
      contentBase64: z.string().min(1),
      fileName: z.string().max(200).optional(),
      amount: z.number().positive(),
      reference: z.string().max(120).optional(),
    })
  ),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await uploadPaymentProof(
        String(req.params.token),
        req.validatedBody as {
          contentBase64: string;
          fileName?: string;
          amount: number;
          reference?: string;
        }
      );
      res.status(201).json({ data });
    } catch (err) {
      next(err);
    }
  }
);

/* ─── F7-03 G3: the stay's preauth holds projection ─── */
guestPortalRouter.get(
  '/stay/:token/holds',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await listStayHolds(String(req.params.token));
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

/* ─── F7-03 G5: scoped ReservationDocument signature ─── */
guestPortalRouter.post(
  '/stay/:token/documents/:documentId/sign',
  validateBody(z.object({ contentBase64: z.string().min(1) })),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const data = await signDocument(
        String(req.params.token),
        String(req.params.documentId),
        req.validatedBody as { contentBase64: string }
      );
      res.json({ data });
    } catch (err) {
      next(err);
    }
  }
);

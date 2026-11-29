/* apps/api/src/modules/admin/announcements.routes.ts */
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import {
  listAnnouncements,
  createAnnouncement,
  updateAnnouncement,
  publishAnnouncement,
  deleteAnnouncement,
  announcementStats,
} from './announcements.service.js';

export const announcementsRouter = Router();

announcementsRouter.get('/stats', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await announcementStats());
  } catch (err) {
    return next(err);
  }
});

announcementsRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await listAnnouncements(req.query as Record<string, any>));
  } catch (err) {
    return next(err);
  }
});

const CreateSchema = z.object({
  title: z.string().min(1),
  message: z.string().min(1),
  type: z.string().optional(),
  priority: z.string().optional(),
  status: z.string().optional(),
  targetAudience: z.array(z.string()).optional(),
  scheduledAt: z.string().optional(),
});

announcementsRouter.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = CreateSchema.parse(req.body ?? {});
    const admin = (req as any).internalAdmin;
    return res.status(201).json(await createAnnouncement(body, admin?.email ?? 'admin'));
  } catch (err) {
    return next(err);
  }
});

const PatchSchema = z.object({
  title: z.string().optional(),
  message: z.string().optional(),
  status: z.string().optional(),
  targetAudience: z.array(z.string()).optional(),
  scheduledAt: z.string().optional(),
});

announcementsRouter.patch('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body = PatchSchema.parse(req.body ?? {});
    return res.json(await updateAnnouncement(req.params.id, body));
  } catch (err) {
    return next(err);
  }
});

announcementsRouter.post(
  '/:id/publish',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      return res.json(await publishAnnouncement(req.params.id));
    } catch (err) {
      return next(err);
    }
  }
);

announcementsRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    return res.json(await deleteAnnouncement(req.params.id));
  } catch (err) {
    return next(err);
  }
});

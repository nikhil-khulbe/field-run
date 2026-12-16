import {
  deviceSchema,
  locationBatchSchema,
  MAX_PULL_PAGE,
  pushRequestSchema,
  signSchema,
} from '@fieldrun/shared';
import { Router } from 'express';
import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { requireRole } from '../auth';
import { HttpError } from '../errors';
import { Job, LocationPoint, User } from '../models';
import { pullJobs } from '../services/pull';
import { processPush } from '../services/push';
import { signUpload } from '../services/uploads';

const pullQuery = z.object({
  cursor: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(MAX_PULL_PAGE).default(MAX_PULL_PAGE),
});

export function agentRoutes() {
  const router = Router();
  const agent = requireRole('AGENT');

  router.get('/sync/pull', agent, async (req, res) => {
    const { cursor, limit } = pullQuery.parse(req.query);
    res.json(await pullJobs(req.userId!, cursor, limit));
  });

  router.post('/sync/push', agent, async (req, res) => {
    const { ops } = pushRequestSchema.parse(req.body);
    res.json({ results: await processPush(req.userId!, ops) });
  });

  router.post('/attachments/sign', agent, async (req, res) => {
    const request = signSchema.parse(req.body);
    // Past assignees may sign too, so a blocked completion still gets sent and judged.
    const allowed =
      isValidObjectId(request.jobId) &&
      (await Job.exists({
        _id: request.jobId,
        $or: [{ assignedTo: req.userId }, { assignmentHistory: req.userId }],
      }));
    if (!allowed) throw new HttpError(403, 'NOT_ASSIGNED');
    const signed = signUpload(request, `${req.protocol}://${req.get('host')}`);
    if (!signed) throw new HttpError(503, 'UPLOADS_NOT_CONFIGURED');
    res.json(signed);
  });

  router.post('/locations/batch', agent, async (req, res) => {
    const { points } = locationBatchSchema.parse(req.body);
    await LocationPoint.bulkWrite(
      points.map((p) => ({
        updateOne: {
          filter: { pointId: p.pointId },
          update: {
            $setOnInsert: {
              pointId: p.pointId,
              agentId: req.userId,
              point: { type: 'Point' as const, coordinates: [p.lng, p.lat] as [number, number] },
              accuracy: p.accuracy,
              recordedAt: new Date(p.recordedAt),
            },
          },
          upsert: true,
        },
      })),
    );
    res.json({ received: points.length });
  });

  router.post('/devices', agent, async (req, res) => {
    const { pushToken } = deviceSchema.parse(req.body);
    // A phone belongs to whoever signed in last.
    await User.updateMany({ pushToken, _id: { $ne: req.userId } }, { $unset: { pushToken: 1 } });
    await User.updateOne({ _id: req.userId }, { pushToken });
    res.status(204).end();
  });

  return router;
}

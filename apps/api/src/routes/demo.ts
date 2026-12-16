import { demoSessionSchema } from '@fieldrun/shared';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config';
import { createSandbox } from '../services/demo';

/** Only mounted in demo mode. */
export function demoRoutes() {
  const router = Router();
  router.get('/', (_req, res) => {
    res.json({ enabled: true });
  });
  router.post(
    '/session',
    rateLimit({
      windowMs: 60 * 60 * 1000,
      limit: 10,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: () => config.NODE_ENV === 'test',
    }),
    async (req, res) => {
      const { center } = demoSessionSchema.parse(req.body ?? {});
      res.status(201).json(await createSandbox(center));
    },
  );
  return router;
}

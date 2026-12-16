import { loginSchema, refreshSchema } from '@fieldrun/shared';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { login, refresh } from '../auth';
import { config } from '../config';

export function authRoutes() {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 50,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: () => config.NODE_ENV === 'test',
    }),
  );

  router.post('/login', async (req, res) => {
    const { email, password } = loginSchema.parse(req.body);
    res.json(await login(email, password));
  });

  router.post('/refresh', async (req, res) => {
    res.json(await refresh(refreshSchema.parse(req.body).refreshToken));
  });

  return router;
}

import type { HealthResponse } from '@fieldrun/shared';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import mongoose from 'mongoose';
import path from 'node:path';
import { pinoHttp } from 'pino-http';
import { config } from './config';
import { errorHandler } from './errors';
import { adminRoutes } from './routes/admin';
import { agentRoutes } from './routes/agent';
import { authRoutes } from './routes/auth';
import { demoRoutes } from './routes/demo';
import { devUploadRoutes } from './routes/devUploads';
import { expoNotifier, type Notifier } from './services/notify';

export function createApp({
  notify = expoNotifier,
  demo = config.DEMO_MODE,
}: { notify?: Notifier; demo?: boolean } = {}) {
  const app = express();
  // Render terminates TLS in front of the app.
  app.set('trust proxy', 1);
  app.use(
    helmet({
      // The dispatcher page loads map tiles, and OpenStreetMap requires a referrer.
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      contentSecurityPolicy: {
        directives: {
          imgSrc: [
            "'self'",
            'data:',
            'https://tile.openstreetmap.org',
            'https://res.cloudinary.com',
          ],
          upgradeInsecureRequests: config.NODE_ENV === 'production' ? [] : null,
        },
      },
    }),
  );
  app.use(
    pinoHttp({
      level: config.NODE_ENV === 'test' ? 'silent' : 'info',
      redact: ['req.headers.authorization'],
    }),
  );

  app.get('/health', async (_req, res) => {
    let up = false;
    try {
      if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) {
        await mongoose.connection.db?.admin().ping();
        up = true;
      }
    } catch {
      up = false;
    }
    const body: HealthResponse = { status: up ? 'ok' : 'degraded', db: up ? 'up' : 'down' };
    res.status(up ? 200 : 503).json(body);
  });

  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      limit: 600,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      skip: () => config.NODE_ENV === 'test',
    }),
  );
  // The dispatcher page: static files, signed in through the same API.
  app.use(express.static(path.resolve(__dirname, '../public')));
  app.use('/vendor', express.static(path.dirname(require.resolve('leaflet/dist/leaflet.js'))));
  app.use(
    '/vendor/inter',
    express.static(path.dirname(require.resolve('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'))),
  );
  if (config.NODE_ENV !== 'production') app.use('/dev-uploads', devUploadRoutes());
  app.use(express.json({ limit: '256kb' }));
  app.use('/auth', authRoutes());
  if (demo) app.use('/demo', demoRoutes());
  app.use('/admin', adminRoutes(notify));
  // Mounted at the root: its routes carry their own role check.
  app.use(agentRoutes());
  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });
  app.use(errorHandler);

  return app;
}

import type { ErrorRequestHandler } from 'express';
import { z } from 'zod';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export const errorHandler: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.code });
  } else if (error instanceof z.ZodError) {
    res.status(400).json({ error: 'INVALID_REQUEST', issues: error.issues });
  } else {
    // Body parser errors carry their own 4xx status.
    const status = typeof error?.status === 'number' && error.status < 500 ? error.status : 500;
    if (status === 500) req.log.error(error);
    res.status(status).json({ error: status === 500 ? 'INTERNAL' : 'INVALID_REQUEST' });
  }
};

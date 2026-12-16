import { z } from 'zod';

const DEV_SECRET = 'dev-only-secret-change-me';

const optional = z
  .string()
  .optional()
  .transform((value) => value || undefined);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    MONGODB_URI: z
      .string()
      .min(1)
      .default('mongodb://127.0.0.1:27018/fieldrun?replicaSet=rs0&directConnection=true'),
    JWT_SECRET: z.string().min(16).default(DEV_SECRET),
    /** Lets anyone create a private sample account. For the public portfolio copy only. */
    DEMO_MODE: z
      .enum(['true', 'false', ''])
      .default('false')
      .transform((value) => value === 'true'),
    CLOUDINARY_CLOUD_NAME: optional,
    CLOUDINARY_API_KEY: optional,
    CLOUDINARY_API_SECRET: optional,
  })
  .refine((env) => env.NODE_ENV !== 'production' || env.JWT_SECRET !== DEV_SECRET, {
    message: 'JWT_SECRET must be set in production',
    path: ['JWT_SECRET'],
  });

export const config = envSchema.parse(process.env);

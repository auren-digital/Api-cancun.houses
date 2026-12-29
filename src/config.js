import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  API_BASE_PATH: z.string().default('/api/v1'),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  FRONTEND_ORIGINS: z.string().default(''),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must contain at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  DB_HOST: z.string().default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string(),
  DB_CONNECTION_LIMIT: z.coerce.number().int().positive().default(10),
  PENDING_HOLD_MINUTES: z.coerce.number().int().positive().default(20),
  PUBLIC_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000),
  PUBLIC_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100)
});
const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const config = parsed.data;
export const allowedOrigins = config.FRONTEND_ORIGINS.split(',').map(v => v.trim()).filter(Boolean);
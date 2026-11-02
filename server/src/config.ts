import 'dotenv/config';
import { randomBytes } from 'node:crypto';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

function required(name: string, devFallback?: () => string): string {
  const v = env[name];
  if (v) return v;
  if (!isProd && devFallback) return devFallback();
  throw new Error(`Missing environment variable ${name}. Copy .env.example to .env and fill it in.`);
}

export const config = {
  isProd,
  port: Number(env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL', () => 'postgres://postgres@localhost:5432/infinity'),
  /** Signs sign-in tokens. In development a random secret is used, so tokens end when the server restarts. */
  jwtSecret: required('JWT_SECRET', () => {
    console.warn('JWT_SECRET is not set; using a temporary secret. Sign-ins end when the server restarts.');
    return randomBytes(32).toString('hex');
  }),
  /** Origins allowed to call the API from a browser, comma separated. */
  corsOrigins: (env.CORS_ORIGIN ?? 'http://localhost:4200').split(',').map((s) => s.trim()).filter(Boolean),
  /** Folder of the built app to serve alongside the API (optional). */
  staticDir: env.STATIC_DIR ?? '',
  sessionHours: Number(env.SESSION_HOURS ?? 12),
  rememberDays: Number(env.REMEMBER_DAYS ?? 30),
  maxFailedSignIns: 5,
  lockSeconds: 30,
  openai: {
    apiKey: env.OPENAI_API_KEY ?? '',
    model: env.OPENAI_MODEL ?? 'gpt-4o-mini',
    /** Optional: a compatible endpoint or proxy. */
    baseURL: env.OPENAI_BASE_URL || undefined,
  },
};

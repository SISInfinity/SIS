import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { requireAuth } from './auth';
import { config } from './config';
import type { Db } from './db';
import { errorHandler, notFound } from './errors';
import { accountRoutes } from './routes/account';
import { aiRoutes } from './routes/ai';
import { companyRoutes } from './routes/companies';
import { productRoutes } from './routes/products';
import { releasedProductRoutes } from './routes/released-products';
import { recordRoutes } from './routes/records';

/** The API as an Express app, so tests can run it without opening a port. */
export function createApp(db: Db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const staticDir = config.staticDir ? resolve(config.staticDir) : '';
  app.use(helmet({ contentSecurityPolicy: staticDir ? { directives: appCsp(staticDir) } : undefined }));
  app.use(cors({ origin: config.corsOrigins, maxAge: 600 }));
  // Company banners arrive as data URLs inside the JSON (1 MB image ≈ 1.4 MB of text).
  app.use(express.json({ limit: '3mb' }));

  app.get('/api/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });

  const account = accountRoutes(db);
  app.use('/api', account.open);
  app.use('/api', account.signedIn);

  const signedIn = express.Router();
  signedIn.use(requireAuth(db));
  signedIn.use(recordRoutes(db));
  signedIn.use(companyRoutes(db));
  signedIn.use(productRoutes(db));
  signedIn.use(releasedProductRoutes(db));
  signedIn.use(aiRoutes(db));
  app.use('/api', signedIn);

  app.use('/api', () => { throw notFound('No such API endpoint.'); });

  // Optionally serve the built app from the same server (STATIC_DIR=../dist/infinity/browser).
  if (staticDir) {
    app.use(express.static(staticDir, { index: 'index.html', maxAge: '1h', setHeaders: (res, path) => { if (path.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
  }
  app.use(errorHandler);
  return app;
}

/** Content-Security-Policy for the app: its own files, Google Fonts, data: images, and the inline theme script by hash. */
function appCsp(dir: string) {
  const index = join(dir, 'index.html');
  const html = existsSync(index) ? readFileSync(index, 'utf8') : '';
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  return {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", ...hashes],
    styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    fontSrc: ["'self'", 'https://fonts.gstatic.com'],
    imgSrc: ["'self'", 'data:', 'blob:'],
    connectSrc: ["'self'"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    frameAncestors: ["'self'"],
  };
}

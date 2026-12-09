import Fastify from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyMultipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { get } from './db';
import { HttpError, SESSION_COOKIE } from './context';
import type { AuthUser, Ctx } from './context';
import { sha256 } from './security';
import { authRoutes } from './routes/auth';
import { userRoutes } from './routes/users';
import { requestRoutes } from './routes/requests';
import { jobRoutes } from './routes/jobs';
import { rateSheetRoutes } from './routes/rateSheets';
import { reportRoutes } from './routes/reports';
import { invoiceRoutes } from './routes/invoices';
import { MAX_RECEIPT_BYTES } from '../shared/constants';

export interface AppOptions {
  live: Ctx;
  /** Isolated sample data. Must be null in production. */
  demo: Ctx | null;
  production: boolean;
  staticDir?: string;
}

const PUBLIC_PATHS = new Set(['/api/config', '/api/auth/login', '/api/demo/session']);

export function createApp(opts: AppOptions) {
  if (opts.production && opts.demo) throw new Error('Demo access must not be enabled in production.');
  const app = Fastify({ logger: false, bodyLimit: 4 * 1024 * 1024 });
  app.decorate('bp', opts);
  app.register(fastifyCookie);
  app.register(fastifyMultipart, { limits: { fileSize: MAX_RECEIPT_BYTES, files: 1 } });

  app.decorateRequest('ctx', undefined as unknown as Ctx);
  app.decorateRequest('user', undefined as unknown as AuthUser);

  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0];
    if (!path.startsWith('/api/')) return;
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Content-Type-Options', 'nosniff');

    // Custom header: cross-site pages cannot set it without a CORS preflight, which we never grant.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-bp-csrf'] !== '1') {
      throw new HttpError(403, 'csrf', 'Missing request header.');
    }

    const raw = req.cookies[SESSION_COOKIE] ?? '';
    const isDemoCookie = raw.startsWith('d.');
    const token = raw.slice(2);
    const ctx = isDemoCookie ? opts.demo : opts.live;
    req.ctx = (ctx ?? opts.live) as Ctx;

    if (PUBLIC_PATHS.has(path)) return;
    if (!ctx || !token || (raw[1] !== '.')) throw new HttpError(401, 'unauthenticated', 'Sign in required.');

    const row = get<{ id: string; email: string; name: string; role: AuthUser['role']; active: number; expires_at: string }>(
      ctx.db,
      `SELECT u.id, u.email, u.name, u.role, u.active, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      sha256(token),
    );
    if (!row || !row.active || row.expires_at < ctx.now().toISOString()) {
      throw new HttpError(401, 'unauthenticated', 'Sign in required.');
    }
    req.user = { id: row.id, email: row.email, name: row.name, role: row.role, demo: ctx.demo };
  });

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string }, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.status(err.status).send({ error: err.code, message: err.message, details: err.details });
    }
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.status(413).send({ error: 'too_large', message: 'That file is too large (15 MB maximum).' });
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply.status(err.statusCode).send({ error: 'bad_request', message: err.message });
    }
    console.error(err);
    return reply.status(500).send({ error: 'server_error', message: 'Something went wrong.' });
  });

  app.register(authRoutes);
  app.register(userRoutes);
  app.register(requestRoutes);
  app.register(jobRoutes);
  app.register(rateSheetRoutes);
  app.register(reportRoutes);
  app.register(invoiceRoutes);

  if (opts.staticDir && existsSync(opts.staticDir)) {
    app.register(fastifyStatic, { root: opts.staticDir, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: 'not_found', message: 'Not found.' });
      return reply.sendFile('index.html', opts.staticDir!);
    });
  }
  void join;
  return app;
}

import type { FastifyInstance } from 'fastify';
import { all, get, run } from '../db';
import { HttpError, SESSION_COOKIE, audit, iso, str } from '../context';
import type { AuthUser, Ctx } from '../context';
import { newToken, sha256, verifyPassword } from '../security';
import { DEMO_PASSWORD, clearDemoRecords } from '../seed';

const SESSION_HOURS = 12;

export function startSession(ctx: Ctx, userId: string): string {
  const token = newToken();
  const expires = new Date(ctx.now().getTime() + SESSION_HOURS * 3600 * 1000).toISOString();
  run(ctx.db, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', sha256(token), userId, iso(ctx), expires);
  return token;
}

function setCookie(reply: import('fastify').FastifyReply, ctx: Ctx, token: string, production: boolean) {
  reply.setCookie(SESSION_COOKIE, `${ctx.demo ? 'd' : 'l'}.${token}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: production,
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });
}

export const toAuthUser = (row: { id: string; email: string; name: string; role: AuthUser['role'] }, demo: boolean): AuthUser => ({
  id: row.id,
  email: row.email,
  name: row.name,
  role: row.role,
  demo,
});

export async function authRoutes(app: FastifyInstance) {
  const opts = (app as unknown as { bp: { demo: Ctx | null; production: boolean } }).bp;

  app.get('/api/config', async () => ({
    demoEnabled: !!opts.demo,
    production: opts.production,
    // Only ever sent when demo mode is on; the demo database holds sample data only.
    ...(opts.demo
      ? {
          demoPassword: DEMO_PASSWORD,
          demoAccounts: all<{ email: string; name: string; role: string }>(opts.demo.db, "SELECT email, name, role FROM users WHERE email LIKE '%@demo.bp' ORDER BY CASE role WHEN 'admin' THEN 1 WHEN 'accounting' THEN 2 WHEN 'manager' THEN 3 WHEN 'whitehat' THEN 4 ELSE 5 END, email"),
        }
      : {}),
  }));

  app.post('/api/auth/login', async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string; password?: string };
    const email = str(body.email).toLowerCase();
    type Row = { id: string; email: string; name: string; role: AuthUser['role']; active: number; password_hash: string };
    if (req.ctx.limiter.blocked(email)) {
      throw new HttpError(429, 'too_many_attempts', 'Too many attempts. Try again in a few minutes.');
    }
    // Real accounts first. The sample accounts are only checked when demo mode is on, so they cannot exist in production.
    let ctx = req.ctx;
    let row = get<Row>(ctx.db, 'SELECT * FROM users WHERE email = ?', email);
    if (!row && opts.demo && !opts.production) {
      const sample = get<Row>(opts.demo.db, 'SELECT * FROM users WHERE email = ?', email);
      if (sample) {
        ctx = opts.demo;
        row = sample;
      }
    }
    // Same work and same message whether the account exists or not.
    const ok = row ? verifyPassword(String(body.password ?? ''), row.password_hash) : (verifyPassword('x', 'scrypt$00$00'), false);
    if (!row || !ok || !row.active) {
      ctx.limiter.fail(email);
      audit(ctx, null, 'auth.login_failed', 'user', null, null, { email });
      throw new HttpError(401, 'invalid_credentials', 'Email or password is not correct.');
    }
    ctx.limiter.clear(email);
    const user = toAuthUser(row, ctx.demo);
    setCookie(reply, ctx, startSession(ctx, row.id), opts.production);
    audit(ctx, user, 'auth.login', 'user', row.id, null);
    return { user };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const raw = req.cookies[SESSION_COOKIE] ?? '';
    const ctx = raw.startsWith('d.') ? opts.demo : req.ctx;
    if (ctx && raw.length > 2) run(ctx.db, 'DELETE FROM sessions WHERE token_hash = ?', sha256(raw.slice(2)));
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => ({ user: req.user }));

  // Demo access: isolated sample data, and the routes do not exist in production.
  app.post('/api/demo/session', async (req, reply) => {
    if (!opts.demo || opts.production) throw new HttpError(404, 'not_found', 'Not found.');
    const persona = str((req.body as { persona?: string } | undefined)?.persona);
    const row = get<{ id: string; email: string; name: string; role: AuthUser['role'] }>(
      opts.demo.db,
      'SELECT * FROM users WHERE email = ?',
      `${persona}@demo.bp`,
    );
    if (!row) throw new HttpError(400, 'bad_request', 'Unknown demo persona.');
    setCookie(reply, opts.demo, startSession(opts.demo, row.id), false);
    return { user: toAuthUser(row, true) };
  });

  app.post('/api/demo/reset', async (req) => {
    if (!req.user.demo || !opts.demo) throw new HttpError(404, 'not_found', 'Not found.');
    clearDemoRecords(opts.demo);
    const row = get<{ id: string; email: string; name: string; role: AuthUser['role'] }>(
      opts.demo.db,
      'SELECT * FROM users WHERE email = ?',
      req.user.email,
    )!;
    return { ok: true, user: toAuthUser(row, true) };
  });
}

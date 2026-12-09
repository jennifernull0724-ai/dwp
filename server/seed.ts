import { randomUUID } from 'node:crypto';
import { get, run, tx } from './db';
import type { Ctx } from './context';
import { hashPassword } from './security';

/** Shared password for the sample accounts. They exist only in the isolated demo database, never in production. */
export const DEMO_PASSWORD = 'bp-demo-2026';

export const DEMO_ACCOUNTS = [
  { email: 'admin@demo.bp', name: 'Dana Cruz', role: 'admin' },
  { email: 'accounting@demo.bp', name: 'Aaron Blake', role: 'accounting' },
  { email: 'manager@demo.bp', name: 'Morgan Reed', role: 'manager' },
  { email: 'whitehat@demo.bp', name: 'Whitney Hale', role: 'whitehat' },
  { email: 'employee1@demo.bp', name: 'Mike Dawson', role: 'employee' },
  { email: 'employee2@demo.bp', name: 'Rick Alvarez', role: 'employee' },
] as const;

/** Adds any missing sample login. It never touches records people have entered. */
export function ensureDemoUsers(ctx: Ctx) {
  tx(ctx.db, () => {
    for (const a of DEMO_ACCOUNTS) {
      if (get(ctx.db, 'SELECT 1 AS x FROM users WHERE email = ?', a.email)) continue;
      run(ctx.db, 'INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?,?,?,?,?,?)', randomUUID(), a.email, a.name, a.role, hashPassword(DEMO_PASSWORD), ctx.now().toISOString());
    }
  });
}

const RECORD_TABLES = [
  'invoice_approvals', 'invoice_versions', 'invoice_lines', 'invoices', 'documents', 'expenses', 'reports', 'job_members', 'jobs',
  'request_history', 'job_requests', 'rate_items', 'rate_sheets', 'audit', 'counters',
];

/** Clears every business record in the demo and keeps the logins. Only runs when someone explicitly asks for it. */
export function clearDemoRecords(ctx: Ctx) {
  tx(ctx.db, () => {
    for (const t of RECORD_TABLES) run(ctx.db, `DELETE FROM ${t}`);
  });
}

/** Creates the first admin on an empty production database. Other accounts are created in the app. */
export function bootstrapAdmin(ctx: Ctx, email: string, password: string) {
  const exists = ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (exists.n > 0) return false;
  run(
    ctx.db,
    "INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?,?,?,'admin',?,?)",
    randomUUID(),
    email.toLowerCase(),
    'Administrator',
    hashPassword(password),
    ctx.now().toISOString(),
  );
  return true;
}

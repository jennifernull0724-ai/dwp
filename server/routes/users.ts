import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { all, get, run, tx } from '../db';
import { HttpError, audit, badRequest, isAccounting, isRequester, iso, notFound, requireRole, str } from '../context';
import { hashPassword, validatePasswordStrength } from '../security';
import { ROLES } from '../../shared/constants';
import type { Role } from '../../shared/constants';

interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: number;
  created_at: string;
}

const dto = (u: UserRow) => ({ id: u.id, email: u.email, name: u.name, role: u.role, active: !!u.active });

export async function userRoutes(app: FastifyInstance) {
  app.get('/api/users', async (req) => {
    requireRole(req.user, 'admin');
    return { users: all<UserRow>(req.ctx.db, 'SELECT * FROM users ORDER BY role, name').map(dto) };
  });

  // Names only. Accounting picks approvers from it; a requester picks the employee they are helping.
  app.get('/api/directory', async (req) => {
    const { ctx, user } = req;
    if (!isAccounting(user) && !isRequester(user)) throw new HttpError(403, 'forbidden', 'You do not have access to this.');
    const rows = isAccounting(user)
      ? all<UserRow>(ctx.db, "SELECT * FROM users WHERE active = 1 AND role != 'admin' AND role != 'accounting' ORDER BY name")
      : all<UserRow>(ctx.db, "SELECT * FROM users WHERE active = 1 AND role = 'employee' ORDER BY name");
    return { people: rows.map((u) => ({ id: u.id, name: u.name, role: u.role })) };
  });

  app.post('/api/users', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'admin');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const email = str(b.email).toLowerCase();
    const name = str(b.name);
    const role = str(b.role) as Role;
    const password = String(b.password ?? '');
    if (!/^\S+@\S+\.\S+$/.test(email)) throw badRequest('Enter a valid email.');
    if (!name) throw badRequest('Enter a name.');
    if (!ROLES.includes(role)) throw badRequest('Choose a role.');
    const weak = validatePasswordStrength(password);
    if (weak) throw badRequest(weak);
    if (get(ctx.db, 'SELECT 1 AS x FROM users WHERE email = ?', email)) throw new HttpError(409, 'duplicate', 'That email already has an account.');
    const id = randomUUID();
    tx(ctx.db, () => {
      run(ctx.db, 'INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?,?,?,?,?,?)', id, email, name, role, hashPassword(password), iso(ctx));
      audit(ctx, user, 'user.create', 'user', id, null, { email, role });
    });
    return { user: dto(get<UserRow>(ctx.db, 'SELECT * FROM users WHERE id = ?', id)!) };
  });

  app.patch('/api/users/:id', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'admin');
    const { id } = req.params as { id: string };
    const target = get<UserRow>(ctx.db, 'SELECT * FROM users WHERE id = ?', id);
    if (!target) throw notFound();
    const b = (req.body ?? {}) as Record<string, unknown>;

    tx(ctx.db, () => {
      if (typeof b.name === 'string' && str(b.name)) run(ctx.db, 'UPDATE users SET name = ? WHERE id = ?', str(b.name), id);
      if (typeof b.role === 'string') {
        if (!ROLES.includes(b.role as Role)) throw badRequest('Choose a role.');
        if (id === user.id && b.role !== 'admin') throw badRequest('You cannot remove your own admin role.');
        run(ctx.db, 'UPDATE users SET role = ? WHERE id = ?', b.role, id);
        if (b.role !== target.role) audit(ctx, user, 'user.role_changed', 'user', id, null, { from: target.role, to: b.role });
      }
      if (typeof b.active === 'boolean') {
        if (id === user.id && !b.active) throw badRequest('You cannot deactivate your own account.');
        run(ctx.db, 'UPDATE users SET active = ? WHERE id = ?', b.active ? 1 : 0, id);
        if (!b.active) run(ctx.db, 'DELETE FROM sessions WHERE user_id = ?', id);
        audit(ctx, user, b.active ? 'user.activated' : 'user.deactivated', 'user', id, null);
      }
      if (typeof b.password === 'string' && b.password) {
        const weak = validatePasswordStrength(b.password);
        if (weak) throw badRequest(weak);
        run(ctx.db, 'UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(b.password), id);
        run(ctx.db, 'DELETE FROM sessions WHERE user_id = ?', id);
        audit(ctx, user, 'user.password_reset', 'user', id, null);
      }
    });
    return { user: dto(get<UserRow>(ctx.db, 'SELECT * FROM users WHERE id = ?', id)!) };
  });

  app.get('/api/audit', async (req) => {
    requireRole(req.user, 'admin');
    return { events: all(req.ctx.db, 'SELECT * FROM audit ORDER BY id DESC LIMIT 300') };
  });
}

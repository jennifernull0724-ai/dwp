import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { all, get, run, tx } from '../db';
import type { Db } from '../db';
import { audit, badRequest, conflict, iso, notFound, num, requireRole, str } from '../context';
import type { Ctx } from '../context';

export interface SheetRow {
  id: string;
  family_id: string;
  version: number;
  name: string;
  customer: string | null;
  published: number;
  effective_date: string;
  created_at: string;
}
export interface ItemRow {
  id: string;
  sheet_id: string;
  code: string | null;
  description: string;
  unit: string;
  rate: number;
  sort: number;
}

/** A sheet family is "in use" once any job points at one of its versions. */
export const sheetInUse = (db: Db, familyId: string) =>
  !!get(db, 'SELECT 1 AS x FROM jobs j JOIN rate_sheets s ON s.id = j.rate_sheet_id WHERE s.family_id = ? LIMIT 1', familyId);

/** The version of the job's sheet in force on a work date: the latest one effective by then, else the earliest. */
export function sheetForDate(db: Db, sheetId: string, workDate: string): { sheet: SheetRow; items: ItemRow[] } | null {
  const picked = get<SheetRow>(db, 'SELECT * FROM rate_sheets WHERE id = ?', sheetId);
  if (!picked) return null;
  const versions = all<SheetRow>(db, 'SELECT * FROM rate_sheets WHERE family_id = ? ORDER BY effective_date, version', picked.family_id);
  const sheet = [...versions].reverse().find((v) => v.effective_date <= workDate) ?? versions[0];
  return { sheet, items: all<ItemRow>(db, 'SELECT * FROM rate_items WHERE sheet_id = ? ORDER BY sort', sheet.id) };
}

interface ItemInput {
  code: string;
  description: string;
  unit: string;
  rate: number;
}

function readItems(raw: unknown): ItemInput[] {
  if (!Array.isArray(raw) || raw.length === 0) throw badRequest('Add at least one line item.');
  if (raw.length > 2000) throw badRequest('That sheet has too many lines.');
  const problems: string[] = [];
  const items = raw.map((r, i) => {
    const it = (r ?? {}) as Record<string, unknown>;
    const description = str(it.description);
    const unit = str(it.unit);
    const rate = typeof it.rate === 'number' ? it.rate : Number(str(it.rate));
    if (!description) problems.push(`Line ${i + 1}: enter a description.`);
    if (!unit) problems.push(`Line ${i + 1}: enter the unit of measure.`);
    if (!Number.isFinite(rate) || rate < 0) problems.push(`Line ${i + 1}: enter a rate.`);
    return { code: str(it.code), description, unit, rate };
  });
  if (problems.length) throw badRequest(problems[0], problems.slice(0, 20));
  return items;
}

function readHeader(b: Record<string, unknown>) {
  const name = str(b.name);
  const published = b.published === true;
  const customer = published ? '' : str(b.customer);
  const effective = str(b.effectiveDate);
  if (!name) throw badRequest('Enter the sheet name.');
  if (!published && !customer) throw badRequest('Enter the customer, or mark the sheet as Published Rates.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effective)) throw badRequest('Enter the effective date.');
  return { name, published, customer, effective };
}

function insertSheet(ctx: Ctx, id: string, familyId: string, version: number, h: ReturnType<typeof readHeader>, items: ItemInput[], by: string) {
  run(ctx.db, 'INSERT INTO rate_sheets (id, family_id, version, name, customer, published, effective_date, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, familyId, version, h.name, h.customer || null, h.published ? 1 : 0, h.effective, by, iso(ctx));
  items.forEach((it, i) => run(ctx.db, 'INSERT INTO rate_items (id, sheet_id, code, description, unit, rate, sort) VALUES (?,?,?,?,?,?,?)', randomUUID(), id, it.code || null, it.description, it.unit, it.rate, i));
}

const sheetDto = (s: SheetRow, extra: Record<string, unknown> = {}) => ({
  id: s.id,
  familyId: s.family_id,
  version: s.version,
  name: s.name,
  customer: s.customer,
  published: !!s.published,
  effectiveDate: s.effective_date,
  ...extra,
});

export async function rateSheetRoutes(app: FastifyInstance) {
  // Rates and pricing are Accounting-only. Admin and everyone else get "not found".
  app.addHook('onRequest', async (req) => {
    if (req.url.split('?')[0].startsWith('/api/rate-sheets') && req.user && req.user.role !== 'accounting') throw notFound();
  });

  app.get('/api/rate-sheets', async (req) => {
    const { ctx } = req;
    const rows = all<SheetRow & { items: number }>(ctx.db, 'SELECT s.*, (SELECT COUNT(*) FROM rate_items i WHERE i.sheet_id = s.id) AS items FROM rate_sheets s ORDER BY s.name, s.version DESC');
    const latest = new Map<string, number>();
    for (const r of rows) latest.set(r.family_id, Math.max(latest.get(r.family_id) ?? 0, r.version));
    return { sheets: rows.map((r) => sheetDto(r, { itemCount: r.items, latest: latest.get(r.family_id) === r.version, inUse: sheetInUse(ctx.db, r.family_id) })) };
  });

  app.get('/api/rate-sheets/:id', async (req) => {
    const { ctx } = req;
    const s = get<SheetRow>(ctx.db, 'SELECT * FROM rate_sheets WHERE id = ?', (req.params as { id: string }).id);
    if (!s) throw notFound();
    const items = all<ItemRow>(ctx.db, 'SELECT * FROM rate_items WHERE sheet_id = ? ORDER BY sort', s.id);
    const latest = get<{ v: number }>(ctx.db, 'SELECT MAX(version) AS v FROM rate_sheets WHERE family_id = ?', s.family_id)!.v;
    return {
      sheet: sheetDto(s, { latest: latest === s.version, inUse: sheetInUse(ctx.db, s.family_id) }),
      items: items.map((i) => ({ code: i.code ?? '', description: i.description, unit: i.unit, rate: i.rate })),
    };
  });

  app.post('/api/rate-sheets', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const h = readHeader(b);
    const items = readItems(b.items);
    const id = randomUUID();
    tx(ctx.db, () => {
      insertSheet(ctx, id, randomUUID(), 1, h, items, user.id);
      audit(ctx, user, 'ratesheet.create', 'rate_sheet', id, null, { name: h.name, lines: items.length });
    });
    return { sheet: sheetDto(get<SheetRow>(ctx.db, 'SELECT * FROM rate_sheets WHERE id = ?', id)!), newVersion: false };
  });

  // Editing a sheet that jobs already use saves a new effective-dated version, so earlier work keeps the pricing it had.
  app.put('/api/rate-sheets/:id', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const s = get<SheetRow>(ctx.db, 'SELECT * FROM rate_sheets WHERE id = ?', (req.params as { id: string }).id);
    if (!s) throw notFound();
    const b = (req.body ?? {}) as Record<string, unknown>;
    const h = readHeader(b);
    const items = readItems(b.items);
    const latest = get<SheetRow>(ctx.db, 'SELECT * FROM rate_sheets WHERE family_id = ? ORDER BY version DESC LIMIT 1', s.family_id)!;
    if (latest.id !== s.id) throw conflict('old_version', 'A newer version of this sheet exists. Open that one to edit.');
    const id = randomUUID();
    if (sheetInUse(ctx.db, s.family_id)) {
      if (h.effective <= latest.effective_date) throw badRequest(`This sheet is in use. Choose an effective date after ${latest.effective_date} so earlier work keeps its pricing.`);
      tx(ctx.db, () => {
        insertSheet(ctx, id, s.family_id, latest.version + 1, h, items, user.id);
        audit(ctx, user, 'ratesheet.new_version', 'rate_sheet', id, null, { name: h.name, version: latest.version + 1, effective: h.effective });
      });
      return { sheet: sheetDto(get<SheetRow>(ctx.db, 'SELECT * FROM rate_sheets WHERE id = ?', id)!), newVersion: true };
    }
    tx(ctx.db, () => {
      run(ctx.db, 'UPDATE rate_sheets SET name = ?, customer = ?, published = ?, effective_date = ? WHERE id = ?', h.name, h.customer || null, h.published ? 1 : 0, h.effective, s.id);
      run(ctx.db, 'DELETE FROM rate_items WHERE sheet_id = ?', s.id);
      items.forEach((it, i) => run(ctx.db, 'INSERT INTO rate_items (id, sheet_id, code, description, unit, rate, sort) VALUES (?,?,?,?,?,?,?)', randomUUID(), s.id, it.code || null, it.description, it.unit, it.rate, i));
      audit(ctx, user, 'ratesheet.edit', 'rate_sheet', s.id, null, { name: h.name, lines: items.length });
    });
    return { sheet: sheetDto(get<SheetRow>(ctx.db, 'SELECT * FROM rate_sheets WHERE id = ?', s.id)!), newVersion: false };
  });

  void num;
}

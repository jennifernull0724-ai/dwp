import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { all, get, nextCounter, run, tx } from '../db';
import { audit, badRequest, conflict, isAccounting, isAdmin, isRequester, iso, jobDto, notFound, num, requireRole, str } from '../context';
import type { JobRow } from '../context';
import { APPROVED_PRICING_METHODS, OFFICE_LOCATIONS, REQUESTED_PRICING_METHODS, SHEET_METHODS, TERMS_METHODS, WORK_TYPES } from '../../shared/constants';

interface RequestRow {
  id: string;
  number: string;
  requester_id: string;
  status: string;
  company: string;
  contact_name: string;
  phone: string;
  email: string;
  work_date: string;
  location: string;
  scope: string;
  white_hat_name: string | null;
  requested_pricing: string;
  work_type: string;
  office_location: string;
  office_other: string | null;
  info_note: string | null;
  job_id: string | null;
  revision: number;
  created_at: string;
  updated_at: string;
}

const FIELDS = ['company', 'contactName', 'phone', 'email', 'workDate', 'location', 'scope', 'whiteHatName', 'requestedPricing', 'workType', 'officeLocation', 'officeOther'] as const;

export const requestDto = (r: RequestRow, requesterName?: string) => ({
  id: r.id,
  number: r.number,
  status: r.status,
  company: r.company,
  contactName: r.contact_name,
  phone: r.phone,
  email: r.email,
  workDate: r.work_date,
  location: r.location,
  scope: r.scope,
  whiteHatName: r.white_hat_name ?? '',
  requestedPricing: r.requested_pricing,
  workType: r.work_type,
  officeLocation: r.office_location,
  officeOther: r.office_other ?? '',
  infoNote: r.info_note,
  jobId: r.job_id,
  revision: r.revision,
  requesterId: r.requester_id,
  requesterName,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function readFields(body: Record<string, unknown>) {
  const v = Object.fromEntries(FIELDS.map((f) => [f, str(body[f])])) as Record<(typeof FIELDS)[number], string>;
  const problems: string[] = [];
  if (!v.company) problems.push('Enter the customer company.');
  if (!v.contactName) problems.push('Enter the customer contact name.');
  if (!v.phone) problems.push('Enter the customer phone.');
  if (!/^\S+@\S+\.\S+$/.test(v.email)) problems.push('Enter a valid customer email.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.workDate)) problems.push('Enter the date of work.');
  if (!v.location) problems.push('Enter the job location.');
  if (!v.scope) problems.push('Describe the scope of work.');
  if (!(REQUESTED_PRICING_METHODS as readonly string[]).includes(v.requestedPricing)) problems.push('Choose a requested pricing method.');
  if (!(WORK_TYPES as readonly string[]).includes(v.workType)) problems.push('Choose ER or Non-ER (Scheduled Work).');
  if (!(OFFICE_LOCATIONS as readonly string[]).includes(v.officeLocation)) problems.push('Choose an office location.');
  else if (v.officeLocation === 'Other' && !v.officeOther) problems.push('Enter the other office location.');
  if (v.officeLocation !== 'Other') v.officeOther = '';
  if (problems.length) throw badRequest(problems[0], problems);
  return v;
}

export function requestAccess(req: FastifyRequest, id: string): RequestRow {
  const r = get<RequestRow>(req.ctx.db, 'SELECT * FROM job_requests WHERE id = ?', id);
  if (!r) throw notFound();
  const { user } = req;
  if (isAccounting(user) || isAdmin(user)) return r;
  if (isRequester(user) && r.requester_id === user.id) return r;
  throw notFound();
}

export async function requestRoutes(app: FastifyInstance) {
  app.post('/api/job-requests', async (req) => {
    const { ctx, user } = req;
    if (!isRequester(user)) throw badRequest('Only an Account Manager or White Hat can request a job number.');
    const body = (req.body ?? {}) as Record<string, unknown>;
    const key = str(body.submissionKey);
    if (!key) throw badRequest('Missing submission key.');
    // A retried submit returns the original request instead of creating a second one.
    const existing = get<RequestRow>(ctx.db, 'SELECT * FROM job_requests WHERE submission_key = ? AND requester_id = ?', key, user.id);
    if (existing) return { request: requestDto(existing), duplicate: true };
    const v = readFields(body);
    const id = randomUUID();
    tx(ctx.db, () => {
      const number = `JR-${String(nextCounter(ctx.db, 'job_request')).padStart(4, '0')}`;
      const now = iso(ctx);
      run(
        ctx.db,
        `INSERT INTO job_requests (id, number, requester_id, status, company, contact_name, phone, email, work_date, location, scope, white_hat_name, requested_pricing, work_type, office_location, office_other, submission_key, created_at, updated_at)
         VALUES (?,?,?,'Submitted',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, number, user.id, v.company, v.contactName, v.phone, v.email, v.workDate, v.location, v.scope, v.whiteHatName || null, v.requestedPricing, v.workType, v.officeLocation, v.officeOther || null, key, now, now,
      );
      run(ctx.db, "INSERT INTO request_history (request_id, revision, kind, snapshot, actor_id, created_at) VALUES (?,1,'Submitted',?,?,?)", id, JSON.stringify(v), user.id, now);
      audit(ctx, user, 'request.submit', 'request', id, null, { number });
    });
    return { request: requestDto(get<RequestRow>(ctx.db, 'SELECT * FROM job_requests WHERE id = ?', id)!), duplicate: false };
  });

  app.get('/api/job-requests', async (req) => {
    const { ctx, user } = req;
    const rows = isAccounting(user) || isAdmin(user)
      ? all<RequestRow & { requester_name: string }>(ctx.db, 'SELECT r.*, u.name AS requester_name FROM job_requests r JOIN users u ON u.id = r.requester_id ORDER BY r.updated_at DESC')
      : isRequester(user)
        ? all<RequestRow & { requester_name: string }>(ctx.db, 'SELECT r.*, u.name AS requester_name FROM job_requests r JOIN users u ON u.id = r.requester_id WHERE r.requester_id = ? ORDER BY r.updated_at DESC', user.id)
        : [];
    if (!rows.length && !(isAccounting(user) || isAdmin(user) || isRequester(user))) throw notFound();
    return { requests: rows.map((r) => requestDto(r, r.requester_name)) };
  });

  app.get('/api/job-requests/:id', async (req) => {
    const { ctx, user } = req;
    const r = requestAccess(req, (req.params as { id: string }).id);
    const history = all<{ revision: number; kind: string; note: string | null; snapshot: string | null; created_at: string; actor: string }>(
      ctx.db,
      'SELECT h.revision, h.kind, h.note, h.snapshot, h.created_at, u.name AS actor FROM request_history h JOIN users u ON u.id = h.actor_id WHERE h.request_id = ? ORDER BY h.id',
      r.id,
    );
    const job = r.job_id ? get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', r.job_id) : undefined;
    const name = get<{ name: string }>(ctx.db, 'SELECT name FROM users WHERE id = ?', r.requester_id)?.name;
    return {
      request: requestDto(r, name),
      job: job ? jobDto(job, user) : null,
      history: history.map((h) => ({ revision: h.revision, kind: h.kind, note: h.note, snapshot: h.snapshot ? JSON.parse(h.snapshot) : null, at: h.created_at, by: h.actor })),
    };
  });

  // The requester answers Accounting's question by updating the same request and sending it again.
  app.put('/api/job-requests/:id', async (req) => {
    const { ctx, user } = req;
    const r = requestAccess(req, (req.params as { id: string }).id);
    if (!isRequester(user) || r.requester_id !== user.id) throw notFound();
    if (r.status !== 'Needs Information') throw conflict('locked', 'Only a request Accounting sent back can be changed.');
    const v = readFields((req.body ?? {}) as Record<string, unknown>);
    tx(ctx.db, () => {
      const now = iso(ctx);
      const revision = r.revision + 1;
      run(
        ctx.db,
        `UPDATE job_requests SET status = 'Submitted', company = ?, contact_name = ?, phone = ?, email = ?, work_date = ?, location = ?, scope = ?, white_hat_name = ?, requested_pricing = ?, work_type = ?, office_location = ?, office_other = ?, revision = ?, updated_at = ? WHERE id = ?`,
        v.company, v.contactName, v.phone, v.email, v.workDate, v.location, v.scope, v.whiteHatName || null, v.requestedPricing, v.workType, v.officeLocation, v.officeOther || null, revision, now, r.id,
      );
      run(ctx.db, "INSERT INTO request_history (request_id, revision, kind, snapshot, actor_id, created_at) VALUES (?,?,'Resubmitted',?,?,?)", r.id, revision, JSON.stringify(v), user.id, now);
      audit(ctx, user, 'request.resubmit', 'request', r.id, null, { number: r.number, revision });
    });
    return { request: requestDto(get<RequestRow>(ctx.db, 'SELECT * FROM job_requests WHERE id = ?', r.id)!) };
  });

  app.post('/api/job-requests/:id/request-info', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const r = requestAccess(req, (req.params as { id: string }).id);
    const note = str((req.body as { note?: string } | undefined)?.note);
    if (!note) throw badRequest('Enter a note for the requester.');
    if (r.status !== 'Submitted') throw conflict('wrong_state', 'Only a submitted request can be sent back for more information.');
    tx(ctx.db, () => {
      const now = iso(ctx);
      run(ctx.db, "UPDATE job_requests SET status = 'Needs Information', info_note = ?, updated_at = ? WHERE id = ?", note, now, r.id);
      run(ctx.db, "INSERT INTO request_history (request_id, revision, kind, note, actor_id, created_at) VALUES (?,?,'Information requested',?,?,?)", r.id, r.revision, note, user.id, now);
      audit(ctx, user, 'request.info_requested', 'request', r.id, null, { number: r.number });
    });
    return { ok: true };
  });

  app.post('/api/job-requests/:id/assign', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const r = requestAccess(req, (req.params as { id: string }).id);
    // A repeated click or a retry returns the job that already exists.
    if (r.status === 'Assigned' && r.job_id) {
      return { job: jobDto(get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', r.job_id)!, user), duplicate: true };
    }
    if (r.status !== 'Submitted') throw conflict('wrong_state', 'Only a submitted request can be assigned a job number.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const jobNumber = str(b.jobNumber);
    const method = str(b.approvedPricing);
    if (!jobNumber) throw badRequest('Enter the official job number.');
    if (!(APPROVED_PRICING_METHODS as readonly string[]).includes(method)) throw badRequest('Choose the final pricing method.');
    if (get(ctx.db, 'SELECT 1 AS x FROM jobs WHERE lower(job_number) = lower(?)', jobNumber)) throw conflict('duplicate_job_number', 'That job number is already in use.');
    const sheetId = str(b.rateSheetId) || null;
    if (sheetId && !get(ctx.db, 'SELECT 1 AS x FROM rate_sheets WHERE id = ?', sheetId)) throw badRequest('Choose a rate sheet from the list.');
    const amount = num(b.pricingAmount);
    const terms = str(b.pricingTerms);
    if (amount != null && amount < 0) throw badRequest('The amount cannot be negative.');
    // Unclear billing terms do not block the job; they are flagged for Accounting to resolve.
    const flags: string[] = [];
    if (SHEET_METHODS.includes(method) && !sheetId) flags.push('No rate sheet selected');
    if (TERMS_METHODS.includes(method) && (amount == null || !terms)) flags.push('Amount or terms missing');
    if (method === 'Other' && !terms) flags.push('Terms not described');
    const jobId = randomUUID();
    tx(ctx.db, () => {
      const now = iso(ctx);
      run(
        ctx.db,
        `INSERT INTO jobs (id, job_number, request_id, status, company, contact_name, phone, email, location, scope, work_date, work_type, office_location, white_hat_name, requester_id, customer_po, requested_pricing, approved_pricing, rate_sheet_id, pricing_amount, pricing_terms, billing_flag, created_by, created_at)
         VALUES (?,?,?,'Open',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        jobId, jobNumber, r.id, r.company, r.contact_name, r.phone, r.email, r.location, r.scope, r.work_date, r.work_type,
        r.office_location === 'Other' ? `Other: ${r.office_other ?? ''}` : r.office_location, r.white_hat_name, r.requester_id,
        str(b.customerPo) || null, r.requested_pricing, method, sheetId, amount, terms || null, flags.join('; ') || null, user.id, now,
      );
      run(ctx.db, "UPDATE job_requests SET status = 'Assigned', job_id = ?, updated_at = ? WHERE id = ?", jobId, now, r.id);
      run(ctx.db, "INSERT INTO request_history (request_id, revision, kind, actor_id, created_at) VALUES (?,?,'Assigned',?,?)", r.id, r.revision, user.id, now);
      audit(ctx, user, 'job.assign_number', 'job', jobId, jobId, { jobNumber, request: r.number });
    });
    return { job: jobDto(get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', jobId)!, user), duplicate: false };
  });
}

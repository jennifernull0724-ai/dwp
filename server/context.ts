import type { FastifyRequest } from 'fastify';
import { all, get, run } from './db';
import type { Db } from './db';
import type { ReceiptStore } from './receipts';
import type { SageGateway } from './sage';
import type { AttemptLimiter } from './security';
import { isRequesterRole } from '../shared/constants';
import type { Role } from '../shared/constants';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  demo: boolean;
}

export interface Ctx {
  db: Db;
  receipts: ReceiptStore;
  sage: SageGateway;
  demo: boolean;
  /** Whether invoices may be sent to Sage Intacct. Always false in the demo. */
  sageEnabled: boolean;
  limiter: AttemptLimiter;
  /** Counts misses on exact job-number lookups so the picker cannot be used to browse job numbers. */
  lookupLimiter: AttemptLimiter;
  now: () => Date;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = () => new HttpError(404, 'not_found', 'Not found.');
export const forbidden = (message = 'You do not have access to this.') => new HttpError(403, 'forbidden', message);
export const badRequest = (message: string, details?: unknown) => new HttpError(400, 'bad_request', message, details);
export const conflict = (code: string, message: string, details?: unknown) => new HttpError(409, code, message, details);

declare module 'fastify' {
  interface FastifyRequest {
    ctx: Ctx;
    user: AuthUser;
  }
}

export const SESSION_COOKIE = 'bp_session';

export const iso = (ctx: Ctx) => ctx.now().toISOString();

export function audit(
  ctx: Ctx,
  actor: AuthUser | null,
  action: string,
  entityType: string,
  entityId: string | null,
  jobId: string | null,
  detail?: unknown,
) {
  run(
    ctx.db,
    'INSERT INTO audit (ts, actor_id, actor_name, action, entity_type, entity_id, job_id, detail) VALUES (?,?,?,?,?,?,?,?)',
    iso(ctx),
    actor?.id ?? null,
    actor?.name ?? null,
    action,
    entityType,
    entityId,
    jobId,
    detail === undefined ? null : JSON.stringify(detail),
  );
}

export function requireRole(user: AuthUser, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw forbidden();
}

export const isAccounting = (u: AuthUser) => u.role === 'accounting';
export const isAdmin = (u: AuthUser) => u.role === 'admin';
export const isRequester = (u: AuthUser) => isRequesterRole(u.role);
/** Rates, pricing terms and priced invoice detail are Accounting-only. An Admin does not get them. */
export const canSeePricing = isAccounting;

export const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface JobRow {
  id: string;
  job_number: string;
  request_id: string;
  status: 'Open' | 'Closed';
  company: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  location: string;
  scope: string;
  work_date: string | null;
  work_type: string | null;
  office_location: string | null;
  white_hat_name: string | null;
  requester_id: string;
  customer_po: string | null;
  requested_pricing: string | null;
  approved_pricing: string;
  rate_sheet_id: string | null;
  pricing_amount: number | null;
  pricing_terms: string | null;
  billing_flag: string | null;
  created_by: string;
  created_at: string;
  closed_at: string | null;
  closed_by: string | null;
}

export const isMember = (db: Db, jobId: string, userId: string) =>
  !!get(db, 'SELECT 1 AS x FROM job_members WHERE job_id = ? AND user_id = ?', jobId, userId);

/** Whether a user is a named approver, still pending or already approved, on this job's invoice. */
export const isApproverOnJob = (db: Db, jobId: string, userId: string) =>
  !!get(
    db,
    `SELECT 1 AS x FROM invoice_approvals a JOIN invoices i ON i.id = a.invoice_id
      WHERE i.job_id = ? AND a.approver_id = ? AND a.status IN ('Pending','Approved')`,
    jobId,
    userId,
  );

/**
 * Returns the job if this user may see it. Anything else is reported as not found so job numbers cannot be discovered.
 * Accounting and Admin see every job; a requester sees the jobs made from their requests; an employee sees jobs they are linked to.
 */
export function visibleJob(req: FastifyRequest, jobId: string): JobRow {
  const { ctx, user } = req;
  const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', jobId);
  if (!job) throw notFound();
  if (isAccounting(user) || isAdmin(user)) return job;
  if (isRequester(user) && job.requester_id === user.id) return job;
  if (user.role === 'employee' && isMember(ctx.db, job.id, user.id)) return job;
  // A helper who entered a report on someone else's job can reach that job, but only their own paperwork on it.
  if (isRequester(user) && get(ctx.db, 'SELECT 1 AS x FROM reports WHERE job_id = ? AND entered_by_id = ?', job.id, user.id)) return job;
  throw notFound();
}

/** Job fields as the viewer may see them. Pricing details never leave Accounting. */
export function jobDto(job: JobRow, user: AuthUser) {
  const base = {
    id: job.id,
    jobNumber: job.job_number,
    status: job.status,
    company: job.company,
    contactName: job.contact_name,
    phone: job.phone,
    email: job.email,
    location: job.location,
    scope: job.scope,
    workDate: job.work_date,
    workType: job.work_type,
    officeLocation: job.office_location,
    whiteHatName: job.white_hat_name,
    customerPo: job.customer_po,
    requestId: job.request_id,
    createdAt: job.created_at,
    closedAt: job.closed_at,
  };
  if (!canSeePricing(user)) return base;
  return {
    ...base,
    requestedPricing: job.requested_pricing,
    approvedPricing: job.approved_pricing,
    rateSheetId: job.rate_sheet_id,
    pricingAmount: job.pricing_amount,
    pricingTerms: job.pricing_terms,
    billingFlag: job.billing_flag,
  };
}

export interface ReportRow {
  id: string;
  number: string;
  job_id: string;
  employee_id: string;
  entered_by_id: string;
  work_date: string;
  status: 'Draft' | 'Submitted';
  content: string;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Report ids and expense ids on the invoice a given approver has been asked to approve. */
export function approvalScope(db: Db, jobId: string, userId: string): { reportIds: Set<string>; expenseIds: Set<string> } | null {
  if (!isApproverOnJob(db, jobId, userId)) return null;
  const lines = all<{ report_id: string | null; expense_id: string | null }>(
    db,
    'SELECT l.report_id, l.expense_id FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.job_id = ?',
    jobId,
  );
  return {
    reportIds: new Set(lines.map((l) => l.report_id).filter((x): x is string => !!x)),
    expenseIds: new Set(lines.map((l) => l.expense_id).filter((x): x is string => !!x)),
  };
}

/**
 * Returns the report if this user may see it, otherwise "not found".
 * - Whoever it documents, and whoever entered it, can see it in any state.
 * - A requester sees submitted reports on the jobs they requested.
 * - Accounting and Admin see submitted reports; a named approver sees submitted reports behind their invoice.
 */
export function visibleReport(req: FastifyRequest, reportId: string): ReportRow {
  const { ctx, user } = req;
  const r = get<ReportRow>(ctx.db, 'SELECT * FROM reports WHERE id = ?', reportId);
  if (!r) throw notFound();
  if (r.employee_id === user.id || r.entered_by_id === user.id) return r;
  if (r.status !== 'Submitted') throw notFound();
  if (isAccounting(user) || isAdmin(user)) return r;
  const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', r.job_id)!;
  if (isRequester(user) && job.requester_id === user.id) return r;
  if (approvalScope(ctx.db, r.job_id, user.id)?.reportIds.has(r.id)) return r;
  throw notFound();
}

export interface DocumentRow {
  id: string;
  job_id: string;
  report_id: string | null;
  entry_id: string | null;
  expense_id: string | null;
  owner_id: string;
  uploader_id: string;
  doc_type: string;
  filename: string;
  mime: string;
  size: number;
  sha256: string;
  storage_key: string;
  created_at: string;
}

export function canSeeDocument(req: FastifyRequest, d: DocumentRow): boolean {
  const { ctx, user } = req;
  if (d.owner_id === user.id || d.uploader_id === user.id) return true;
  // Files on an unsubmitted draft stay private to whoever is writing it.
  if (d.report_id && get<{ status: string }>(ctx.db, 'SELECT status FROM reports WHERE id = ?', d.report_id)?.status === 'Draft') return false;
  if (isAccounting(user) || isAdmin(user)) return true;
  const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', d.job_id);
  if (!job) return false;
  if (isRequester(user) && job.requester_id === user.id) return true;
  const scope = approvalScope(ctx.db, d.job_id, user.id);
  if (!scope) return false;
  return (!!d.report_id && scope.reportIds.has(d.report_id)) || (!!d.expense_id && scope.expenseIds.has(d.expense_id));
}

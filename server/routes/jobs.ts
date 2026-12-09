import type { FastifyInstance, FastifyRequest } from 'fastify';
import { all, get, run, tx } from '../db';
import { HttpError, audit, badRequest, canSeeDocument, isAccounting, isAdmin, isRequester, iso, jobDto, notFound, requireRole, str, visibleJob } from '../context';
import type { Ctx, DocumentRow, JobRow, ReportRow } from '../context';
import { normalizeContent } from '../../shared/report';

export const documentDto = (d: DocumentRow, uploader?: string) => ({
  id: d.id,
  jobId: d.job_id,
  reportId: d.report_id,
  entryId: d.entry_id,
  expenseId: d.expense_id,
  docType: d.doc_type,
  filename: d.filename,
  mime: d.mime,
  size: d.size,
  uploadedBy: uploader,
  createdAt: d.created_at,
});

interface ExpenseRow {
  id: string;
  job_id: string;
  report_id: string | null;
  owner_id: string;
  entered_by_id: string;
  type: string;
  vendor: string | null;
  description: string | null;
  amount: number | null;
  employee_name: string | null;
  days: number | null;
  receipt_pending: number;
  created_at: string;
}

export const expenseDto = (e: ExpenseRow, ownerName?: string) => ({
  id: e.id,
  jobId: e.job_id,
  reportId: e.report_id,
  type: e.type,
  vendor: e.vendor,
  description: e.description,
  amount: e.amount,
  employeeName: e.employee_name,
  days: e.days,
  receiptPending: !!e.receipt_pending,
  ownerId: e.owner_id,
  ownerName,
  createdAt: e.created_at,
});

export const reportSummary = (r: ReportRow, names: Map<string, string>) => ({
  id: r.id,
  number: r.number,
  jobId: r.job_id,
  workDate: r.work_date,
  status: r.status,
  employeeId: r.employee_id,
  employeeName: names.get(r.employee_id) ?? 'Unknown',
  enteredById: r.entered_by_id,
  enteredByName: names.get(r.entered_by_id) ?? 'Unknown',
  submittedAt: r.submitted_at,
  updatedAt: r.updated_at,
});

export const userNames = (ctx: Ctx) => new Map(all<{ id: string; name: string }>(ctx.db, 'SELECT id, name FROM users').map((u) => [u.id, u.name]));

/** Reports on a job that this viewer is allowed to see. */
export function reportsOnJob(req: FastifyRequest, job: JobRow): ReportRow[] {
  const { ctx, user } = req;
  const rows = all<ReportRow>(ctx.db, 'SELECT * FROM reports WHERE job_id = ? ORDER BY work_date DESC, number', job.id);
  return rows.filter((r) => {
    if (r.employee_id === user.id || r.entered_by_id === user.id) return true;
    if (r.status !== 'Submitted') return false;
    return isAccounting(user) || isAdmin(user) || (isRequester(user) && job.requester_id === user.id);
  });
}

export function expensesOnJob(req: FastifyRequest, job: JobRow): ExpenseRow[] {
  const { ctx, user } = req;
  const rows = all<ExpenseRow>(ctx.db, 'SELECT * FROM expenses WHERE job_id = ? ORDER BY created_at', job.id);
  if (isAccounting(user) || isAdmin(user) || (isRequester(user) && job.requester_id === user.id)) return rows;
  return rows.filter((e) => e.owner_id === user.id || e.entered_by_id === user.id);
}

export function documentsOnJob(req: FastifyRequest, job: JobRow): DocumentRow[] {
  return all<DocumentRow>(req.ctx.db, 'SELECT * FROM documents WHERE job_id = ? ORDER BY created_at', job.id).filter((d) => canSeeDocument(req, d));
}

export interface DocIssue {
  kind: 'Receipt pending' | 'No receipt' | 'Draft report';
  message: string;
}

/** Missing documentation on a job. It is shown to Accounting; B&P has not said whether it must block closeout. */
export function documentationIssues(ctx: Ctx, jobId: string): DocIssue[] {
  const issues: DocIssue[] = [];
  const docs = all<{ report_id: string | null; entry_id: string | null; expense_id: string | null }>(ctx.db, 'SELECT report_id, entry_id, expense_id FROM documents WHERE job_id = ?', jobId);
  const hasEntryDoc = (reportId: string, entryId: string) => docs.some((d) => d.report_id === reportId && d.entry_id === entryId);
  for (const r of all<ReportRow>(ctx.db, 'SELECT * FROM reports WHERE job_id = ?', jobId)) {
    if (r.status === 'Draft') {
      issues.push({ kind: 'Draft report', message: `${r.number} is still a draft and has not been signed off.` });
      continue;
    }
    for (const x of normalizeContent(JSON.parse(r.content)).expenses) {
      if (x.type === 'Per Diem') continue;
      const linked = hasEntryDoc(r.id, x.id) || all(ctx.db, 'SELECT 1 FROM documents d JOIN expenses e ON e.id = d.expense_id WHERE e.report_id = ? AND e.type = ? AND e.vendor = ?', r.id, x.type, x.vendor).length > 0;
      if (linked) continue;
      issues.push(x.receiptPending ? { kind: 'Receipt pending', message: `${r.number}: ${x.type} (${x.vendor}) is marked Receipt Pending.` } : { kind: 'No receipt', message: `${r.number}: ${x.type} (${x.vendor}) has no receipt or document.` });
    }
  }
  for (const e of all<ExpenseRow>(ctx.db, 'SELECT * FROM expenses WHERE job_id = ?', jobId)) {
    if (e.type === 'Per Diem') continue;
    if (get(ctx.db, 'SELECT 1 AS x FROM documents WHERE expense_id = ?', e.id)) continue;
    issues.push(e.receipt_pending ? { kind: 'Receipt pending', message: `${e.type} (${e.vendor ?? 'no vendor'}) added later is marked Receipt Pending.` } : { kind: 'No receipt', message: `${e.type} (${e.vendor ?? 'no vendor'}) added later has no receipt or document.` });
  }
  return issues;
}

export async function jobRoutes(app: FastifyInstance) {
  app.get('/api/jobs', async (req) => {
    const { ctx, user } = req;
    const names = userNames(ctx);
    let rows: JobRow[];
    if (isAccounting(user) || isAdmin(user)) rows = all<JobRow>(ctx.db, 'SELECT * FROM jobs ORDER BY created_at DESC');
    else if (isRequester(user)) rows = all<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE requester_id = ? ORDER BY created_at DESC', user.id);
    else rows = all<JobRow>(ctx.db, 'SELECT j.* FROM jobs j JOIN job_members m ON m.job_id = j.id WHERE m.user_id = ? ORDER BY j.created_at DESC', user.id);
    const jobs = rows.map((j) => {
      const mine = reportsOnJob(req, j);
      const base = { ...jobDto(j, user), requesterName: names.get(j.requester_id), reportCount: mine.length, submittedReports: mine.filter((r) => r.status === 'Submitted').length };
      if (!isAccounting(user)) return base;
      const inv = get<{ id: string; status: string; number: string }>(ctx.db, 'SELECT id, status, number FROM invoices WHERE job_id = ?', j.id);
      return { ...base, invoice: inv ? { id: inv.id, status: inv.status, number: inv.number } : null, openIssues: documentationIssues(ctx, j.id).length };
    });
    return { jobs };
  });

  // An employee types the number they were given and gets back that one open job. There is no list to browse.
  app.get('/api/jobs/lookup', async (req) => {
    const { ctx, user } = req;
    if (user.role !== 'employee' && !isRequester(user)) throw notFound();
    const number = str((req.query as { number?: string }).number);
    if (!number) throw badRequest('Enter the job number you were given.');
    if (ctx.lookupLimiter.blocked(user.id)) throw new HttpError(429, 'too_many_attempts', 'Too many job numbers tried. Wait a few minutes and try again.');
    const job = get<JobRow>(ctx.db, "SELECT * FROM jobs WHERE lower(job_number) = lower(?) AND status = 'Open'", number);
    if (!job) {
      ctx.lookupLimiter.fail(user.id);
      return { job: null };
    }
    return { job: { id: job.id, jobNumber: job.job_number, company: job.company, location: job.location, customerPo: job.customer_po } };
  });

  // Real counts for the Accounting work queue.
  app.get('/api/accounting/summary', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const n = (sql: string) => get<{ n: number }>(ctx.db, sql)!.n;
    return {
      requestsToAssign: n("SELECT COUNT(*) AS n FROM job_requests WHERE status = 'Submitted'"),
      requestsWaiting: n("SELECT COUNT(*) AS n FROM job_requests WHERE status = 'Needs Information'"),
      openJobs: n("SELECT COUNT(*) AS n FROM jobs WHERE status = 'Open'"),
      openJobsFlagged: n("SELECT COUNT(*) AS n FROM jobs WHERE status = 'Open' AND billing_flag IS NOT NULL"),
      closedJobs: n("SELECT COUNT(*) AS n FROM jobs WHERE status = 'Closed'"),
      closedNeedingInvoice: n("SELECT COUNT(*) AS n FROM jobs j WHERE j.status = 'Closed' AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.job_id = j.id)"),
      invoices: n('SELECT COUNT(*) AS n FROM invoices'),
      invoicesNeedingAction: n("SELECT COUNT(*) AS n FROM invoices WHERE status IN ('Draft','Returned','Ready to Send')"),
      rateSheets: n('SELECT COUNT(DISTINCT family_id) AS n FROM rate_sheets'),
    };
  });

  app.get('/api/jobs/:id', async (req) => {
    const { ctx, user } = req;
    const job = visibleJob(req, (req.params as { id: string }).id);
    const names = userNames(ctx);
    const reports = reportsOnJob(req, job).map((r) => reportSummary(r, names));
    const expenses = expensesOnJob(req, job).map((e) => expenseDto(e, names.get(e.owner_id)));
    const documents = documentsOnJob(req, job).map((d) => documentDto(d, names.get(d.uploader_id)));
    const out: Record<string, unknown> = { job: jobDto(job, user), requesterName: names.get(job.requester_id), reports, expenses, documents };
    if (isAccounting(user)) {
      out.issues = documentationIssues(ctx, job.id);
      out.invoice = get(ctx.db, 'SELECT id, number, status, version FROM invoices WHERE job_id = ?', job.id) ?? null;
    }
    return out;
  });

  app.post('/api/jobs/:id/close', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const job = visibleJob(req, (req.params as { id: string }).id);
    if (job.status === 'Closed') return { job: jobDto(job, user), issues: documentationIssues(ctx, job.id), duplicate: true };
    // Whether a missing receipt blocks closeout is B&P's call; until they decide, it is shown, not enforced.
    const issues = documentationIssues(ctx, job.id);
    tx(ctx.db, () => {
      run(ctx.db, "UPDATE jobs SET status = 'Closed', closed_at = ?, closed_by = ? WHERE id = ?", iso(ctx), user.id, job.id);
      audit(ctx, user, 'job.close', 'job', job.id, job.id, { jobNumber: job.job_number, documentationIssues: issues.length });
    });
    return { job: jobDto(get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', job.id)!, user), issues, duplicate: false };
  });

  app.get('/api/jobs/:id/audit', async (req) => {
    requireRole(req.user, 'accounting', 'admin');
    const job = visibleJob(req, (req.params as { id: string }).id);
    return { events: all(req.ctx.db, 'SELECT * FROM audit WHERE job_id = ? ORDER BY id DESC', job.id) };
  });

}

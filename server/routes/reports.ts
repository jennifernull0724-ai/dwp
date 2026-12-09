import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { all, get, nextCounter, run, tx } from '../db';
import { HttpError, audit, badRequest, canSeeDocument, conflict, forbidden, isAccounting, isAdmin, isRequester, iso, jobDto, notFound, num, str, visibleJob, visibleReport } from '../context';
import type { DocumentRow, JobRow, ReportRow } from '../context';
import { documentDto, documentsOnJob, expenseDto, expensesOnJob, reportSummary, reportsOnJob, userNames } from './jobs';
import { sha256 } from '../security';
import { sniffMime } from '../receipts';
import { DOCUMENT_TYPES, EXPENSE_TYPES, MAX_RECEIPT_BYTES, RECEIPT_MIME_TYPES } from '../../shared/constants';
import { normalizeContent, submissionIssues } from '../../shared/report';

const reportContent = (r: ReportRow) => normalizeContent(JSON.parse(r.content));

export async function reportRoutes(app: FastifyInstance) {
  /** Employees and helpers work on open jobs only; the job must be one they can reach. */
  const openJobFor = (req: import('fastify').FastifyRequest, body: { jobId?: string; jobNumber?: string }): JobRow => {
    const { ctx, user } = req;
    let job: JobRow | undefined;
    if (str(body.jobNumber)) {
      if (ctx.lookupLimiter.blocked(user.id)) throw new HttpError(429, 'too_many_attempts', 'Too many job numbers tried. Wait a few minutes and try again.');
      job = get<JobRow>(ctx.db, "SELECT * FROM jobs WHERE lower(job_number) = lower(?) AND status = 'Open'", str(body.jobNumber));
      if (!job) {
        ctx.lookupLimiter.fail(user.id);
        throw badRequest('No open job has that number. Check the number you were given.');
      }
    } else {
      job = visibleJob(req, str(body.jobId));
    }
    if (job.status !== 'Open') throw conflict('job_closed', 'That job is closed. Ask Accounting if work still needs to be recorded.');
    return job;
  };

  app.post('/api/reports', async (req) => {
    const { ctx, user } = req;
    if (user.role !== 'employee' && !isRequester(user)) throw forbidden('Only employees, Account Managers and White Hats create daily work reports.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const job = openJobFor(req, b as { jobId?: string; jobNumber?: string });
    const workDate = str(b.workDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw badRequest('Enter the work date.');
    let employeeId = user.id;
    if (isRequester(user)) {
      employeeId = str(b.employeeId);
      const emp = get<{ id: string }>(ctx.db, "SELECT id FROM users WHERE id = ? AND role = 'employee' AND active = 1", employeeId);
      if (!emp) throw badRequest('Choose the employee this report documents.');
    }
    const existing = get<ReportRow>(ctx.db, 'SELECT * FROM reports WHERE job_id = ? AND employee_id = ? AND work_date = ?', job.id, employeeId, workDate);
    if (existing) {
      const mine = existing.employee_id === user.id || existing.entered_by_id === user.id;
      throw conflict('exists', 'A report for that employee and date already exists on this job.', mine ? { reportId: existing.id } : undefined);
    }
    const content = normalizeContent(b.content);
    const id = randomUUID();
    tx(ctx.db, () => {
      const now = iso(ctx);
      const number = `DWR-${String(nextCounter(ctx.db, 'report')).padStart(5, '0')}`;
      // Saving the first draft under the job number is what links the employee to the job.
      run(ctx.db, 'INSERT OR IGNORE INTO job_members (job_id, user_id, linked_at) VALUES (?,?,?)', job.id, employeeId, now);
      run(ctx.db, "INSERT INTO reports (id, number, job_id, employee_id, entered_by_id, work_date, status, content, created_at, updated_at) VALUES (?,?,?,?,?,?,'Draft',?,?,?)", id, number, job.id, employeeId, user.id, workDate, JSON.stringify(content), now, now);
      audit(ctx, user, 'report.create', 'report', id, job.id, { number, onBehalfOf: employeeId !== user.id ? employeeId : undefined });
    });
    return { report: await reportDetail(req, id) };
  });

  async function reportDetail(req: import('fastify').FastifyRequest, id: string) {
    const { ctx, user } = req;
    const r = visibleReport(req, id);
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', r.job_id)!;
    const names = userNames(ctx);
    const docs = all<DocumentRow>(ctx.db, 'SELECT * FROM documents WHERE job_id = ? AND (report_id = ? OR expense_id IN (SELECT id FROM expenses WHERE report_id = ?)) ORDER BY created_at', job.id, r.id, r.id).filter((d) => canSeeDocument(req, d));
    const extra = all<Record<string, unknown>>(ctx.db, 'SELECT * FROM expenses WHERE report_id = ? ORDER BY created_at', r.id).filter((e) => expensesOnJob(req, job).some((x) => x.id === e.id));
    return {
      ...reportSummary(r, names),
      content: reportContent(r),
      job: { id: job.id, jobNumber: job.job_number, status: job.status, company: job.company, location: job.location, customerPo: job.customer_po },
      documents: docs.map((d) => documentDto(d, names.get(d.uploader_id))),
      addedExpenses: extra.map((e) => expenseDto(e as never, names.get(e.owner_id as string))),
      editable: r.status === 'Draft' && job.status === 'Open' && (r.employee_id === user.id || r.entered_by_id === user.id),
    };
  }

  app.get('/api/reports/:id', async (req) => ({ report: await reportDetail(req, (req.params as { id: string }).id) }));

  app.put('/api/reports/:id', async (req) => {
    const { ctx, user } = req;
    const r = visibleReport(req, (req.params as { id: string }).id);
    if (r.employee_id !== user.id && r.entered_by_id !== user.id) throw notFound();
    if (r.status !== 'Draft') throw conflict('locked', 'This report was submitted and signed. It can no longer be changed.');
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', r.job_id)!;
    if (job.status !== 'Open') throw conflict('job_closed', 'This job is closed.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const workDate = str(b.workDate) || r.work_date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) throw badRequest('Enter the work date.');
    if (workDate !== r.work_date && get(ctx.db, 'SELECT 1 AS x FROM reports WHERE job_id = ? AND employee_id = ? AND work_date = ?', r.job_id, r.employee_id, workDate)) throw conflict('exists', 'A report for that employee and date already exists on this job.');
    run(ctx.db, 'UPDATE reports SET content = ?, work_date = ?, updated_at = ? WHERE id = ?', JSON.stringify(normalizeContent(b.content)), workDate, iso(ctx), r.id);
    return { report: await reportDetail(req, r.id) };
  });

  app.post('/api/reports/:id/submit', async (req) => {
    const { ctx, user } = req;
    const r = visibleReport(req, (req.params as { id: string }).id);
    if (r.employee_id !== user.id && r.entered_by_id !== user.id) throw notFound();
    if (r.status === 'Submitted') return { report: await reportDetail(req, r.id), duplicate: true };
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', r.job_id)!;
    if (job.status !== 'Open') throw conflict('job_closed', 'This job is closed.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    // The client sends what is on screen; it is saved and checked in one step so the signed copy is exactly what was reviewed.
    const content = b.content === undefined ? reportContent(r) : normalizeContent(b.content);
    const issues = submissionIssues(content);
    if (issues.length) throw badRequest(issues[0], issues);
    tx(ctx.db, () => {
      const now = iso(ctx);
      run(ctx.db, "UPDATE reports SET content = ?, status = 'Submitted', submitted_at = ?, updated_at = ? WHERE id = ? AND status = 'Draft'", JSON.stringify(content), now, now, r.id);
      audit(ctx, user, 'report.submit', 'report', r.id, r.job_id, { number: r.number });
    });
    return { report: await reportDetail(req, r.id), duplicate: false };
  });

  app.get('/api/jobs/:id/reports.csv', async (req, reply) => {
    const job = visibleJob(req, (req.params as { id: string }).id);
    const names = userNames(req.ctx);
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = reportsOnJob(req, job).map((r) => [r.number, job.job_number, r.work_date, r.status, names.get(r.employee_id), names.get(r.entered_by_id)].map(esc).join(','));
    reply.header('Content-Type', 'text/csv').header('Content-Disposition', `attachment; filename="${job.job_number.replace(/[^\w-]/g, '_')}-reports.csv"`);
    return ['Report,Job,Work date,Status,Employee,Entered by', ...rows].join('\n');
  });

  // Expenses added after a report is signed. They are separate job records and never change the signed report.
  app.post('/api/jobs/:id/expenses', async (req) => {
    const { ctx, user } = req;
    const job = visibleJob(req, (req.params as { id: string }).id);
    if (isAccounting(user) || isAdmin(user)) throw forbidden('Employees, Account Managers and White Hats add expenses.');
    if (job.status !== 'Open') throw conflict('job_closed', 'This job is closed.');
    const b = (req.body ?? {}) as Record<string, unknown>;
    const type = str(b.type);
    if (!(EXPENSE_TYPES as readonly string[]).includes(type)) throw badRequest('Choose an expense type.');
    const amount = num(b.amount);
    const days = num(b.days);
    const employeeName = str(b.employeeName);
    const vendor = str(b.vendor);
    if (type === 'Per Diem') {
      if (!employeeName) throw badRequest('Enter the employee for per diem.');
      if (days == null || days <= 0) throw badRequest('Enter the eligible days.');
    } else {
      if (!vendor) throw badRequest('Enter the vendor.');
      if (amount == null || amount < 0) throw badRequest('Enter the amount.');
    }
    let reportId: string | null = str(b.reportId) || null;
    if (reportId) {
      const r = visibleReport(req, reportId);
      if (r.job_id !== job.id) throw badRequest('That report is on a different job.');
    }
    const id = randomUUID();
    tx(ctx.db, () => {
      run(ctx.db, 'INSERT INTO expenses (id, job_id, report_id, owner_id, entered_by_id, type, vendor, description, amount, employee_name, days, receipt_pending, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', id, job.id, reportId, user.id, user.id, type, vendor || null, str(b.description) || null, amount, employeeName || null, days, b.receiptPending === true ? 1 : 0, iso(ctx));
      audit(ctx, user, 'expense.add', 'expense', id, job.id, { type, reportId });
    });
    return { expense: expenseDto(get(ctx.db, 'SELECT * FROM expenses WHERE id = ?', id) as never, user.name) };
  });

  app.post('/api/jobs/:id/documents', async (req) => {
    const { ctx, user } = req;
    const job = visibleJob(req, (req.params as { id: string }).id);
    if (isAccounting(user) || isAdmin(user)) throw forbidden('Employees, Account Managers and White Hats add documents.');
    if (job.status !== 'Open') throw conflict('job_closed', 'This job is closed.');
    const file = await req.file();
    if (!file) throw badRequest('Choose a file to upload.');
    const field = (n: string) => str((file.fields[n] as { value?: unknown } | undefined)?.value);
    const docType = field('docType') || 'Receipt';
    if (!(DOCUMENT_TYPES as readonly string[]).includes(docType)) throw badRequest('Choose a document type.');
    const buf = await file.toBuffer();
    if (file.file.truncated || buf.length > MAX_RECEIPT_BYTES) throw new HttpError(413, 'too_large', 'That file is too large (15 MB maximum).');
    if (buf.length === 0) throw badRequest('That file is empty.');
    const mime = sniffMime(buf);
    if (!mime || !(RECEIPT_MIME_TYPES as readonly string[]).includes(mime)) throw badRequest('Upload a photo (JPG, PNG, HEIC, WebP) or a PDF.');

    let owner = user.id;
    const reportId = field('reportId') || null;
    const entryId = field('entryId') || null;
    const expenseId = field('expenseId') || null;
    if (reportId) {
      const r = visibleReport(req, reportId);
      if (r.job_id !== job.id) throw badRequest('That report is on a different job.');
      owner = r.employee_id;
    }
    if (expenseId) {
      const e = expensesOnJob(req, job).find((x) => x.id === expenseId);
      if (!e) throw notFound();
      owner = e.owner_id;
    }
    const digest = sha256(buf);
    const dup = get<DocumentRow>(ctx.db, 'SELECT * FROM documents WHERE job_id = ? AND owner_id = ? AND sha256 = ? AND COALESCE(report_id,\'\') = ? AND COALESCE(entry_id,\'\') = ? AND COALESCE(expense_id,\'\') = ?', job.id, owner, digest, reportId ?? '', entryId ?? '', expenseId ?? '');
    if (dup) return { document: documentDto(dup, user.name), duplicate: true };

    const id = randomUUID();
    const storageKey = `${job.id}/${id}`;
    await ctx.receipts.put(storageKey, buf);
    const filename = (file.filename || 'document').replace(/[^\w.\- ()]/g, '_').slice(0, 120);
    tx(ctx.db, () => {
      run(ctx.db, 'INSERT INTO documents (id, job_id, report_id, entry_id, expense_id, owner_id, uploader_id, doc_type, filename, mime, size, sha256, storage_key, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, job.id, reportId, entryId, expenseId, owner, user.id, docType, filename, mime, buf.length, digest, storageKey, iso(ctx));
      audit(ctx, user, 'document.upload', 'document', id, job.id, { filename, docType, reportId, expenseId });
    });
    return { document: documentDto(get<DocumentRow>(ctx.db, 'SELECT * FROM documents WHERE id = ?', id)!, user.name), duplicate: false };
  });

  const visibleDocument = (req: import('fastify').FastifyRequest, id: string) => {
    const d = get<DocumentRow>(req.ctx.db, 'SELECT * FROM documents WHERE id = ?', id);
    if (!d || !canSeeDocument(req, d)) throw notFound();
    return d;
  };

  app.get('/api/documents/:id', async (req, reply) => {
    const d = visibleDocument(req, (req.params as { id: string }).id);
    const data = await req.ctx.receipts.get(d.storage_key);
    if (!data) throw notFound();
    const download = (req.query as { download?: string }).download === '1';
    audit(req.ctx, req.user, download ? 'document.download' : 'document.view', 'document', d.id, d.job_id);
    reply
      .header('Content-Type', d.mime)
      .header('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${d.filename.replace(/"/g, '')}"`)
      .header('Content-Length', data.length)
      .header('Cache-Control', 'private, no-store');
    return reply.send(data);
  });

  app.delete('/api/documents/:id', async (req) => {
    const { ctx, user } = req;
    const d = visibleDocument(req, (req.params as { id: string }).id);
    if (d.uploader_id !== user.id) throw forbidden();
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', d.job_id)!;
    const report = d.report_id ? get<ReportRow>(ctx.db, 'SELECT * FROM reports WHERE id = ?', d.report_id) : undefined;
    if (job.status !== 'Open' || (report && report.status !== 'Draft')) throw conflict('locked', 'Documents on a submitted report or closed job are kept for the record.');
    tx(ctx.db, () => {
      run(ctx.db, 'DELETE FROM documents WHERE id = ?', d.id);
      audit(ctx, user, 'document.remove', 'document', d.id, d.job_id, { filename: d.filename });
    });
    return { ok: true };
  });

  void documentsOnJob;
  void jobDto;
}

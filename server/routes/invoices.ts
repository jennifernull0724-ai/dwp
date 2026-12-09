import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { all, get, nextCounter, run, tx } from '../db';
import type { Db } from '../db';
import { audit, badRequest, conflict, forbidden, iso, notFound, num, requireRole, round2, str } from '../context';
import type { Ctx, DocumentRow, JobRow, ReportRow } from '../context';
import { buildDraftLines } from '../invoicing';
import { documentDto, reportSummary, userNames } from './jobs';

interface InvoiceRow {
  id: string;
  number: string;
  job_id: string;
  status: 'Draft' | 'Pending Approval' | 'Returned' | 'Ready to Send' | 'Sent';
  version: number;
  total: number;
  approved_version: number | null;
  bill_to: string | null;
  po: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  sage_ref: string | null;
  sage_note: string | null;
  sent_at: string | null;
}

interface LineRow {
  id: string;
  invoice_id: string;
  kind: string;
  source_key: string;
  report_id: string | null;
  expense_id: string | null;
  description: string;
  quantity: number;
  unit: string;
  rate: number | null;
  amount: number;
  item_code: string | null;
  flag: string | null;
  work_date: string | null;
}

interface ApprovalRow {
  id: string;
  invoice_id: string;
  approver_id: string;
  version: number;
  status: 'Pending' | 'Approved' | 'Returned' | 'Cleared';
  note: string | null;
  requested_by: string;
  requested_at: string;
  decided_at: string | null;
}

const needsPrice = (l: LineRow) => l.rate == null && !l.kind.endsWith('-info');
const inFlight = new Set<string>();

function recalc(ctx: Ctx, inv: InvoiceRow) {
  const total = round2(all<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE invoice_id = ?', inv.id).reduce((s, l) => s + l.amount, 0));
  run(ctx.db, 'UPDATE invoices SET total = ?, updated_at = ? WHERE id = ?', total, iso(ctx), inv.id);
  return total;
}

function snapshot(ctx: Ctx, inv: InvoiceRow, userId: string) {
  const fresh = get<InvoiceRow>(ctx.db, 'SELECT * FROM invoices WHERE id = ?', inv.id)!;
  const lines = all<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE invoice_id = ?', inv.id);
  run(ctx.db, 'INSERT OR REPLACE INTO invoice_versions (invoice_id, version, total, lines, created_by, created_at) VALUES (?,?,?,?,?,?)', inv.id, fresh.version, fresh.total, JSON.stringify(lines), userId, iso(ctx));
}

/** Documents that back a line: the files on its report entry, or on the expense it came from. */
function linesDocs(db: Db, l: LineRow): DocumentRow[] {
  const entryId = l.source_key.includes(':') && !l.source_key.startsWith('expense:') ? l.source_key.split(':')[1] : null;
  return all<DocumentRow>(db, 'SELECT * FROM documents WHERE (report_id = ? AND entry_id = ?) OR (expense_id = ? AND expense_id IS NOT NULL)', l.report_id ?? '', entryId ?? '', l.expense_id ?? '');
}

export async function invoiceRoutes(app: FastifyInstance) {
  const load = (ctx: Ctx, id: string) => {
    const inv = get<InvoiceRow>(ctx.db, 'SELECT * FROM invoices WHERE id = ?', id);
    if (!inv) throw notFound();
    return inv;
  };

  const accountingDto = (ctx: Ctx, inv: InvoiceRow) => {
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', inv.job_id)!;
    const names = userNames(ctx);
    const lines = all<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY work_date, rowid', inv.id);
    const reports = new Map(all<ReportRow>(ctx.db, 'SELECT * FROM reports WHERE job_id = ?', inv.job_id).map((r) => [r.id, r]));
    const approvals = all<ApprovalRow>(ctx.db, 'SELECT * FROM invoice_approvals WHERE invoice_id = ? ORDER BY requested_at, rowid', inv.id);
    return {
      id: inv.id,
      number: inv.number,
      status: inv.status,
      version: inv.version,
      total: inv.total,
      approvedVersion: inv.approved_version,
      billTo: inv.bill_to,
      po: inv.po,
      job: { id: job.id, jobNumber: job.job_number, company: job.company, location: job.location, approvedPricing: job.approved_pricing, requesterId: job.requester_id, requesterName: names.get(job.requester_id) },
      lines: lines.map((l) => ({
        id: l.id,
        kind: l.kind,
        description: l.description,
        quantity: l.quantity,
        unit: l.unit,
        rate: l.rate,
        amount: l.amount,
        itemCode: l.item_code,
        flag: l.flag,
        needsPrice: needsPrice(l),
        workDate: l.work_date,
        reportId: l.report_id,
        reportNumber: l.report_id ? reports.get(l.report_id)?.number : null,
        documents: linesDocs(ctx.db, l).map((d) => documentDto(d)),
      })),
      approvals: approvals.map((a) => ({ id: a.id, approverId: a.approver_id, approverName: names.get(a.approver_id), version: a.version, status: a.status, note: a.note, requestedAt: a.requested_at, decidedAt: a.decided_at })),
      sageStatus: inv.status === 'Sent' ? `Sent to Sage Intacct. Reference ${inv.sage_ref}.` : inv.sage_note,
      sageEnabled: ctx.sageEnabled,
      updatedAt: inv.updated_at,
    };
  };

  app.get('/api/invoices', async (req) => {
    const { ctx } = req;
    requireRole(req.user, 'accounting');
    const names = userNames(ctx);
    const rows = all<InvoiceRow & { job_number: string; company: string }>(ctx.db, 'SELECT i.*, j.job_number, j.company FROM invoices i JOIN jobs j ON j.id = i.job_id ORDER BY i.updated_at DESC');
    return {
      invoices: rows.map((i) => ({
        id: i.id,
        number: i.number,
        status: i.status,
        version: i.version,
        total: i.total,
        jobId: i.job_id,
        jobNumber: i.job_number,
        company: i.company,
        updatedAt: i.updated_at,
        pendingApprovers: all<ApprovalRow>(ctx.db, "SELECT * FROM invoice_approvals WHERE invoice_id = ? AND status = 'Pending'", i.id).map((a) => names.get(a.approver_id)),
        sageStatus: i.status === 'Sent' ? `Sent. Reference ${i.sage_ref}` : i.sage_note,
      })),
    };
  });

  app.get('/api/invoices/:id', async (req) => {
    requireRole(req.user, 'accounting');
    return { invoice: accountingDto(req.ctx, load(req.ctx, (req.params as { id: string }).id)) };
  });

  // The draft is built from the closed job's signed reports. Asking again returns the same draft.
  app.post('/api/jobs/:id/invoice', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', (req.params as { id: string }).id);
    if (!job) throw notFound();
    if (job.status !== 'Closed') throw conflict('job_open', 'Close the job before preparing an invoice.');
    const existing = get<InvoiceRow>(ctx.db, 'SELECT * FROM invoices WHERE job_id = ?', job.id);
    if (existing) return { invoice: accountingDto(ctx, existing), duplicate: true };
    const lines = buildDraftLines(ctx, job);
    const id = randomUUID();
    tx(ctx.db, () => {
      const now = iso(ctx);
      const number = `INV-${String(nextCounter(ctx.db, 'invoice')).padStart(4, '0')}`;
      run(ctx.db, "INSERT INTO invoices (id, number, job_id, status, version, total, bill_to, po, idempotency_key, created_by, created_at, updated_at) VALUES (?,?,?,'Draft',1,0,?,?,?,?,?,?)", id, number, job.id, job.company, job.customer_po, `invoice:${job.id}`, user.id, now, now);
      for (const l of lines) {
        run(ctx.db, 'INSERT INTO invoice_lines (id, invoice_id, kind, source_key, report_id, expense_id, description, quantity, unit, rate, amount, item_code, flag, work_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', randomUUID(), id, l.kind, l.sourceKey, l.reportId, l.expenseId, l.description, l.quantity, l.unit, l.rate, l.amount, l.itemCode, l.flag, l.workDate);
      }
      const inv = get<InvoiceRow>(ctx.db, 'SELECT * FROM invoices WHERE id = ?', id)!;
      recalc(ctx, inv);
      snapshot(ctx, inv, user.id);
      audit(ctx, user, 'invoice.draft', 'invoice', id, job.id, { number, lines: lines.length });
    });
    return { invoice: accountingDto(ctx, load(ctx, id)), duplicate: false };
  });

  /** Any change after the draft went out for approval is a new version that has to be approved again. */
  const revise = (ctx: Ctx, inv: InvoiceRow, userId: string, what: string) => {
    if (inv.status === 'Sent') throw conflict('sent', 'This invoice was already sent.');
    const hadApproval = !!get(ctx.db, 'SELECT 1 AS x FROM invoice_approvals WHERE invoice_id = ? AND version = ?', inv.id, inv.version);
    if (hadApproval) {
      run(ctx.db, "UPDATE invoice_approvals SET status = 'Cleared', decided_at = ? WHERE invoice_id = ? AND status = 'Pending'", iso(ctx), inv.id);
      run(ctx.db, "UPDATE invoices SET version = version + 1, status = 'Draft', approved_version = NULL WHERE id = ?", inv.id);
    }
    recalc(ctx, inv);
    snapshot(ctx, inv, userId);
    audit(ctx, null, 'invoice.revise', 'invoice', inv.id, inv.job_id, { what, newVersion: hadApproval });
  };

  app.put('/api/invoices/:id/lines/:lineId', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const inv = load(ctx, (req.params as { id: string }).id);
    const l = get<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE id = ? AND invoice_id = ?', (req.params as { lineId: string }).lineId, inv.id);
    if (!l) throw notFound();
    const b = (req.body ?? {}) as Record<string, unknown>;
    const quantity = b.quantity === undefined ? l.quantity : num(b.quantity);
    const rate = b.rate === undefined ? l.rate : num(b.rate);
    if (quantity == null || quantity < 0) throw badRequest('Enter a valid quantity.');
    if (rate != null && rate < 0) throw badRequest('Enter a valid rate.');
    const description = str(b.description) || l.description;
    const cleared = b.resolveFlag === true;
    tx(ctx.db, () => {
      run(ctx.db, 'UPDATE invoice_lines SET quantity = ?, rate = ?, amount = ?, description = ?, flag = ? WHERE id = ?', quantity, rate, rate == null ? 0 : round2(quantity * rate), description, cleared || rate !== l.rate || quantity !== l.quantity ? (cleared ? null : l.flag) : l.flag, l.id);
      revise(ctx, inv, user.id, 'line edited');
    });
    return { invoice: accountingDto(ctx, load(ctx, inv.id)) };
  });

  app.post('/api/invoices/:id/lines', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const inv = load(ctx, (req.params as { id: string }).id);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const description = str(b.description);
    const quantity = num(b.quantity);
    const rate = num(b.rate);
    if (!description || quantity == null || rate == null) throw badRequest('Enter a description, quantity and rate.');
    tx(ctx.db, () => {
      run(ctx.db, "INSERT INTO invoice_lines (id, invoice_id, kind, source_key, description, quantity, unit, rate, amount, flag) VALUES (?,?,'Manual',?,?,?,?,?,?,'Added by Accounting')", randomUUID(), inv.id, `manual:${randomUUID()}`, description, quantity, str(b.unit) || 'ea', rate, round2(quantity * rate));
      revise(ctx, inv, user.id, 'line added');
    });
    return { invoice: accountingDto(ctx, load(ctx, inv.id)) };
  });

  app.delete('/api/invoices/:id/lines/:lineId', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const inv = load(ctx, (req.params as { id: string }).id);
    const l = get<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE id = ? AND invoice_id = ?', (req.params as { lineId: string }).lineId, inv.id);
    if (!l) throw notFound();
    tx(ctx.db, () => {
      run(ctx.db, 'DELETE FROM invoice_lines WHERE id = ?', l.id);
      revise(ctx, inv, user.id, 'line removed');
    });
    return { invoice: accountingDto(ctx, load(ctx, inv.id)) };
  });

  app.post('/api/invoices/:id/send-for-approval', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const inv = load(ctx, (req.params as { id: string }).id);
    if (inv.status !== 'Draft' && inv.status !== 'Returned') throw conflict('wrong_state', 'This invoice is not waiting to be sent for approval.');
    const unpriced = all<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE invoice_id = ?', inv.id).filter(needsPrice);
    if (unpriced.length) throw conflict('unpriced', `Price ${unpriced.length} line${unpriced.length === 1 ? '' : 's'} before sending for approval.`);
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', inv.job_id)!;
    const extra = Array.isArray((req.body as { approverIds?: unknown })?.approverIds) ? ((req.body as { approverIds: unknown[] }).approverIds as unknown[]).map(str).filter(Boolean) : [];
    const ids = [...new Set([job.requester_id, ...extra])];
    for (const id of ids) {
      if (!get(ctx.db, "SELECT 1 AS x FROM users WHERE id = ? AND active = 1 AND role IN ('manager','whitehat','employee')", id)) throw badRequest('Choose approvers from the list.');
    }
    tx(ctx.db, () => {
      const now = iso(ctx);
      snapshot(ctx, inv, user.id);
      for (const id of ids) run(ctx.db, "INSERT INTO invoice_approvals (id, invoice_id, approver_id, version, status, requested_by, requested_at) VALUES (?,?,?,?,'Pending',?,?)", randomUUID(), inv.id, id, inv.version, user.id, now);
      run(ctx.db, "UPDATE invoices SET status = 'Pending Approval', updated_at = ? WHERE id = ?", now, inv.id);
      audit(ctx, user, 'invoice.send_for_approval', 'invoice', inv.id, inv.job_id, { version: inv.version, approvers: ids });
    });
    return { invoice: accountingDto(ctx, load(ctx, inv.id)) };
  });

  // ---- Approver side: total, scope, quantities, signed reports and documents. No rates or unit prices. ----
  const myApproval = (req: import('fastify').FastifyRequest, id: string) => {
    const a = get<ApprovalRow>(req.ctx.db, 'SELECT * FROM invoice_approvals WHERE id = ? AND approver_id = ?', id, req.user.id);
    if (!a) throw notFound();
    return a;
  };

  app.get('/api/approvals', async (req) => {
    const { ctx, user } = req;
    const rows = all<ApprovalRow & { job_number: string; company: string; total: number; inv_version: number; inv_status: string }>(
      ctx.db,
      `SELECT a.*, j.job_number, j.company, i.total, i.version AS inv_version, i.status AS inv_status
         FROM invoice_approvals a JOIN invoices i ON i.id = a.invoice_id JOIN jobs j ON j.id = i.job_id
        WHERE a.approver_id = ? ORDER BY a.requested_at DESC`,
      user.id,
    );
    return {
      approvals: rows.map((a) => ({ id: a.id, jobNumber: a.job_number, company: a.company, status: a.status, version: a.version, total: a.status === 'Cleared' ? null : a.total, requestedAt: a.requested_at, decidedAt: a.decided_at })),
    };
  });

  app.get('/api/approvals/:id', async (req) => {
    const { ctx } = req;
    const a = myApproval(req, (req.params as { id: string }).id);
    const inv = load(ctx, a.invoice_id);
    const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', inv.job_id)!;
    const head = { id: a.id, status: a.status, version: a.version, note: a.note, jobNumber: job.job_number };
    if (a.status === 'Cleared' || a.version !== inv.version) return { approval: { ...head, cleared: true } };
    const lines = all<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY work_date, rowid', inv.id);
    const reportIds = [...new Set(lines.map((l) => l.report_id).filter((x): x is string => !!x))];
    const names = userNames(ctx);
    const reports = reportIds.map((rid) => get<ReportRow>(ctx.db, "SELECT * FROM reports WHERE id = ? AND status = 'Submitted'", rid)).filter((r): r is ReportRow => !!r).map((r) => reportSummary(r, names));
    const docs = lines.flatMap((l) => linesDocs(ctx.db, l));
    const unique = [...new Map(docs.map((d) => [d.id, d])).values()];
    return {
      approval: {
        ...head,
        cleared: false,
        finalTotal: inv.total,
        invoiceNumber: inv.number,
        company: job.company,
        location: job.location,
        po: job.customer_po,
        scope: job.scope,
        quantities: lines.filter((l) => l.kind !== 'Agreed').map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit })),
        reports,
        documents: unique.map((d) => documentDto(d, names.get(d.uploader_id))),
      },
    };
  });

  const decidable = (ctx: Ctx, a: ApprovalRow) => {
    const inv = load(ctx, a.invoice_id);
    if (a.status !== 'Pending') {
      throw conflict('not_pending', a.status === 'Cleared' ? 'This approval is no longer needed.' : 'You already responded to this approval.');
    }
    if (inv.status !== 'Pending Approval' || a.version !== inv.version) throw conflict('not_pending', 'This approval is no longer needed.');
    return inv;
  };

  app.post('/api/approvals/:id/approve', async (req) => {
    const { ctx, user } = req;
    const a = myApproval(req, (req.params as { id: string }).id);
    const inv = decidable(ctx, a);
    tx(ctx.db, () => {
      const now = iso(ctx);
      run(ctx.db, "UPDATE invoice_approvals SET status = 'Approved', decided_at = ? WHERE id = ?", now, a.id);
      // One approval is enough: the other named approver's pending action is cleared.
      run(ctx.db, "UPDATE invoice_approvals SET status = 'Cleared', decided_at = ? WHERE invoice_id = ? AND status = 'Pending' AND id != ?", now, inv.id, a.id);
      run(ctx.db, "UPDATE invoices SET status = 'Ready to Send', approved_version = ?, updated_at = ? WHERE id = ?", a.version, now, inv.id);
      audit(ctx, user, 'invoice.approve', 'invoice', inv.id, inv.job_id, { version: a.version });
    });
    return { ok: true };
  });

  app.post('/api/approvals/:id/return', async (req) => {
    const { ctx, user } = req;
    const a = myApproval(req, (req.params as { id: string }).id);
    const note = str((req.body as { note?: string } | undefined)?.note);
    if (!note) throw badRequest('Enter a note for Accounting.');
    const inv = decidable(ctx, a);
    tx(ctx.db, () => {
      const now = iso(ctx);
      run(ctx.db, "UPDATE invoice_approvals SET status = 'Returned', note = ?, decided_at = ? WHERE id = ?", note, now, a.id);
      run(ctx.db, "UPDATE invoice_approvals SET status = 'Cleared', decided_at = ? WHERE invoice_id = ? AND status = 'Pending' AND id != ?", now, inv.id, a.id);
      run(ctx.db, "UPDATE invoices SET status = 'Returned', updated_at = ? WHERE id = ?", now, inv.id);
      audit(ctx, user, 'invoice.return', 'invoice', inv.id, inv.job_id, { version: a.version });
    });
    return { ok: true };
  });

  // ---- Sending ----
  app.post('/api/invoices/:id/send', async (req) => {
    const { ctx, user } = req;
    requireRole(user, 'accounting');
    const inv = load(ctx, (req.params as { id: string }).id);
    if (inv.status === 'Sent') return { invoice: accountingDto(ctx, inv), duplicate: true };
    if (inv.status !== 'Ready to Send' || inv.approved_version !== inv.version) throw conflict('not_approved', 'The current version of this invoice has not been approved.');
    if (!ctx.sageEnabled) {
      const note = 'Demo: live Sage Intacct transfer is disabled. This invoice stays Ready to Send.';
      run(ctx.db, 'UPDATE invoices SET sage_note = ? WHERE id = ?', note, inv.id);
      throw conflict('sage_disabled', note);
    }
    if (inFlight.has(inv.id)) throw conflict('in_progress', 'This invoice is already being sent.');
    inFlight.add(inv.id);
    try {
      // A retry after an uncertain result first asks Sage whether the earlier attempt went through.
      const found = await ctx.sage.lookup(inv.idempotency_key);
      let reference: string | null = 'found' in found && found.found ? found.reference : null;
      if (!reference) {
        const job = get<JobRow>(ctx.db, 'SELECT * FROM jobs WHERE id = ?', inv.job_id)!;
        const lines = all<LineRow>(ctx.db, 'SELECT * FROM invoice_lines WHERE invoice_id = ?', inv.id);
        const sent = await ctx.sage.send({ idempotencyKey: inv.idempotency_key, invoiceNumber: inv.number, billTo: inv.bill_to ?? job.company, po: inv.po ?? undefined, jobNumber: job.job_number, total: inv.total, lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, unit: l.unit, rate: l.rate ?? 0, amount: l.amount })) });
        if (sent.outcome === 'confirmed') reference = sent.reference;
        else {
          run(ctx.db, 'UPDATE invoices SET sage_note = ? WHERE id = ?', sent.message, inv.id);
          throw conflict('sage_failed', sent.outcome === 'uncertain' ? `${sent.message} Check Sage before sending again.` : sent.message);
        }
      }
      tx(ctx.db, () => {
        run(ctx.db, "UPDATE invoices SET status = 'Sent', sage_ref = ?, sent_at = ?, sage_note = NULL, updated_at = ? WHERE id = ?", reference, iso(ctx), iso(ctx), inv.id);
        audit(ctx, user, 'invoice.sent', 'invoice', inv.id, inv.job_id, { reference });
      });
    } finally {
      inFlight.delete(inv.id);
    }
    return { invoice: accountingDto(ctx, load(ctx, inv.id)), duplicate: false };
  });

  void forbidden;
}

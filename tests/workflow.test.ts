import { beforeEach, describe, expect, it } from 'vitest';
import { as, makeEnv, today } from './helpers';
import type { Client } from './helpers';
import { get } from '../server/db';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

const request = (over: Record<string, unknown> = {}) => ({
  company: 'Union Pacific', contactName: 'Pat Lee', phone: '555-0100', email: 'pat@up.example',
  workDate: today(), location: 'Mile 42 Subdivision', scope: 'Track repair', whiteHatName: 'Whitney Hale',
  requestedPricing: 'Rate Sheet', workType: 'ER', officeLocation: 'Walls', submissionKey: crypto.randomUUID(), ...over,
});

const signed = (over: Record<string, unknown> = {}) => ({
  scope: 'Replaced ties',
  equipment: [{ id: 'e1', description: 'Excavator', totalHours: 8, billableHours: 8, operatorName: 'Mike Dawson' }],
  labor: [{ id: 'l1', employeeName: 'Mike Dawson', classification: 'Foreman', totalHours: 8, billableHours: 8 }],
  expenses: [{ id: 'x1', type: 'Fuel', vendor: 'Pilot', amount: 120.5 }],
  signoff: { bpSignature: PNG, bpName: 'Mike Dawson', bpDate: today(), rrSignature: PNG, rrName: 'Pat Lee', rrDate: today(), rrPhone: '555-0100' },
  ...over,
});

let env: ReturnType<typeof makeEnv>;
let acct: Client, mgr: Client, hat: Client, e1: Client, e2: Client, admin: Client;
let e1Id: string;

beforeEach(async () => {
  env = makeEnv();
  [acct, mgr, hat, e1, e2, admin] = await Promise.all(['accounting', 'manager', 'whitehat', 'employee1', 'employee2', 'admin'].map((p) => as(env.app, p)));
  e1Id = (await e1.get('/api/auth/me')).json.user.id;
});

async function openJob(number = 'J-1001', pricing: Record<string, unknown> = {}) {
  const req = (await mgr.post('/api/job-requests', request({ submissionKey: `k-${number}` }))).json.request;
  const sheet = (await acct.post('/api/rate-sheets', { name: 'UP Class I', customer: 'Union Pacific', effectiveDate: '2020-01-01', items: [
    { description: 'Excavator', unit: 'hr', rate: 150 }, { description: 'Foreman', unit: 'hr', rate: 80 } ] })).json.sheet;
  const res = await acct.post(`/api/job-requests/${req.id}/assign`, { jobNumber: number, approvedPricing: 'Class I Rate Sheet', rateSheetId: sheet.id, ...pricing });
  return { req, sheet, job: res.json.job };
}

describe('demo', () => {
  it('starts with logins and no business records', async () => {
    const s = (await acct.get('/api/accounting/summary')).json;
    expect(Object.values(s).every((v) => v === 0)).toBe(true);
    expect((await mgr.get('/api/jobs')).json.jobs).toEqual([]);
    expect((await acct.get('/api/rate-sheets')).json.sheets).toEqual([]);
    expect((await acct.get('/api/invoices')).json.invoices).toEqual([]);
  });

  it('reset clears records but keeps logins', async () => {
    await openJob();
    expect((await mgr.post('/api/demo/reset')).status).toBe(200);
    expect((await acct.get('/api/jobs')).json.jobs).toEqual([]);
    expect((await as(env.app, 'accounting')).get).toBeTruthy();
  });
});

describe('request and assignment', () => {
  it('Accounting asks for more information and the same request is resubmitted', async () => {
    const r = (await mgr.post('/api/job-requests', request())).json.request;
    expect((await mgr.post(`/api/job-requests/${r.id}/request-info`, { note: 'x' })).status).toBe(403);
    expect((await acct.post(`/api/job-requests/${r.id}/request-info`, { note: 'Need PO number' })).status).toBe(200);
    const back = (await mgr.put(`/api/job-requests/${r.id}`, request({ scope: 'Track repair, PO 77' }))).json.request;
    expect(back.number).toBe(r.number);
    expect(back.status).toBe('Submitted');
    expect(back.revision).toBeGreaterThan(r.revision);
    const history = (await mgr.get(`/api/job-requests/${r.id}`)).json.history;
    expect(history.length).toBeGreaterThanOrEqual(3);
  });

  it('requires office location text for Other', async () => {
    const res = await mgr.post('/api/job-requests', request({ officeLocation: 'Other' }));
    expect(res.status).toBe(400);
  });

  it('assigns exactly one open job, even when repeated', async () => {
    const { req, job } = await openJob();
    expect(job.jobNumber).toBe('J-1001');
    const again = await acct.post(`/api/job-requests/${req.id}/assign`, { jobNumber: 'J-1001', approvedPricing: 'Class I Rate Sheet' });
    expect(again.json.duplicate).toBe(true);
    expect((await acct.get('/api/jobs')).json.jobs).toHaveLength(1);
  });

  it('flags unclear terms and keeps requested and approved pricing separate', async () => {
    const req = (await hat.post('/api/job-requests', request({ requestedPricing: 'Bid' }))).json.request;
    const { job } = (await acct.post(`/api/job-requests/${req.id}/assign`, { jobNumber: 'J-2', approvedPricing: 'Won Bid' })).json;
    expect(job.requestedPricing).toBe('Bid');
    expect(job.approvedPricing).toBe('Won Bid');
    expect(job.billingFlag).toMatch(/missing/i);
  });
});

describe('rate sheets', () => {
  it('are Accounting only', async () => {
    for (const c of [admin, mgr, e1]) expect((await c.get('/api/rate-sheets')).status).toBe(404);
  });

  it('a sheet in use saves a new effective-dated version', async () => {
    const { sheet } = await openJob();
    const items = [{ description: 'Excavator', unit: 'hr', rate: 175 }];
    const same = await acct.put(`/api/rate-sheets/${sheet.id}`, { name: 'UP Class I', customer: 'Union Pacific', effectiveDate: '2020-01-01', items });
    expect(same.status).toBe(400);
    const next = await acct.put(`/api/rate-sheets/${sheet.id}`, { name: 'UP Class I', customer: 'Union Pacific', effectiveDate: '2026-01-01', items });
    expect(next.json.newVersion).toBe(true);
    expect((await acct.get(`/api/rate-sheets/${sheet.id}`)).json.items[0].rate).toBe(150);
  });
});

describe('employees, reports and privacy', () => {
  it('employees find a job only by exact number, and the first draft links them', async () => {
    await openJob();
    expect((await e1.get('/api/jobs')).json.jobs).toEqual([]);
    expect((await e1.get('/api/jobs/lookup?number=J-100')).json.job).toBeNull();
    const found = (await e1.get('/api/jobs/lookup?number=j-1001')).json.job;
    expect(found.company).toBe('Union Pacific');
    expect((await e1.get('/api/jobs')).json.jobs).toEqual([]);
    const r = await e1.post('/api/reports', { jobNumber: 'J-1001', workDate: today(), content: { scope: 'Day 1' } });
    expect(r.status).toBe(200);
    expect((await e1.get('/api/jobs')).json.jobs).toHaveLength(1);
    expect((await e2.get(`/api/jobs/${found.id}`)).status).toBe(404);
    expect((await e2.get(`/api/reports/${r.json.report.id}`)).status).toBe(404);
  });

  it('a draft cannot be submitted without both signatures, and a submitted report is immutable', async () => {
    await openJob();
    const id = (await e1.post('/api/reports', { jobNumber: 'J-1001', workDate: today(), content: signed({ signoff: { bpSignature: PNG, bpName: 'Mike', bpDate: today(), rrName: '', rrDate: '', rrPhone: '' } }) })).json.report.id;
    expect((await e1.post(`/api/reports/${id}/submit`)).status).toBe(400);
    expect((await e1.post(`/api/reports/${id}/submit`, { content: signed() })).status).toBe(200);
    expect((await e1.put(`/api/reports/${id}`, { content: { scope: 'changed' } })).status).toBe(409);
  });

  it('prevents a second report for the same employee and date', async () => {
    await openJob();
    await e1.post('/api/reports', { jobNumber: 'J-1001', workDate: today(), content: {} });
    const dup = await e1.post('/api/reports', { jobNumber: 'J-1001', workDate: today(), content: {} });
    expect(dup.status).toBe(409);
  });

  it('an Account Manager can enter a report for an employee and sees submitted reports', async () => {
    const { job } = await openJob();
    const made = await mgr.post('/api/reports', { jobId: job.id, employeeId: e1Id, workDate: today(), content: signed() });
    expect(made.status).toBe(200);
    expect(made.json.report.enteredByName).toBeTruthy();
    expect((await mgr.post(`/api/reports/${made.json.report.id}/submit`)).status).toBe(200);
    expect((await e1.get('/api/jobs')).json.jobs).toHaveLength(1);
    expect((await hat.get(`/api/jobs/${job.id}`)).status).toBe(404);
  });

  it('adds an expense and a document after signing without changing the report', async () => {
    const { job } = await openJob();
    const id = (await e1.post('/api/reports', { jobNumber: 'J-1001', workDate: today(), content: signed() })).json.report.id;
    await e1.post(`/api/reports/${id}/submit`);
    const ex = await e1.post(`/api/jobs/${job.id}/expenses`, { type: 'Lodging', vendor: 'Hotel', amount: 99, reportId: id });
    expect(ex.status).toBe(200);
    const up = await e1.upload(`/api/jobs/${job.id}/documents`, PDF, 'receipt.pdf', 'application/pdf', { docType: 'Receipt', expenseId: ex.json.expense.id });
    expect(up.status).toBe(200);
    const doc = up.json.document;
    expect((await e1.get(`/api/documents/${doc.id}?download=1`)).status).toBe(200);
    expect((await e2.get(`/api/documents/${doc.id}`)).status).toBe(404);
    const rep = (await e1.get(`/api/reports/${id}`)).json.report;
    expect(rep.content.expenses).toHaveLength(1);
    expect(rep.addedExpenses).toHaveLength(1);
  });
});

describe('closeout, invoice and approval', () => {
  async function closedJob() {
    const { job } = await openJob();
    const id = (await e1.post('/api/reports', { jobNumber: 'J-1001', workDate: today(), content: signed() })).json.report.id;
    await e1.post(`/api/reports/${id}/submit`);
    return { job, reportId: id };
  }

  it('closing removes the job from the picker but keeps the records, and an invoice needs a closed job', async () => {
    const { job } = await closedJob();
    expect((await acct.post(`/api/jobs/${job.id}/invoice`)).status).toBe(409);
    expect((await mgr.post(`/api/jobs/${job.id}/close`)).status).toBe(403);
    expect((await acct.post(`/api/jobs/${job.id}/close`)).status).toBe(200);
    expect((await e1.get('/api/jobs/lookup?number=J-1001')).json.job).toBeNull();
    expect((await e1.get(`/api/jobs/${job.id}`)).json.job.status).toBe('Closed');
    expect((await e1.post(`/api/jobs/${job.id}/expenses`, { type: 'Fuel', vendor: 'x', amount: 1 })).status).toBe(409);
  });

  it('runs the invoice from draft through approval; approvers never see rates', async () => {
    const { job } = await closedJob();
    await acct.post(`/api/jobs/${job.id}/close`);
    const first = await acct.post(`/api/jobs/${job.id}/invoice`);
    const inv = first.json.invoice;
    expect((await acct.post(`/api/jobs/${job.id}/invoice`)).json.invoice.id).toBe(inv.id);
    expect(inv.total).toBe(150 * 8 + 80 * 8 + 120.5);
    expect(inv.lines.every((l: { reportId: string | null }) => l.reportId)).toBe(true);

    const hatId = (await hat.get('/api/auth/me')).json.user.id;
    const sent = await acct.post(`/api/invoices/${inv.id}/send-for-approval`, { approverIds: [hatId] });
    expect(sent.json.invoice.status).toBe('Pending Approval');
    const myList = (await mgr.get('/api/approvals')).json.approvals;
    const hatList = (await hat.get('/api/approvals')).json.approvals;
    expect(myList).toHaveLength(1);
    expect(hatList).toHaveLength(1);

    const view = (await mgr.get(`/api/approvals/${myList[0].id}`)).json.approval;
    expect(view.finalTotal).toBe(inv.total);
    expect(view.reports).toHaveLength(1);
    expect(JSON.stringify(view)).not.toMatch(/"rate"|"amount"|unitRate/);
    expect((await acct.get(`/api/approvals/${myList[0].id}`)).status).toBe(404);
    expect((await mgr.get('/api/invoices')).status).toBe(403);
    expect((await mgr.get(`/api/jobs/${job.id}`)).json.job.approvedPricing).toBeUndefined();

    expect((await mgr.post(`/api/approvals/${myList[0].id}/approve`)).status).toBe(200);
    const after = (await acct.get(`/api/invoices/${inv.id}`)).json.invoice;
    expect(after.status).toBe('Ready to Send');
    expect(after.approvals.map((a: { status: string }) => a.status).sort()).toEqual(['Approved', 'Cleared']);
    expect((await hat.post(`/api/approvals/${hatList[0].id}/approve`)).status).toBe(409);

    // Demo: no live Sage, no fake confirmation.
    const send = await acct.post(`/api/invoices/${inv.id}/send`);
    expect(send.status).toBe(409);
    expect(send.json.error).toBe('sage_disabled');
    const still = (await acct.get(`/api/invoices/${inv.id}`)).json.invoice;
    expect(still.status).toBe('Ready to Send');
    expect(still.sageStatus).toMatch(/demo/i);
    expect(get(env.demo.db, 'SELECT sage_ref FROM invoices WHERE id = ?', inv.id)).toEqual({ sage_ref: null });
  });

  it('a revised approved invoice needs approval again, and a return reaches Accounting', async () => {
    const { job } = await closedJob();
    await acct.post(`/api/jobs/${job.id}/close`);
    const inv = (await acct.post(`/api/jobs/${job.id}/invoice`)).json.invoice;
    await acct.post(`/api/invoices/${inv.id}/send-for-approval`, {});
    const ap = (await mgr.get('/api/approvals')).json.approvals[0];
    expect((await mgr.post(`/api/approvals/${ap.id}/return`, {})).status).toBe(400);
    await mgr.post(`/api/approvals/${ap.id}/return`, { note: 'Wrong PO' });
    expect((await acct.get(`/api/invoices/${inv.id}`)).json.invoice.status).toBe('Returned');
    await acct.post(`/api/invoices/${inv.id}/send-for-approval`, {});
    const ap2 = (await mgr.get('/api/approvals')).json.approvals.find((a: { status: string }) => a.status === 'Pending');
    await mgr.post(`/api/approvals/${ap2.id}/approve`);
    const line = (await acct.get(`/api/invoices/${inv.id}`)).json.invoice.lines[0];
    const edited = await acct.put(`/api/invoices/${inv.id}/lines/${line.id}`, { quantity: 1, rate: line.rate });
    expect(edited.json.invoice.status).toBe('Draft');
    expect(edited.json.invoice.version).toBeGreaterThan(inv.version);
  });
});

describe('admin', () => {
  it('manages people but sees no pricing', async () => {
    const { job } = await openJob();
    expect((await admin.get('/api/users')).status).toBe(200);
    const seen = (await admin.get(`/api/jobs/${job.id}`)).json.job;
    expect(seen.approvedPricing).toBeUndefined();
    expect((await admin.get('/api/invoices')).status).toBe(403);
    expect((await admin.post(`/api/jobs/${job.id}/close`)).status).toBe(403);
  });
});

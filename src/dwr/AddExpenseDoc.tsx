import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Checkbox, Field, Input, Select } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { Banner, ErrorList } from '../components/ui';
import { JobPicker } from '../components/JobPicker';
import type { PickedJob } from '../components/JobPicker';
import { NumberInput } from '../components/NumberInput';
import { ReceiptPicker } from '../components/ReceiptPicker';
import { DOCUMENT_TYPES, EXPENSE_TYPES } from '../../shared/constants';

/** Separate job records added while the job is open. They link to a report but never change a signed one. */
export function AddExpenseDoc() {
  const [q] = useSearchParams();
  const nav = useNavigate();
  const [job, setJob] = useState<PickedJob | null>(null);
  const [reports, setReports] = useState<any[]>([]);
  const [reportId, setReportId] = useState('');
  const [mode, setMode] = useState<'expense' | 'document'>('expense');
  const [x, setX] = useState({ type: '', vendor: '', description: '', amount: undefined as number | undefined, employeeName: '', days: undefined as number | undefined, receiptPending: false });
  const [docType, setDocType] = useState('Receipt');
  const [errors, setErrors] = useState<string[]>([]);
  const [done, setDone] = useState<string[]>([]);
  const [lastExpense, setLastExpense] = useState<string | null>(null);

  useEffect(() => {
    const num = q.get('job');
    if (num) api.get(`/api/jobs/lookup?number=${encodeURIComponent(num)}`).then((r) => r.job && setJob(r.job)).catch(() => undefined);
  }, [q]);
  useEffect(() => {
    if (job) api.get(`/api/jobs/${job.id}`).then((r) => setReports(r.reports));
  }, [job]);

  if (!job) {
    return (
      <div className="page" style={{ maxWidth: 560 }}>
        <h1 className="page-title">Add Expense or Document</h1>
        <section className="card"><JobPicker initial={q.get('job') ?? ''} onPick={setJob} /></section>
      </div>
    );
  }

  const addExpense = async () => {
    setErrors([]);
    try {
      const r = await api.post(`/api/jobs/${job.id}/expenses`, { ...x, reportId: reportId || undefined });
      setLastExpense(r.expense.id);
      setDone((d) => [...d, `${x.type} added.`]);
      setX({ type: '', vendor: '', description: '', amount: undefined, employeeName: '', days: undefined, receiptPending: false });
    } catch (e) {
      setErrors(errorList(e));
    }
  };

  const send = async (files: File[], extra: Record<string, string>) => {
    setErrors([]);
    for (const f of files) {
      const fd = new FormData();
      for (const [k, v] of Object.entries({ docType, ...(reportId ? { reportId } : {}), ...extra })) fd.append(k, v);
      fd.append('file', f, f.name);
      const res = await fetch(`/api/jobs/${job.id}/documents`, { method: 'POST', headers: { 'x-bp-csrf': '1' }, body: fd, credentials: 'same-origin' });
      if (res.ok) setDone((d) => [...d, `${f.name} uploaded.`]);
      else setErrors([(await res.json().catch(() => null))?.message ?? 'Upload failed.']);
    }
  };

  return (
    <div className="page" style={{ maxWidth: 720 }}>
      <h1 className="page-title">Add Expense or Document</h1>
      <div className="muted">{job.jobNumber} · {job.company} · {job.location}</div>
      <section className="card">
        <Field label="Link to a daily work report (optional)">
          <Select value={reportId} onChange={(_, d) => setReportId(d.value)}>
            <option value="">Not linked to a report</option>
            {reports.map((r) => <option key={r.id} value={r.id}>{r.number} · {r.workDate} · {r.employeeName} ({r.status})</option>)}
          </Select>
        </Field>
        <div className="seg">
          <button className={mode === 'expense' ? 'on' : ''} onClick={() => setMode('expense')}>Expense</button>
          <button className={mode === 'document' ? 'on' : ''} onClick={() => setMode('document')}>Document</button>
        </div>
        {mode === 'expense' ? (
          <div className="stack">
            <Field label="Expense type" required>
              <Select value={x.type} onChange={(_, d) => setX({ ...x, type: d.value })}>
                <option value="">Choose…</option>
                {EXPENSE_TYPES.map((t) => <option key={t}>{t}</option>)}
              </Select>
            </Field>
            {x.type === 'Per Diem' ? (
              <div className="grid-2">
                <Field label="Employee" required><Input value={x.employeeName} onChange={(_, d) => setX({ ...x, employeeName: d.value })} /></Field>
                <Field label="Eligible days" required><NumberInput value={x.days} onChange={(v) => setX({ ...x, days: v })} /></Field>
              </div>
            ) : x.type ? (
              <>
                <div className="grid-2">
                  <Field label="Vendor" required><Input value={x.vendor} onChange={(_, d) => setX({ ...x, vendor: d.value })} /></Field>
                  <Field label="Amount" required><NumberInput value={x.amount} contentBefore="$" onChange={(v) => setX({ ...x, amount: v })} /></Field>
                </div>
                <Field label="Description"><Input value={x.description} onChange={(_, d) => setX({ ...x, description: d.value })} /></Field>
                <Checkbox label="Receipt Pending" checked={x.receiptPending} onChange={(_, d) => setX({ ...x, receiptPending: !!d.checked })} />
              </>
            ) : null}
            <div><Button appearance="primary" size="large" onClick={addExpense}>Add Expense</Button></div>
            {lastExpense && (
              <div className="stack">
                <div className="muted small">Attach the receipt to the expense you just added:</div>
                <ReceiptPicker onFiles={(f) => send(f, { expenseId: lastExpense })} />
              </div>
            )}
          </div>
        ) : (
          <div className="stack">
            <Field label="Document type">
              <Select value={docType} onChange={(_, d) => setDocType(d.value)}>{DOCUMENT_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>
            </Field>
            <ReceiptPicker onFiles={(f) => send(f, {})} />
          </div>
        )}
        <ErrorList messages={errors} />
        {done.map((m, i) => <Banner key={i} tone="success">{m}</Banner>)}
      </section>
      <div><Button onClick={() => nav(-1)}>Done</Button></div>
    </div>
  );
}

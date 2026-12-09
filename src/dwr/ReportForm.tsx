import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Checkbox, Field, Input, Select, Textarea } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { useAuth } from '../auth';
import { ErrorList, Banner, Chip } from '../components/ui';
import { JobPicker } from '../components/JobPicker';
import type { PickedJob } from '../components/JobPicker';
import { NumberInput } from '../components/NumberInput';
import { ReceiptPicker } from '../components/ReceiptPicker';
import { SignaturePad } from '../components/SignaturePad';
import { money, shortDate, todayISO } from '../format';
import { EXPENSE_TYPES, LABOR_CLASSIFICATIONS, UNITS, isRequesterRole } from '../../shared/constants';
import { emptyContent, newId, submissionIssues } from '../../shared/report';
import type { EquipmentEntry, ExpenseEntry, LaborEntry, MaterialEntry, MobDemobEntry, ReportContent } from '../../shared/report';

const n = (v: number | null | undefined) => v ?? undefined;
const un = (v: number | undefined) => v ?? null;

/** Hours between two HH:MM times, less the meal break. */
function hoursBetween(start: string, end: string, meal: number | null): number | null {
  if (!start || !end) return null;
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins < 0) mins += 24 * 60;
  return Math.max(0, Math.round(((mins - (meal ?? 0)) / 60) * 100) / 100);
}

function Entry({ title, onRemove, disabled, children }: { title: string; onRemove: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <div className="entry">
      <div className="row between">
        <span className="strong">{title}</span>
        {!disabled && <Button size="small" onClick={onRemove}>Remove</Button>}
      </div>
      {children}
    </div>
  );
}

function Times<T extends { startTime: string; endTime: string; mealMinutes?: number | null; totalHours?: number | null; billableHours?: number | null }>({ v, set, disabled }: { v: T; set: (p: Partial<T>) => void; disabled?: boolean }) {
  const redo = (p: Partial<T>) => {
    const m = { ...v, ...p };
    const h = hoursBetween(m.startTime, m.endTime, m.mealMinutes ?? null);
    set(h == null ? p : ({ ...p, totalHours: h, billableHours: h } as Partial<T>));
  };
  return (
    <div className="grid-3">
      <Field label="Start time"><Input type="time" disabled={disabled} value={v.startTime} onChange={(_, d) => redo({ startTime: d.value } as Partial<T>)} /></Field>
      <Field label="End time"><Input type="time" disabled={disabled} value={v.endTime} onChange={(_, d) => redo({ endTime: d.value } as Partial<T>)} /></Field>
      {'mealMinutes' in v && <Field label="Meal (minutes)"><NumberInput disabled={disabled} value={n(v.mealMinutes)} onChange={(x) => redo({ mealMinutes: un(x) } as Partial<T>)} /></Field>}
    </div>
  );
}

export function ReportForm() {
  const { id: routeId } = useParams();
  const [q] = useSearchParams();
  const nav = useNavigate();
  const { user } = useAuth();
  const helper = isRequesterRole(user!.role);

  const [reportId, setReportId] = useState<string | undefined>(routeId);
  const [job, setJob] = useState<PickedJob | null>(null);
  const [workDate, setWorkDate] = useState(todayISO());
  const [employeeId, setEmployeeId] = useState('');
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [c, setC] = useState<ReportContent>(emptyContent());
  const [meta, setMeta] = useState<any>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [added, setAdded] = useState<any[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const idRef = useRef<string | undefined>(routeId);

  const apply = useCallback((r: any) => {
    setMeta(r);
    setC(r.content);
    setWorkDate(r.workDate);
    setDocs(r.documents);
    setAdded(r.addedExpenses ?? []);
  }, []);

  useEffect(() => {
    if (helper) api.get('/api/directory').then((r) => setPeople(r.people));
  }, [helper]);

  useEffect(() => {
    if (!routeId) return;
    api.get(`/api/reports/${routeId}`).then((r) => apply(r.report)).catch((e) => setErrors(errorList(e)));
  }, [routeId, apply]);

  useEffect(() => {
    const num = q.get('job');
    if (!routeId && num) api.get(`/api/jobs/lookup?number=${encodeURIComponent(num)}`).then((r) => r.job && setJob(r.job)).catch(() => undefined);
  }, [q, routeId]);

  const readOnly = !!meta && !meta.editable;
  const upd = <K extends keyof ReportContent>(k: K, v: ReportContent[K]) => setC((p) => ({ ...p, [k]: v }));
  const patchAt = <T extends { id: string }>(k: 'equipment' | 'labor' | 'mobDemob' | 'materials' | 'expenses', id: string, p: Partial<T>) =>
    setC((s) => ({ ...s, [k]: (s[k] as unknown as T[]).map((e) => (e.id === id ? { ...e, ...p } : e)) }));
  const removeAt = (k: 'equipment' | 'labor' | 'mobDemob' | 'materials' | 'expenses', id: string) => setC((s) => ({ ...s, [k]: (s[k] as { id: string }[]).filter((e) => e.id !== id) }) as ReportContent);

  /** The first save under a job number is what links the employee to the job. */
  const save = async (): Promise<string | undefined> => {
    setErrors([]);
    try {
      if (idRef.current) {
        const r = await api.put(`/api/reports/${idRef.current}`, { content: c, workDate });
        apply(r.report);
        return idRef.current;
      }
      const r = await api.post('/api/reports', { jobId: job!.id, workDate, employeeId: helper ? employeeId : undefined, content: c });
      idRef.current = r.report.id;
      setReportId(r.report.id);
      apply(r.report);
      window.history.replaceState(null, '', `/report/${r.report.id}`);
      return r.report.id;
    } catch (e) {
      setErrors(errorList(e));
      return undefined;
    }
  };

  const saveDraft = async () => {
    setBusy(true);
    const ok = await save();
    if (ok) setStatus(`Draft saved ${new Date().toLocaleTimeString()}`);
    setBusy(false);
  };

  const submit = async () => {
    const issues = submissionIssues(c);
    if (issues.length) return setErrors(issues);
    setBusy(true);
    const rid = await save();
    if (rid) {
      try {
        await api.post(`/api/reports/${rid}/submit`, { content: c });
        nav(`/report/${rid}`, { replace: true });
        const r = await api.get(`/api/reports/${rid}`);
        apply(r.report);
        setStatus('Submitted and signed. This report can no longer be changed.');
        window.scrollTo(0, 0);
      } catch (e) {
        setErrors(errorList(e));
      }
    }
    setBusy(false);
  };

  const upload = async (files: File[], fields: Record<string, string>) => {
    const rid = idRef.current ?? (await save());
    if (!rid) return;
    for (const f of files) {
      try {
        const fd = new FormData();
        for (const [k, v] of Object.entries({ docType: 'Receipt', reportId: rid, ...fields })) fd.append(k, v);
        fd.append('file', f, f.name);
        const res = await fetch(`/api/jobs/${meta?.job?.id ?? job!.id}/documents`, { method: 'POST', headers: { 'x-bp-csrf': '1' }, body: fd, credentials: 'same-origin' });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'Upload failed.');
      } catch (e) {
        setErrors([e instanceof Error ? e.message : 'Upload failed.']);
      }
    }
    const r = await api.get(`/api/reports/${rid}`);
    setDocs(r.report.documents);
  };

  const removeDoc = async (docId: string) => {
    try {
      await api.del(`/api/documents/${docId}`);
      setDocs((d) => d.filter((x) => x.id !== docId));
    } catch (e) {
      setErrors(errorList(e));
    }
  };

  const target = meta?.job ?? job;
  if (!reportId && !job) {
    return (
      <div className="page" style={{ maxWidth: 560 }}>
        <h1 className="page-title">Create Daily Work Report</h1>
        <section className="card"><JobPicker initial={q.get('job') ?? ''} onPick={setJob} /></section>
      </div>
    );
  }
  if (!target) return <div className="page"><ErrorList messages={errors} /></div>;

  const fileList = (list: any[]) =>
    list.length > 0 && (
      <ul className="file-list">
        {list.map((d) => (
          <li key={d.id}>
            <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer">{d.filename}</a>
            {!readOnly && <Button size="small" onClick={() => removeDoc(d.id)}>Remove</Button>}
          </li>
        ))}
      </ul>
    );

  return (
    <div className="ticket">
      <div className="ticket-head">
        <div className="jn">{target.jobNumber ?? job?.jobNumber} {meta && <Chip>{meta.status}</Chip>} {meta && <span className="muted small">{meta.number}</span>}</div>
        <div className="muted small">{target.company} · {target.location}{target.customerPo ? ` · PO ${target.customerPo}` : ''}</div>
      </div>
      <div className="ticket-sections">
        <ErrorList messages={errors} />
        {readOnly && <Banner tone="success" title="Submitted and signed.">This report is locked. While the job is open, add expenses or documents as separate records linked to it.</Banner>}
        {meta && meta.enteredById !== meta.employeeId && <Banner tone="info">Entered by {meta.enteredByName} for {meta.employeeName}.</Banner>}

        <section className="section">
          <h2>Report</h2>
          <div className="grid-2">
            <Field label="Work date"><Input type="date" disabled={readOnly} value={workDate} onChange={(_, d) => setWorkDate(d.value)} /></Field>
            {helper && !reportId && (
              <Field label="Employee this report documents" required>
                <Select value={employeeId} onChange={(_, d) => setEmployeeId(d.value)}>
                  <option value="">Choose…</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </Field>
            )}
          </div>
          <Field label="Daily scope of work" required><Textarea rows={3} disabled={readOnly} value={c.scope} onChange={(_, d) => upd('scope', d.value)} /></Field>
        </section>

        <section className="section">
          <h2>Equipment {!readOnly && <Button size="small" onClick={() => upd('equipment', [...c.equipment, { id: newId(), unitNumber: '', description: '', makeModel: '', mileage: null, startTime: '', endTime: '', mealMinutes: null, totalHours: null, billableHours: null, operatorName: '' }])}>Add equipment</Button>}</h2>
          {c.equipment.length === 0 && <div className="muted">No equipment added.</div>}
          {c.equipment.map((e, i) => {
            const p = (x: Partial<EquipmentEntry>) => patchAt<EquipmentEntry>('equipment', e.id, x);
            return (
              <Entry key={e.id} title={`Equipment ${i + 1}`} disabled={readOnly} onRemove={() => removeAt('equipment', e.id)}>
                <div className="grid-2">
                  <Field label="Unit number"><Input disabled={readOnly} value={e.unitNumber} onChange={(_, d) => p({ unitNumber: d.value })} /></Field>
                  <Field label="Description" required><Input disabled={readOnly} value={e.description} onChange={(_, d) => p({ description: d.value })} /></Field>
                  <Field label="Make / model"><Input disabled={readOnly} value={e.makeModel} onChange={(_, d) => p({ makeModel: d.value })} /></Field>
                  <Field label="Mileage"><NumberInput disabled={readOnly} value={n(e.mileage)} onChange={(x) => p({ mileage: un(x) })} /></Field>
                  <Field label="Operator"><Input disabled={readOnly} value={e.operatorName} onChange={(_, d) => p({ operatorName: d.value })} /></Field>
                </div>
                <Times v={e} set={p} disabled={readOnly} />
                <div className="grid-2">
                  <Field label="Total hours" required><NumberInput disabled={readOnly} value={n(e.totalHours)} onChange={(x) => p({ totalHours: un(x) })} /></Field>
                  <Field label="Billable hours"><NumberInput disabled={readOnly} value={n(e.billableHours)} onChange={(x) => p({ billableHours: un(x) })} /></Field>
                </div>
              </Entry>
            );
          })}
        </section>

        <section className="section">
          <h2>Labor {!readOnly && <Button size="small" onClick={() => upd('labor', [...c.labor, { id: newId(), employeeName: '', classification: '', startTime: '', endTime: '', mealMinutes: null, totalHours: null, billableHours: null, comments: '' }])}>Add labor</Button>}</h2>
          {c.labor.length === 0 && <div className="muted">No labor added.</div>}
          {c.labor.map((l, i) => {
            const p = (x: Partial<LaborEntry>) => patchAt<LaborEntry>('labor', l.id, x);
            return (
              <Entry key={l.id} title={`Labor ${i + 1}`} disabled={readOnly} onRemove={() => removeAt('labor', l.id)}>
                <div className="grid-2">
                  <Field label="Employee name" required><Input disabled={readOnly} value={l.employeeName} onChange={(_, d) => p({ employeeName: d.value })} /></Field>
                  <Field label="Classification">
                    <Select disabled={readOnly} value={l.classification} onChange={(_, d) => p({ classification: d.value })}>
                      <option value="">Choose…</option>
                      {LABOR_CLASSIFICATIONS.map((x) => <option key={x}>{x}</option>)}
                    </Select>
                  </Field>
                </div>
                <Times v={l} set={p} disabled={readOnly} />
                <div className="grid-2">
                  <Field label="Total hours" required><NumberInput disabled={readOnly} value={n(l.totalHours)} onChange={(x) => p({ totalHours: un(x) })} /></Field>
                  <Field label="Billable hours"><NumberInput disabled={readOnly} value={n(l.billableHours)} onChange={(x) => p({ billableHours: un(x) })} /></Field>
                </div>
                <Field label="Comments"><Input disabled={readOnly} value={l.comments} onChange={(_, d) => p({ comments: d.value })} /></Field>
              </Entry>
            );
          })}
        </section>

        <section className="section">
          <h2>Mob / Demob {!readOnly && <Button size="small" onClick={() => upd('mobDemob', [...c.mobDemob, { id: newId(), kind: 'Mob', description: '', startTime: '', endTime: '', mileage: null, hours: null, comments: '' }])}>Add Mob / Demob</Button>}</h2>
          {c.mobDemob.length === 0 && <div className="muted">None added.</div>}
          {c.mobDemob.map((m, i) => {
            const p = (x: Partial<MobDemobEntry>) => patchAt<MobDemobEntry>('mobDemob', m.id, x);
            return (
              <Entry key={m.id} title={`Mob / Demob ${i + 1}`} disabled={readOnly} onRemove={() => removeAt('mobDemob', m.id)}>
                <div className="grid-2">
                  <Field label="Type"><Select disabled={readOnly} value={m.kind} onChange={(_, d) => p({ kind: d.value as 'Mob' | 'Demob' })}><option>Mob</option><option>Demob</option></Select></Field>
                  <Field label="Transportation / equipment" required><Input disabled={readOnly} value={m.description} onChange={(_, d) => p({ description: d.value })} /></Field>
                  <Field label="Mileage"><NumberInput disabled={readOnly} value={n(m.mileage)} onChange={(x) => p({ mileage: un(x) })} /></Field>
                  <Field label="Hours"><NumberInput disabled={readOnly} value={n(m.hours)} onChange={(x) => p({ hours: un(x) })} /></Field>
                </div>
                <Times v={m} set={(x) => p(x as Partial<MobDemobEntry>)} disabled={readOnly} />
                <Field label="Comments"><Input disabled={readOnly} value={m.comments} onChange={(_, d) => p({ comments: d.value })} /></Field>
              </Entry>
            );
          })}
        </section>

        <section className="section">
          <h2>Materials {!readOnly && <Button size="small" onClick={() => upd('materials', [...c.materials, { id: newId(), description: '', quantity: null, unit: 'ea' }])}>Add material</Button>}</h2>
          {c.materials.length === 0 && <div className="muted">No materials added.</div>}
          {c.materials.map((m, i) => {
            const p = (x: Partial<MaterialEntry>) => patchAt<MaterialEntry>('materials', m.id, x);
            return (
              <Entry key={m.id} title={`Material ${i + 1}`} disabled={readOnly} onRemove={() => removeAt('materials', m.id)}>
                <div className="grid-3">
                  <Field label="Description" required><Input disabled={readOnly} value={m.description} onChange={(_, d) => p({ description: d.value })} /></Field>
                  <Field label="Quantity" required><NumberInput disabled={readOnly} value={n(m.quantity)} onChange={(x) => p({ quantity: un(x) })} /></Field>
                  <Field label="Unit"><Select disabled={readOnly} value={m.unit} onChange={(_, d) => p({ unit: d.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select></Field>
                </div>
              </Entry>
            );
          })}
        </section>

        <section className="section">
          <h2>Expenses {!readOnly && <Button size="small" onClick={() => upd('expenses', [...c.expenses, { id: newId(), type: '', employeeName: '', days: null, vendor: '', description: '', amount: null, receiptPending: false }])}>Add expense</Button>}</h2>
          {c.expenses.length === 0 && <div className="muted">No expenses added.</div>}
          {c.expenses.map((x, i) => {
            const p = (y: Partial<ExpenseEntry>) => patchAt<ExpenseEntry>('expenses', x.id, y);
            const mine = docs.filter((d) => d.entryId === x.id);
            return (
              <Entry key={x.id} title={`Expense ${i + 1}`} disabled={readOnly} onRemove={() => removeAt('expenses', x.id)}>
                <Field label="Expense type" required>
                  <Select disabled={readOnly} value={x.type} onChange={(_, d) => p({ type: d.value as ExpenseEntry['type'] })}>
                    <option value="">Choose…</option>
                    {EXPENSE_TYPES.map((t) => <option key={t}>{t}</option>)}
                  </Select>
                </Field>
                {x.type === 'Per Diem' ? (
                  <div className="grid-2">
                    <Field label="Employee" required><Input disabled={readOnly} value={x.employeeName} onChange={(_, d) => p({ employeeName: d.value })} /></Field>
                    <Field label="Eligible days" required><NumberInput disabled={readOnly} value={n(x.days)} onChange={(v) => p({ days: un(v) })} /></Field>
                  </div>
                ) : x.type ? (
                  <>
                    <div className="grid-2">
                      <Field label="Vendor" required><Input disabled={readOnly} value={x.vendor} onChange={(_, d) => p({ vendor: d.value })} /></Field>
                      <Field label="Amount" required><NumberInput disabled={readOnly} value={n(x.amount)} onChange={(v) => p({ amount: un(v) })} contentBefore="$" /></Field>
                    </div>
                    <Field label="Description"><Input disabled={readOnly} value={x.description} onChange={(_, d) => p({ description: d.value })} /></Field>
                    {fileList(mine)}
                    {!readOnly && (
                      <>
                        <ReceiptPicker onFiles={(f) => upload(f, { entryId: x.id })} />
                        <Checkbox label="Receipt Pending" checked={x.receiptPending} onChange={(_, d) => p({ receiptPending: !!d.checked })} />
                      </>
                    )}
                    {readOnly && x.receiptPending && mine.length === 0 && <Chip>Receipt Pending</Chip>}
                  </>
                ) : null}
              </Entry>
            );
          })}
          {added.length > 0 && (
            <div className="stack">
              <div className="strong">Added after signing</div>
              {added.map((e) => <div key={e.id} className="entry">{e.type}: {e.vendor || e.employeeName} {e.type === 'Per Diem' ? `${e.days} day(s)` : money(e.amount)} <span className="muted small">added by {e.ownerName}</span></div>)}
            </div>
          )}
        </section>

        <section className="section">
          <h2>Supporting Documents</h2>
          <div className="muted small">Photos from the camera or gallery, or PDFs. Add as many as you need.</div>
          {fileList(docs.filter((d) => !d.entryId && !d.expenseId))}
          {!readOnly && <ReceiptPicker onFiles={(f) => upload(f, { docType: 'Other' })} />}
        </section>

        <section className="section">
          <h2>Sign-Off</h2>
          <div className="stack">
            <div className="strong">B&amp;P employee</div>
            {readOnly ? (c.signoff.bpSignature && <img alt="B&P signature" src={c.signoff.bpSignature} style={{ maxWidth: 300, border: '1px solid var(--line)' }} />) : <SignaturePad value={c.signoff.bpSignature} onChange={(s) => upd('signoff', { ...c.signoff, bpSignature: s })} />}
            <div className="grid-2">
              <Field label="Printed name" required><Input disabled={readOnly} value={c.signoff.bpName} onChange={(_, d) => upd('signoff', { ...c.signoff, bpName: d.value })} /></Field>
              <Field label="Date" required><Input type="date" disabled={readOnly} value={c.signoff.bpDate} onChange={(_, d) => upd('signoff', { ...c.signoff, bpDate: d.value })} /></Field>
            </div>
          </div>
          <div className="stack">
            <div className="strong">Railroad employee</div>
            {readOnly ? (c.signoff.rrSignature && <img alt="Railroad signature" src={c.signoff.rrSignature} style={{ maxWidth: 300, border: '1px solid var(--line)' }} />) : <SignaturePad value={c.signoff.rrSignature} onChange={(s) => upd('signoff', { ...c.signoff, rrSignature: s })} />}
            <div className="grid-2">
              <Field label="Printed name" required><Input disabled={readOnly} value={c.signoff.rrName} onChange={(_, d) => upd('signoff', { ...c.signoff, rrName: d.value })} /></Field>
              <Field label="Date" required><Input type="date" disabled={readOnly} value={c.signoff.rrDate} onChange={(_, d) => upd('signoff', { ...c.signoff, rrDate: d.value })} /></Field>
            </div>
            <Field label="Railroad employee phone" required><Input type="tel" disabled={readOnly} value={c.signoff.rrPhone} onChange={(_, d) => upd('signoff', { ...c.signoff, rrPhone: d.value })} /></Field>
          </div>
          {!readOnly && <div className="muted small">A draft can be saved with signatures pending. Submitting requires both signatures.</div>}
        </section>
      </div>
      <div className="bottom-bar">
        <div>
          <span className="save-state"><span className={`dot ${status ? 'ok' : ''}`} />{status || (readOnly ? `Submitted ${shortDate(meta.submittedAt)}` : 'Not saved yet')}</span>
          <span style={{ flex: 1 }} />
          {readOnly ? (
            <Button size="large" onClick={() => nav(-1)}>Back</Button>
          ) : (
            <>
              <Button size="large" disabled={busy || (!reportId && helper && !employeeId)} onClick={saveDraft}>Save Draft</Button>
              <Button size="large" appearance="primary" disabled={busy || (!reportId && helper && !employeeId)} onClick={submit}>Submit Report</Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Field, Input, Select, Textarea } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { Banner, Chip, ErrorList, KV } from '../components/ui';
import { NumberInput } from '../components/NumberInput';
import { dateTime, shortDate } from '../format';
import { APPROVED_PRICING_METHODS, SHEET_METHODS, TERMS_METHODS } from '../../shared/constants';

/** One screen: the request on top, the job number and pricing assignment below. */
export function RequestAssign({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [d, setD] = useState<any>(null);
  const [sheets, setSheets] = useState<any[]>([]);
  const [f, setF] = useState({ jobNumber: '', approvedPricing: '', rateSheetId: '', pricingAmount: undefined as number | undefined, pricingTerms: '', customerPo: '' });
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  const load = useCallback(() => api.get(`/api/job-requests/${id}`).then(setD).catch((e) => setErrors(errorList(e))), [id]);
  useEffect(() => {
    setD(null); setErrors([]); setNote('');
    void load();
    api.get('/api/rate-sheets').then((r) => setSheets(r.sheets.filter((s: any) => s.latest)));
  }, [load]);

  if (!d) return <div className="page"><ErrorList messages={errors} /></div>;
  const r = d.request;
  const method = f.approvedPricing;
  const warn: string[] = [];
  if (method && SHEET_METHODS.includes(method) && !f.rateSheetId) warn.push('No rate sheet selected. The job can be created, but billing will be flagged.');
  if (method && TERMS_METHODS.includes(method) && (f.pricingAmount == null || !f.pricingTerms.trim())) warn.push('Amount or terms are missing. The job can be created, but billing will be flagged.');
  const sameCustomer = (s: any) => s.published || (s.customer ?? '').toLowerCase() === r.company.toLowerCase();

  const act = async (fn: () => Promise<unknown>) => {
    setErrors([]);
    try { await fn(); await load(); onChanged(); } catch (e) { setErrors(errorList(e)); }
  };

  return (
    <div className="page">
      <div className="row between">
        <h1 className="page-title">{r.number} <Chip>{r.status}</Chip></h1>
        <span className="muted">Requested by {r.requesterName} · revision {r.revision}</span>
      </div>
      <ErrorList messages={errors} />
      <section className="card">
        <div className="grid-3">
          <KV label="Customer company">{r.company}</KV>
          <KV label="Contact">{r.contactName}</KV>
          <KV label="Phone">{r.phone}</KV>
          <KV label="Email">{r.email}</KV>
          <KV label="Date of work">{shortDate(r.workDate)}</KV>
          <KV label="Location">{r.location}</KV>
          <KV label="White Hat">{r.whiteHatName}</KV>
          <KV label="Work type">{r.workType}</KV>
          <KV label="Office location">{r.officeLocation === 'Other' ? `Other: ${r.officeOther}` : r.officeLocation}</KV>
        </div>
        <KV label="Scope">{r.scope}</KV>
        <KV label="Requested pricing"><Chip tone="outline">{r.requestedPricing}</Chip></KV>
      </section>

      {r.status === 'Assigned' && d.job && (
        <Banner tone="success" title="Job number assigned.">
          <Link to={`/queue/open/${d.job.id}`}>{d.job.jobNumber}</Link> was created with {d.job.approvedPricing}.
        </Banner>
      )}
      {r.status === 'Needs Information' && <Banner tone="warning" title="Waiting on the requester.">{r.infoNote}</Banner>}

      {r.status === 'Submitted' && (
        <>
          <section className="card">
            <div className="card-title">Assign job number and pricing</div>
            <div className="grid-2">
              <Field label="Official job number" required><Input value={f.jobNumber} onChange={(_, x) => setF({ ...f, jobNumber: x.value })} /></Field>
              <Field label="Customer PO (optional)"><Input value={f.customerPo} onChange={(_, x) => setF({ ...f, customerPo: x.value })} /></Field>
              <Field label="Final pricing method" required>
                <Select value={f.approvedPricing} onChange={(_, x) => setF({ ...f, approvedPricing: x.value })}>
                  <option value="">Choose…</option>
                  {APPROVED_PRICING_METHODS.map((m) => <option key={m}>{m}</option>)}
                </Select>
              </Field>
              <Field label="Rate sheet" hint={method && !SHEET_METHODS.includes(method) ? 'Optional for this method.' : undefined}>
                <Select value={f.rateSheetId} onChange={(_, x) => setF({ ...f, rateSheetId: x.value })}>
                  <option value="">None selected</option>
                  {sheets.map((s) => <option key={s.id} value={s.id}>{s.name}{sameCustomer(s) ? '' : ' (other customer)'}</option>)}
                </Select>
              </Field>
              {method && TERMS_METHODS.includes(method) && (
                <>
                  <Field label="Amount"><NumberInput value={f.pricingAmount} contentBefore="$" onChange={(v) => setF({ ...f, pricingAmount: v })} /></Field>
                  <Field label="Terms"><Input value={f.pricingTerms} onChange={(_, x) => setF({ ...f, pricingTerms: x.value })} /></Field>
                </>
              )}
            </div>
            {warn.map((w) => <Banner key={w} tone="warning">{w}</Banner>)}
            <div>
              <Button appearance="primary" size="large" disabled={!f.jobNumber.trim() || !method}
                onClick={() => act(() => api.post(`/api/job-requests/${id}/assign`, f))}>Assign Job Number</Button>
            </div>
          </section>
          <section className="card">
            <div className="card-title">Need something first?</div>
            <Field label="Note to the requester"><Textarea rows={2} value={note} onChange={(_, x) => setNote(x.value)} /></Field>
            <div><Button disabled={!note.trim()} onClick={() => act(() => api.post(`/api/job-requests/${id}/request-info`, { note }))}>Request More Information</Button></div>
          </section>
        </>
      )}

      <section className="card">
        <div className="card-title">History</div>
        <ul style={{ margin: 0, paddingLeft: 18 }}>
          {d.history.map((h: any, i: number) => (
            <li key={i}><span className="strong">{h.kind}</span> by {h.by} · {dateTime(h.at)}{h.note ? ` — ${h.note}` : ''}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

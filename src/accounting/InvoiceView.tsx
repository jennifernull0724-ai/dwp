import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Checkbox, Input } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { Banner, Chip, DocList, ErrorList } from '../components/ui';
import { NumberInput } from '../components/NumberInput';
import { dateTime, money, qty } from '../format';

/** Invoice draft: lines trace back to signed reports and documents. Rates are visible here and only here. */
export function InvoiceView({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [inv, setInv] = useState<any>(null);
  const [people, setPeople] = useState<any[]>([]);
  const [extra, setExtra] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, { quantity?: number; rate?: number }>>({});
  const [manual, setManual] = useState({ description: '', quantity: undefined as number | undefined, unit: 'ea', rate: undefined as number | undefined });

  const load = useCallback(() => api.get(`/api/invoices/${id}`).then((r) => setInv(r.invoice)).catch((e) => setErrors(errorList(e))), [id]);
  useEffect(() => {
    setInv(null); setErrors([]); setEdit({}); setExtra([]);
    void load();
    api.get('/api/directory').then((r) => setPeople(r.people));
  }, [load]);

  const act = async (fn: () => Promise<{ invoice?: any } | void>) => {
    setErrors([]);
    try { const r = await fn(); if (r?.invoice) setInv(r.invoice); else await load(); onChanged(); } catch (e) { setErrors(errorList(e)); await load(); onChanged(); }
  };

  if (!inv) return <div className="page"><ErrorList messages={errors} /></div>;
  const unpriced = inv.lines.filter((l: any) => l.needsPrice).length;
  const canSend = inv.status === 'Draft' || inv.status === 'Returned';
  const requester = people.find((p) => p.id === inv.job.requesterId);
  const sent = inv.status === 'Sent';

  return (
    <div className="page">
      <div className="row between">
        <h1 className="page-title">{inv.number} <Chip>{inv.status}</Chip> <span className="muted small">version {inv.version}</span></h1>
        <div className="strong" style={{ fontSize: 22 }}>{money(inv.total)}</div>
      </div>
      <div className="muted">Job <Link to={`/queue/closed/${inv.job.id}`}>{inv.job.jobNumber}</Link> · {inv.job.company} · {inv.job.approvedPricing}{inv.po ? ` · PO ${inv.po}` : ''}</div>
      <ErrorList messages={errors} />
      {inv.sageStatus && <Banner tone={sent ? 'success' : 'warning'} title={sent ? 'Sage Intacct:' : 'Sage status:'}>{inv.sageStatus}</Banner>}
      {inv.approvals.find((a: any) => a.status === 'Returned') && inv.status === 'Returned' && (
        <Banner tone="warning" title="Returned by approver:">{inv.approvals.filter((a: any) => a.status === 'Returned').map((a: any) => `${a.approverName}: ${a.note}`).join(' · ')}</Banner>
      )}

      <section className="card">
        <div className="card-title">Lines</div>
        <div className="table-wrap">
          <table className="t">
            <thead><tr><th>Description</th><th className="num">Qty</th><th>Unit</th><th className="num">Rate</th><th className="num">Amount</th><th>Source</th><th /></tr></thead>
            <tbody>
              {inv.lines.map((l: any) => {
                const e = edit[l.id];
                return (
                  <>
                    <tr key={l.id} className={l.needsPrice ? 'sel' : ''}>
                      <td>{l.description}{l.flag && <div className="small" style={{ color: 'var(--red-dark)' }}>⚑ {l.flag}</div>}</td>
                      <td className="num" style={{ width: 90 }}>{sent ? qty(l.quantity) : <NumberInput aria-label="Quantity" value={e?.quantity ?? l.quantity} onChange={(v) => setEdit({ ...edit, [l.id]: { ...e, quantity: v } })} />}</td>
                      <td>{l.unit}</td>
                      <td className="num" style={{ width: 110 }}>{sent ? money(l.rate) : <NumberInput aria-label="Rate" value={e && 'rate' in e ? e.rate : (l.rate ?? undefined)} onChange={(v) => setEdit({ ...edit, [l.id]: { ...e, rate: v } })} />}</td>
                      <td className="num">{money(l.amount)}</td>
                      <td>
                        {l.reportNumber ? <Link to={`/report/${l.reportId}`}>{l.reportNumber}</Link> : <span className="muted">—</span>}
                        {l.documents.length > 0 && <Button size="small" appearance="subtle" onClick={() => setOpen(open === l.id ? null : l.id)}>{l.documents.length} doc</Button>}
                      </td>
                      <td className="nowrap">
                        {!sent && e && <Button size="small" appearance="primary" onClick={() => act(async () => { const r = await api.put(`/api/invoices/${id}/lines/${l.id}`, { quantity: e.quantity ?? l.quantity, rate: 'rate' in e ? e.rate : l.rate, resolveFlag: true }); setEdit(({ [l.id]: _, ...rest }) => rest as typeof edit); return r; })}>Save</Button>}
                        {!sent && <Button size="small" onClick={() => act(() => api.del(`/api/invoices/${id}/lines/${l.id}`))}>Remove</Button>}
                      </td>
                    </tr>
                    {open === l.id && <tr key={`${l.id}-d`}><td colSpan={7}><DocList docs={l.documents} /></td></tr>}
                  </>
                );
              })}
              <tr className="total"><td colSpan={4}>Final total</td><td className="num">{money(inv.total)}</td><td colSpan={2} /></tr>
            </tbody>
          </table>
        </div>
        {!sent && (
          <div className="row">
            <Input placeholder="Add a line: description" value={manual.description} onChange={(_, d) => setManual({ ...manual, description: d.value })} />
            <div style={{ width: 90 }}><NumberInput placeholder="Qty" value={manual.quantity} onChange={(v) => setManual({ ...manual, quantity: v })} /></div>
            <div style={{ width: 80 }}><Input value={manual.unit} onChange={(_, d) => setManual({ ...manual, unit: d.value })} /></div>
            <div style={{ width: 110 }}><NumberInput placeholder="Rate" value={manual.rate} onChange={(v) => setManual({ ...manual, rate: v })} /></div>
            <Button disabled={!manual.description || manual.quantity == null || manual.rate == null} onClick={() => act(async () => { const r = await api.post(`/api/invoices/${id}/lines`, manual); setManual({ description: '', quantity: undefined, unit: 'ea', rate: undefined }); return r; })}>Add line</Button>
          </div>
        )}
      </section>

      <section className="card">
        <div className="card-title">Approval</div>
        {inv.approvals.length > 0 && (
          <table className="t">
            <thead><tr><th>Approver</th><th>Version</th><th>Status</th><th>When</th></tr></thead>
            <tbody>{inv.approvals.map((a: any) => <tr key={a.id}><td>{a.approverName}</td><td>v{a.version}</td><td><Chip>{a.status}</Chip></td><td>{dateTime(a.decidedAt ?? a.requestedAt)}</td></tr>)}</tbody>
          </table>
        )}
        {canSend && (
          <div className="stack">
            {unpriced > 0 && <Banner tone="warning">{unpriced} line{unpriced === 1 ? ' has' : 's have'} no price yet. Set the rate to continue.</Banner>}
            <div>Goes to <strong>{requester?.name ?? inv.job.requesterName}</strong> (the requester) by default. Add another approver if needed; one approval is enough.</div>
            <div className="row">
              {people.filter((p) => p.id !== inv.job.requesterId).map((p) => (
                <Checkbox key={p.id} label={p.name} checked={extra.includes(p.id)} onChange={(_, d) => setExtra(d.checked ? [...extra, p.id] : extra.filter((x) => x !== p.id))} />
              ))}
            </div>
            <div><Button appearance="primary" size="large" disabled={unpriced > 0} onClick={() => act(() => api.post(`/api/invoices/${id}/send-for-approval`, { approverIds: extra }))}>Send for Approval</Button></div>
          </div>
        )}
        {inv.status === 'Ready to Send' && (
          <div className="stack">
            <Banner tone="success">Approved version {inv.approvedVersion}. Ready to send.</Banner>
            {!inv.sageEnabled && <Banner tone="info" title="Demo:">Live Sage Intacct is disabled. Sending is not available and no Sage confirmation is shown.</Banner>}
            <div><Button appearance="primary" size="large" disabled={!inv.sageEnabled} onClick={() => act(() => api.post(`/api/invoices/${id}/send`))}>Send to Sage Intacct</Button></div>
          </div>
        )}
      </section>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, Field, Textarea } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { Banner, Chip, DocList, Empty, ErrorList, KV } from '../components/ui';
import { dateTime, money, qty, shortDate } from '../format';

export function ApprovalList() {
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => void api.get('/api/approvals').then((r) => setRows(r.approvals)), []);
  return (
    <div className="page">
      <h1 className="page-title">Approvals</h1>
      {rows && rows.length === 0 && <Empty>Nothing to approve. Accounting will send you an invoice when one is ready.</Empty>}
      {rows && rows.length > 0 && (
        <div className="card table-wrap">
          <table className="t">
            <thead><tr><th>Job</th><th>Customer</th><th className="num">Final total</th><th>Requested</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <td className="strong"><Link to={`/approvals/${a.id}`}>{a.jobNumber}</Link></td>
                  <td>{a.company}</td>
                  <td className="num">{a.total == null ? '—' : money(a.total)}</td>
                  <td>{dateTime(a.requestedAt)}</td>
                  <td><Chip>{a.status === 'Cleared' ? 'Handled by another approver' : a.status}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The approver sees the final total, scope, quantities and the signed paperwork. Never rates or unit prices. */
export function ApprovalDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [a, setA] = useState<any>(null);
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const load = useCallback(() => api.get(`/api/approvals/${id}`).then((r) => setA(r.approval)).catch((e) => setErrors(errorList(e))), [id]);
  useEffect(() => void load(), [load]);

  const act = async (path: string, body?: unknown) => {
    setErrors([]);
    try {
      await api.post(`/api/approvals/${id}/${path}`, body);
      nav('/approvals');
    } catch (e) {
      setErrors(errorList(e));
      void load();
    }
  };

  if (!a) return <div className="page"><ErrorList messages={errors} /></div>;
  if (a.cleared) return <div className="page"><h1 className="page-title">Job {a.jobNumber}</h1><Banner tone="info">This approval is no longer needed. Another approver responded or the invoice changed.</Banner></div>;
  const pending = a.status === 'Pending';
  return (
    <div className="page" style={{ maxWidth: 960 }}>
      <h1 className="page-title">Approve invoice · {a.jobNumber}</h1>
      <ErrorList messages={errors} />
      <section className="card">
        <div className="row between">
          <div><div className="muted small">FINAL TOTAL</div><div style={{ fontSize: 30, fontWeight: 700 }} data-testid="final-total">{money(a.finalTotal)}</div></div>
          <Chip>{a.status}</Chip>
        </div>
        <div className="grid-3">
          <KV label="Customer">{a.company}</KV>
          <KV label="Location">{a.location}</KV>
          <KV label="Customer PO">{a.po}</KV>
        </div>
        <KV label="Scope">{a.scope}</KV>
      </section>
      <section className="card">
        <div className="card-title">Quantities</div>
        <table className="t">
          <thead><tr><th>Description</th><th className="num">Quantity</th><th>Unit</th></tr></thead>
          <tbody>{a.quantities.map((q: any, i: number) => <tr key={i}><td>{q.description}</td><td className="num">{qty(q.quantity)}</td><td>{q.unit}</td></tr>)}</tbody>
        </table>
      </section>
      <section className="card">
        <div className="card-title">Signed daily work reports</div>
        <table className="t">
          <thead><tr><th>Report</th><th>Work date</th><th>Employee</th></tr></thead>
          <tbody>{a.reports.map((r: any) => <tr key={r.id}><td className="strong"><Link to={`/report/${r.id}`}>{r.number}</Link></td><td>{shortDate(r.workDate)}</td><td>{r.employeeName}</td></tr>)}</tbody>
        </table>
      </section>
      <section className="card">
        <div className="card-title">Supporting documents</div>
        <DocList docs={a.documents} />
      </section>
      {pending && (
        <section className="card">
          <div className="row">
            <Button appearance="primary" size="large" onClick={() => act('approve')}>Approve</Button>
          </div>
          <Field label="Return to Accounting with a note"><Textarea rows={2} value={note} onChange={(_, d) => setNote(d.value)} /></Field>
          <div><Button size="large" disabled={!note.trim()} onClick={() => act('return', { note })}>Return with Note</Button></div>
        </section>
      )}
      {a.note && <Banner tone="warning" title="Your note:">{a.note}</Banner>}
    </div>
  );
}

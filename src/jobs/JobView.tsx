import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { useAuth } from '../auth';
import { Banner, Chip, DocList, ErrorList, KV } from '../components/ui';
import { dateTime, money, shortDate } from '../format';

/** One job with its paperwork. What appears is whatever the server says this person may see. */
export function JobView({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const [d, setD] = useState<any>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [closeResult, setCloseResult] = useState<any>(null);

  const load = useCallback(() => api.get(`/api/jobs/${id}`).then(setD).catch((e) => setErrors(errorList(e))), [id]);
  useEffect(() => {
    setD(null);
    setCloseResult(null);
    setErrors([]);
    void load();
  }, [load]);

  if (!d) return <div className="page"><ErrorList messages={errors} /></div>;
  const { job } = d;
  const accounting = user!.role === 'accounting';
  const act = async (fn: () => Promise<unknown>) => {
    setErrors([]);
    try {
      await fn();
      await load();
      onChanged?.();
    } catch (e) {
      setErrors(errorList(e));
    }
  };

  return (
    <div className="page">
      <div className="row between">
        <div>
          <h1 className="page-title">{job.jobNumber} <Chip>{job.status}</Chip></h1>
          <div className="muted">{job.company} · {job.location}</div>
        </div>
        <div className="row">
          {accounting && job.status === 'Open' && (
            <Button appearance="primary" onClick={() => act(async () => setCloseResult(await api.post(`/api/jobs/${id}/close`)))}>Close Job</Button>
          )}
          {accounting && job.status === 'Closed' && !d.invoice && (
            <Button appearance="primary" onClick={() => act(async () => { const r = await api.post(`/api/jobs/${id}/invoice`); nav(`/queue/invoices/${r.invoice.id}`); })}>Prepare Invoice Draft</Button>
          )}
          {accounting && d.invoice && <Button onClick={() => nav(`/queue/invoices/${d.invoice.id}`)}>Open {d.invoice.number} ({d.invoice.status})</Button>}
        </div>
      </div>
      <ErrorList messages={errors} />
      {closeResult && (
        <Banner tone={closeResult.issues.length ? 'warning' : 'success'} title="Job closed.">
          Records are kept and the job left the picker.
          {closeResult.issues.length > 0 && ` ${closeResult.issues.length} documentation item(s) are flagged below.`}
        </Banner>
      )}
      {accounting && d.issues?.length > 0 && (
        <section className="card">
          <div className="card-title">Missing documentation</div>
          <ul style={{ margin: 0, paddingLeft: 18 }}>{d.issues.map((i: any) => <li key={i.message}><Chip tone="tint">{i.kind}</Chip> {i.message}</li>)}</ul>
        </section>
      )}
      <section className="card">
        <div className="grid-3">
          <KV label="Customer contact">{job.contactName}</KV>
          <KV label="Phone">{job.phone}</KV>
          <KV label="Email">{job.email}</KV>
          <KV label="Date of work">{shortDate(job.workDate)}</KV>
          <KV label="Work type">{job.workType}</KV>
          <KV label="Office">{job.officeLocation}</KV>
          <KV label="White Hat">{job.whiteHatName}</KV>
          <KV label="Requested by">{d.requesterName}</KV>
          <KV label="Customer PO">{job.customerPo}</KV>
        </div>
        <KV label="Scope">{job.scope}</KV>
        {job.approvedPricing !== undefined && (
          <div className="grid-3">
            <KV label="Requested pricing">{job.requestedPricing}</KV>
            <KV label="Approved pricing">{job.approvedPricing}</KV>
            <KV label="Amount / terms">{[job.pricingAmount != null ? money(job.pricingAmount) : '', job.pricingTerms].filter(Boolean).join(' · ')}</KV>
            {job.billingFlag && <div className="banner red"><div><strong>Billing flag:</strong> {job.billingFlag}</div></div>}
          </div>
        )}
      </section>
      <section className="card">
        <div className="card-title">Daily Work Reports</div>
        {d.reports.length === 0 ? <div className="muted">No reports yet.</div> : (
          <div className="table-wrap">
            <table className="t">
              <thead><tr><th>Report</th><th>Work date</th><th>Employee</th><th>Entered by</th><th>Status</th></tr></thead>
              <tbody>
                {d.reports.map((r: any) => (
                  <tr key={r.id}>
                    <td className="strong"><Link to={`/report/${r.id}`}>{r.number}</Link></td>
                    <td>{shortDate(r.workDate)}</td><td>{r.employeeName}</td>
                    <td>{r.enteredById !== r.employeeId ? `${r.enteredByName} (for ${r.employeeName})` : r.enteredByName}</td>
                    <td><Chip>{r.status}</Chip></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {job.status === 'Open' && user!.role !== 'accounting' && user!.role !== 'admin' && (
          <div className="row">
            <Button onClick={() => nav(`/report/new?job=${encodeURIComponent(job.jobNumber)}`)}>Create Daily Work Report</Button>
            <Button onClick={() => nav(`/add?job=${encodeURIComponent(job.jobNumber)}`)}>Add Expense or Document</Button>
          </div>
        )}
      </section>
      <section className="card">
        <div className="card-title">Expenses added to the job</div>
        {d.expenses.length === 0 ? <div className="muted">None.</div> : (
          <table className="t">
            <thead><tr><th>Type</th><th>Vendor / employee</th><th className="num">Amount</th><th>Added by</th><th>When</th></tr></thead>
            <tbody>
              {d.expenses.map((e: any) => (
                <tr key={e.id}><td>{e.type}</td><td>{e.vendor || e.employeeName}</td><td className="num">{e.type === 'Per Diem' ? `${e.days} day(s)` : money(e.amount)}</td><td>{e.ownerName}</td><td>{dateTime(e.createdAt)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="card">
        <div className="card-title">Documents</div>
        <DocList docs={d.documents} />
      </section>
    </div>
  );
}

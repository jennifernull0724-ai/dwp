import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@fluentui/react-components';
import { api } from '../api';
import { Chip, Empty } from '../components/ui';
import { shortDate } from '../format';

/** Account Manager and White Hat home: identical for both roles. */
export function MyJobs() {
  const nav = useNavigate();
  const [requests, setRequests] = useState<any[] | null>(null);
  const [jobs, setJobs] = useState<any[] | null>(null);
  const [approvals, setApprovals] = useState(0);

  useEffect(() => {
    api.get('/api/job-requests').then((r) => setRequests(r.requests));
    api.get('/api/jobs').then((r) => setJobs(r.jobs));
    api.get('/api/approvals').then((r) => setApprovals(r.approvals.filter((a: any) => a.status === 'Pending').length));
  }, []);

  const waiting = (requests ?? []).filter((r) => r.status !== 'Assigned');
  const open = (jobs ?? []).filter((j) => j.status === 'Open');
  const closed = (jobs ?? []).filter((j) => j.status === 'Closed');

  return (
    <div className="page">
      <h1 className="page-title">My Jobs &amp; Requests</h1>
      <div className="row">
        <Button appearance="primary" size="large" onClick={() => nav('/request/new')}>Request a Job Number</Button>
        <Button size="large" onClick={() => nav('/report/new')}>Create Daily Work Report</Button>
        <Button size="large" onClick={() => nav('/add')}>Add Expense or Document</Button>
        <Button size="large" onClick={() => nav('/approvals')}>
          Approvals {approvals > 0 && <span className="chip red" style={{ marginLeft: 6 }}>{approvals}</span>}
        </Button>
      </div>

      <section className="card">
        <div className="card-title">Requests waiting on Accounting</div>
        {requests && waiting.length === 0 && <Empty>No requests waiting.</Empty>}
        <div className="table-wrap">
          {waiting.length > 0 && (
            <table className="t">
              <thead><tr><th>Request</th><th>Customer</th><th>Location</th><th>Date of work</th><th>Status</th><th /></tr></thead>
              <tbody>
                {waiting.map((r) => (
                  <tr key={r.id}>
                    <td className="strong">{r.number}</td><td>{r.company}</td><td>{r.location}</td><td>{shortDate(r.workDate)}</td>
                    <td><Chip>{r.status}</Chip>{r.infoNote && <div className="small">Accounting asked: {r.infoNote}</div>}</td>
                    <td>{r.status === 'Needs Information' && <Button size="small" appearance="primary" onClick={() => nav(`/request/${r.id}`)}>Update and resubmit</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <section className="card">
        <div className="card-title">Open jobs</div>
        {jobs && open.length === 0 && <Empty>No open jobs yet. Request a job number to get started.</Empty>}
        <JobTable jobs={open} />
      </section>
      {closed.length > 0 && (
        <section className="card">
          <div className="card-title">Closed jobs</div>
          <JobTable jobs={closed} />
        </section>
      )}
    </div>
  );
}

function JobTable({ jobs }: { jobs: any[] }) {
  if (!jobs.length) return null;
  return (
    <div className="table-wrap">
      <table className="t">
        <thead><tr><th>Job number</th><th>Customer</th><th>Location</th><th className="num">Submitted DWRs</th><th /></tr></thead>
        <tbody>
          {jobs.map((j) => (
            <tr key={j.id}>
              <td className="strong"><Link to={`/jobs/${j.id}`}>{j.jobNumber}</Link></td>
              <td>{j.company}</td><td>{j.location}</td>
              <td className="num">{j.submittedReports}</td>
              <td><Link to={`/report/new?job=${j.jobNumber}`}>New DWR</Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

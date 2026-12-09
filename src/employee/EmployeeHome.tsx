import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@fluentui/react-components';
import { api } from '../api';
import { Empty } from '../components/ui';
import { shortDate } from '../format';

/** My Open Jobs (or My Job History for closed jobs). Jobs only appear here after the employee saves a report under the number. */
export function EmployeeHome({ history }: { history?: boolean }) {
  const nav = useNavigate();
  const [jobs, setJobs] = useState<any[] | null>(null);
  const [approvals, setApprovals] = useState(0);
  useEffect(() => {
    api.get('/api/jobs').then((r) => setJobs(r.jobs.filter((j: any) => (j.status === 'Closed') === !!history)));
    api.get('/api/approvals').then((r) => setApprovals(r.approvals.filter((a: any) => a.status === 'Pending').length));
  }, [history]);

  return (
    <div className="page">
      <h1 className="page-title">{history ? 'My Job History' : 'My Open Jobs'}</h1>
      {!history && (
        <div className="row">
          <Button appearance="primary" size="large" onClick={() => nav('/report/new')}>Create Daily Work Report</Button>
          <Button size="large" onClick={() => nav('/add')}>Add Expense or Document</Button>
          {approvals > 0 && <Button size="large" onClick={() => nav('/approvals')}>Approvals <span className="chip red" style={{ marginLeft: 6 }}>{approvals}</span></Button>}
        </div>
      )}
      {jobs && jobs.length === 0 && (
        <Empty>{history ? 'No closed jobs yet.' : 'No open jobs yet. Choose Create Daily Work Report and type the job number you were given.'}</Empty>
      )}
      <div className="stack">
        {(jobs ?? []).map((j) => (
          <div key={j.id} className="job-card">
            <div className="jn"><Link to={`/jobs/${j.id}`}>{j.jobNumber}</Link></div>
            <div>{j.company} · {j.location}</div>
            <div className="muted small">Work date {shortDate(j.workDate)} · {j.submittedReports} submitted, {j.reportCount - j.submittedReports} draft</div>
            {!history && (
              <div className="row">
                <Button appearance="primary" onClick={() => nav(`/report/new?job=${encodeURIComponent(j.jobNumber)}`)}>Create Daily Work Report</Button>
                <Button onClick={() => nav(`/add?job=${encodeURIComponent(j.jobNumber)}`)}>Add Expense or Document</Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { Chip, Empty } from '../components/ui';
import { shortDate } from '../format';

/** Admin's read-only view of jobs. No rates, pricing terms or invoices. */
export function AdminJobs() {
  const [jobs, setJobs] = useState<any[] | null>(null);
  useEffect(() => void api.get('/api/jobs').then((r) => setJobs(r.jobs)), []);
  return (
    <div className="page">
      <h1 className="page-title">Jobs</h1>
      {jobs && jobs.length === 0 && <Empty>No jobs yet.</Empty>}
      {jobs && jobs.length > 0 && (
        <div className="card table-wrap">
          <table className="t">
            <thead><tr><th>Job number</th><th>Customer</th><th>Location</th><th>Requested by</th><th>Created</th><th>Status</th></tr></thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}><td className="strong"><Link to={`/jobs/${j.id}`}>{j.jobNumber}</Link></td><td>{j.company}</td><td>{j.location}</td><td>{j.requesterName}</td><td>{shortDate(j.createdAt)}</td><td><Chip>{j.status}</Chip></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

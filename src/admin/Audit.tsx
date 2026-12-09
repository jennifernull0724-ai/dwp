import { useEffect, useState } from 'react';
import { api } from '../api';
import { dateTime } from '../format';

export function Audit() {
  const [events, setEvents] = useState<any[]>([]);
  useEffect(() => void api.get('/api/audit').then((r) => setEvents(r.events)), []);
  return (
    <div className="page">
      <div>
        <h1 className="page-title">Audit history</h1>
        <div className="muted">Assignments, submissions, corrections, approvals and billing actions. Entries cannot be edited or deleted.</div>
      </div>
      <section className="card">
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap muted">{dateTime(e.ts)}</td>
                  <td>{e.actor_name ?? 'System'}</td>
                  <td className="strong">{e.action}</td>
                  <td className="muted small">{e.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

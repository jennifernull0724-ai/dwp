import { useCallback, useEffect, useState } from 'react';
import { Button, Field, Input, Select, Switch } from '@fluentui/react-components';
import { api, errorList } from '../api';
import { useAuth } from '../auth';
import { ErrorList } from '../components/ui';
import { ROLES, ROLE_LABELS } from '../../shared/constants';

export function Users() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<any[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [form, setForm] = useState({ name: '', email: '', role: 'employee', password: '' });
  const [reset, setReset] = useState<{ id: string; password: string } | null>(null);

  const load = useCallback(async () => setUsers((await api.get('/api/users')).users), []);
  useEffect(() => void load(), [load]);

  const run = async (fn: () => Promise<unknown>) => {
    setErrors([]);
    try {
      await fn();
      await load();
    } catch (e) {
      setErrors(errorList(e));
    }
  };

  return (
    <div className="page">
      <div>
        <h1 className="page-title">People &amp; Access</h1>
        <div className="muted">Each person has an individual account and one role. Admin manages people and access; rates and pricing are visible to Accounting only. Every change is recorded in the audit history.</div>
      </div>
      <ErrorList messages={errors} />
      <section className="card">
        <div className="table-wrap">
          <table className="t">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Active</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="strong">{u.name}</td>
                  <td>{u.email}</td>
                  <td>
                    <Select value={u.role} disabled={u.id === me!.id} onChange={(_, d) => run(() => api.patch(`/api/users/${u.id}`, { role: d.value }))}>
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td>
                    <Switch checked={u.active} disabled={u.id === me!.id} onChange={(_, d) => run(() => api.patch(`/api/users/${u.id}`, { active: d.checked }))} />
                  </td>
                  <td>
                    {reset && reset.id === u.id ? (
                      <div className="row" style={{ flexWrap: 'nowrap' }}>
                        <Input type="password" placeholder="New password (10+ chars)" value={reset.password} onChange={(_, d) => setReset({ id: u.id, password: d.value })} />
                        <Button size="small" appearance="primary" onClick={() => run(async () => { await api.patch(`/api/users/${u.id}`, { password: reset.password }); setReset(null); })}>
                          Set
                        </Button>
                      </div>
                    ) : (
                      <Button size="small" onClick={() => setReset({ id: u.id, password: '' })}>
                        Reset password
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="card">
        <h2 className="card-title">Add a person</h2>
        <div className="grid-4">
          <Field label="Name">
            <Input value={form.name} onChange={(_, d) => setForm({ ...form, name: d.value })} />
          </Field>
          <Field label="Email">
            <Input type="email" value={form.email} onChange={(_, d) => setForm({ ...form, email: d.value })} />
          </Field>
          <Field label="Role">
            <Select value={form.role} onChange={(_, d) => setForm({ ...form, role: d.value })}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Temporary password">
            <Input type="password" value={form.password} onChange={(_, d) => setForm({ ...form, password: d.value })} />
          </Field>
        </div>
        <div>
          <Button appearance="primary" onClick={() => run(async () => { await api.post('/api/users', form); setForm({ name: '', email: '', role: 'employee', password: '' }); })}>
            Create account
          </Button>
        </div>
      </section>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Button, Spinner } from '@fluentui/react-components';
import logo from './assets/bp-logo.png';
import { api } from './api';
import { useAuth } from './auth';
import type { Role } from '../shared/constants';
import { ROLE_LABELS } from '../shared/constants';
import { SignIn } from './pages/SignIn';
import { AdminJobs } from './pages/AdminJobs';
import { JobPage } from './pages/JobPage';
import { Users } from './admin/Users';
import { Audit } from './admin/Audit';
import { Queue } from './accounting/Queue';
import { MyJobs } from './requester/MyJobs';
import { RequestForm } from './requester/RequestForm';
import { EmployeeHome } from './employee/EmployeeHome';
import { ReportForm } from './dwr/ReportForm';
import { AddExpenseDoc } from './dwr/AddExpenseDoc';
import { ApprovalDetail, ApprovalList } from './approvals/Approvals';

const NAV: Record<Role, { to: string; label: string }[]> = {
  admin: [
    { to: '/people', label: 'People & Access' },
    { to: '/jobs', label: 'Jobs' },
    { to: '/audit', label: 'Audit' },
  ],
  accounting: [{ to: '/queue', label: 'Work Queue' }],
  manager: [{ to: '/my', label: 'My Jobs & Requests' }],
  whitehat: [{ to: '/my', label: 'My Jobs & Requests' }],
  employee: [
    { to: '/my-open', label: 'My Open Jobs' },
    { to: '/history', label: 'My Job History' },
  ],
};

export const homeFor = (role: Role) => ({ admin: '/people', accounting: '/queue', manager: '/my', whitehat: '/my', employee: '/my-open' })[role];

function Shell({ children }: { children: React.ReactNode }) {
  const { user, signOut, setUser } = useAuth();
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [hasApprovals, setHasApprovals] = useState(false);
  const loc = useLocation();
  const role = user!.role;

  useEffect(() => {
    if (role === 'admin' || role === 'accounting') return;
    api.get('/api/approvals').then((r) => {
      setHasApprovals(r.approvals.length > 0);
      setPendingApprovals(r.approvals.filter((a: any) => a.status === 'Pending').length);
    }).catch(() => undefined);
  }, [role, loc.pathname]);

  const reset = async () => {
    if (!window.confirm('Clear everything entered in the demo? The demo logins stay.')) return;
    await api.post('/api/demo/reset');
    window.location.assign('/');
  };
  const nav = hasApprovals ? [...NAV[role], { to: '/approvals', label: 'Approvals' }] : NAV[role];

  return (
    <>
      {user!.demo && (
        <div className="demo-banner">
          <span>Demo mode: demo accounts only. Records start empty and are kept until reset. Live Sage Intacct is disabled.</span>
          <button onClick={reset}>Clear demo records</button>
        </div>
      )}
      <header className="appbar">
        <div className="appbar-main">
          <img className="appbar-logo" src={logo} alt="B&P Enterprises" />
          <nav className="nav" aria-label="Main">
            {nav.map((n) => (
              <NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? 'active' : '')}>
                {n.label}
                {n.to === '/approvals' && pendingApprovals > 0 && <span className="chip red">{pendingApprovals}</span>}
              </NavLink>
            ))}
          </nav>
          <div className="user-area">
            <div style={{ textAlign: 'right', lineHeight: 1.2 }}>
              <div className="strong user-name">{user!.name}</div>
              <div className="muted small">{ROLE_LABELS[role]}</div>
            </div>
            <Button size="small" onClick={() => signOut().then(() => setUser(null))}>Sign out</Button>
          </div>
        </div>
      </header>
      <main>{children}</main>
    </>
  );
}

function Guard({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { user } = useAuth();
  if (!roles.includes(user!.role)) return <Navigate to={homeFor(user!.role)} replace />;
  return <>{children}</>;
}

export function App() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  if (loading) return <div style={{ padding: 40, textAlign: 'center' }}><Spinner label="Loading" /></div>;
  if (!user) return <SignIn />;

  const requesters: Role[] = ['manager', 'whitehat'];
  const field: Role[] = ['manager', 'whitehat', 'employee'];
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Navigate to={homeFor(user.role)} replace />} />
        <Route path="/people" element={<Guard roles={['admin']}><Users /></Guard>} />
        <Route path="/audit" element={<Guard roles={['admin']}><Audit /></Guard>} />
        <Route path="/jobs" element={<Guard roles={['admin']}><AdminJobs /></Guard>} />
        <Route path="/jobs/:id" element={<JobPage />} />
        <Route path="/queue/:tab?/:id?" element={<Guard roles={['accounting']}><Queue /></Guard>} />
        <Route path="/my" element={<Guard roles={requesters}><MyJobs /></Guard>} />
        <Route path="/request/new" element={<Guard roles={requesters}><RequestForm /></Guard>} />
        <Route path="/request/:id" element={<Guard roles={requesters}><RequestForm /></Guard>} />
        <Route path="/my-open" element={<Guard roles={['employee']}><EmployeeHome /></Guard>} />
        <Route path="/history" element={<Guard roles={['employee']}><EmployeeHome history /></Guard>} />
        <Route path="/report/new" element={<Guard roles={field}><ReportForm key="new" /></Guard>} />
        <Route path="/report/:id" element={<ReportForm key={pathname} />} />
        <Route path="/add" element={<Guard roles={field}><AddExpenseDoc /></Guard>} />
        <Route path="/approvals" element={<Guard roles={field}><ApprovalList /></Guard>} />
        <Route path="/approvals/:id" element={<Guard roles={field}><ApprovalDetail /></Guard>} />
        <Route path="*" element={<Navigate to={homeFor(user.role)} replace />} />
      </Routes>
    </Shell>
  );
}

import { useState } from 'react';
import { Button, Field, Input } from '@fluentui/react-components';
import logo from '../assets/bp-logo.png';
import { errorText } from '../api';
import { useAuth } from '../auth';
import { ErrorList } from '../components/ui';
import { ROLE_LABELS } from '../../shared/constants';
import type { Role } from '../../shared/constants';

export function SignIn() {
  const { signIn, demoEnabled, demoInfo } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showDemo, setShowDemo] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(email, password);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="signin">
      <div className="signin-card">
        <img className="signin-logo" src={logo} alt="B&P Enterprises" />
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: 22, fontWeight: 600 }}>Job Operations</h1>
          <div className="muted">Sign in with your B&amp;P account</div>
        </div>
        <form className="stack" onSubmit={submit}>
          <Field label="Email">
            <Input size="large" type="email" autoComplete="username" value={email} onChange={(_, d) => setEmail(d.value)} />
          </Field>
          <Field label="Password">
            <Input size="large" type="password" autoComplete="current-password" value={password} onChange={(_, d) => setPassword(d.value)} />
          </Field>
          <ErrorList messages={error ? [error] : []} />
          <Button appearance="primary" size="large" type="submit" disabled={busy || !email || !password} className="big-btn">
            Sign in
          </Button>
        </form>
        {demoEnabled && demoInfo && (
          <div className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 14 }}>
            {!showDemo ? (
              <Button size="large" onClick={() => setShowDemo(true)} className="big-btn">
                Explore Demo
              </Button>
            ) : (
              <>
                <div>
                  <div className="strong">Demo logins</div>
                  <div className="muted small">Isolated demo accounts with empty records. Anything you enter is kept.</div>
                </div>
                <div className="banner">
                  <div>
                    Password for every demo login: <strong data-testid="demo-password">{demoInfo.password}</strong>
                  </div>
                </div>
                {demoInfo.accounts.map((a) => (
                  <Button
                    key={a.email}
                    className="persona"
                    onClick={() => {
                      setEmail(a.email);
                      setPassword(demoInfo.password);
                      setError('');
                    }}
                  >
                    <span className="strong">
                      {ROLE_LABELS[a.role as Role]} · {a.name}
                    </span>
                    <span className="muted small">{a.email}</span>
                  </Button>
                ))}
                <div className="muted small">Tap an account to fill in the form, then Sign in.</div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

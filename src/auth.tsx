import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { api, onUnauthorized } from './api';
import type { Role } from '../shared/constants';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  demo: boolean;
}

interface AuthState {
  user: User | null;
  loading: boolean;
  demoEnabled: boolean;
  demoInfo: { password: string; accounts: { email: string; name: string; role: string }[] } | null;
  signIn: (email: string, password: string) => Promise<void>;
  signInDemo: (persona: string) => Promise<void>;
  signOut: () => Promise<void>;
  setUser: (u: User | null) => void;
}

const Ctx = createContext<AuthState>(null as unknown as AuthState);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [demoInfo, setDemoInfo] = useState<AuthState['demoInfo']>(null);

  useEffect(() => {
    (async () => {
      try {
        const cfg = await api.get('/api/config');
        setDemoEnabled(!!cfg.demoEnabled);
        setDemoInfo(cfg.demoEnabled ? { password: cfg.demoPassword, accounts: cfg.demoAccounts } : null);
        const me = await api.get('/api/auth/me').catch(() => null);
        setUser(me?.user ?? null);
      } finally {
        setLoading(false);
      }
    })();
    return onUnauthorized(() => setUser(null));
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const r = await api.post('/api/auth/login', { email, password });
    setUser(r.user);
  }, []);
  const signInDemo = useCallback(async (persona: string) => {
    const r = await api.post('/api/demo/session', { persona });
    setUser(r.user);
  }, []);
  const signOut = useCallback(async () => {
    await api.post('/api/auth/logout').catch(() => undefined);
    setUser(null);
  }, []);

  return <Ctx.Provider value={{ user, loading, demoEnabled, demoInfo, signIn, signInDemo, signOut, setUser }}>{children}</Ctx.Provider>;
}

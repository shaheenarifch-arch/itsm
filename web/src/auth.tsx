import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api/client';
import type { LoginResult, User } from './api/types';

interface AuthCtx { user: User | null; loading: boolean; login(u: string, p: string): Promise<User>; logout(): Promise<void> }
const Ctx = createContext<AuthCtx>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!getToken() && !import.meta.env.VITE_MOCK) { setLoading(false); return; }
    api.get<User>('/api/me').then(setUser).catch(() => setToken(null)).finally(() => setLoading(false));
  }, []);
  const login = async (username: string, password: string) => {
    const r = await api.post<LoginResult>('/api/auth/login', { username, password });
    setToken(r.token); setUser(r.user); return r.user;
  };
  const logout = async () => {
    try { await api.post('/api/auth/logout', {}); } catch { /* ignore */ }
    setToken(null); setUser(null);
  };
  return <Ctx.Provider value={{ user, loading, login, logout }}>{children}</Ctx.Provider>;
}

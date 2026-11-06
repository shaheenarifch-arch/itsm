import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { USE_MOCK } from '../api/client';
import { Field } from '../components/Help';

export function Login() {
  const { user, login } = useAuth();
    const loc = useLocation();
  const [u, setU] = useState('');
  const [p, setP] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to={(loc.state as any)?.from || (user.role === 'agent' ? '/' : '/portal')} replace />;
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      await login(u, p);
    } catch (x: any) { setErr(x.message || 'Sign in failed'); } finally { setBusy(false); }
  };
  return (
    <main className="login">
      <form className="card" onSubmit={submit}>
        <h1>Sign in</h1>
        <Field label="Email or username" help="The email address your IT team gave you.">
          {(id) => <input id={id} autoComplete="username" value={u} onChange={(e) => setU(e.target.value)} required />}
        </Field>
        <Field label="Password" help="Forgot it? Ask your service desk to reset it.">
          {(id) => <input id={id} type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} required />}
        </Field>
        {err && <p role="alert" className="error">{err}</p>}
        {/^Too many attempts/.test(err) && <p className="muted">For safety, sign-in pauses after several wrong passwords. Wait the time shown, or ask your service desk to reset your password.</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {USE_MOCK && <p className="muted">Mock mode: agent@example.com (agent) or user@example.com (portal user), any password.</p>}
      </form>
    </main>
  );
}

import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { Help } from '../components/Help';

type Tok = { id: string; name: string; scopes: string[]; createdAt: string; expiresAt: string; lastUsedAt: string | null; revokedAt: string | null; disabled: boolean; callsToday: number; active: boolean; login?: string; userName?: string };
const day = (s: string | null) => (s ? s.slice(0, 10) : 'never');
const state = (t: Tok) => (t.revokedAt ? 'revoked' : t.disabled ? 'disabled' : t.active ? 'active' : 'expired');

const STEPS = [
  'In Profile → Access tokens, create a token (read to look things up, write to also change things) and copy it. It is shown only once.',
  'In Claude (or another MCP client), add a custom connector / MCP server and paste the server URL below.',
  'Send the token as a bearer token: header Authorization: Bearer <your token>.',
  'Ask Floppy or your assistant something like "show my open incidents". Changes are previewed first, and closing needs approval in ITSM.',
];

export function HelpCard({ url }: { url: string }) {
  return (
    <section className="card" aria-label="Add to Claude or another client">
      <h2>Add to Claude / other client <Help text="Any assistant that supports MCP can use ITSM. Everything it does is done as you, with your permissions, and is logged." /></h2>
      <p>Server URL: <code>{url}</code></p>
      <ol>{STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
      <p><a href="https://modelcontextprotocol.io" target="_blank" rel="noreferrer">About MCP</a></p>
    </section>
  );
}

export function AccessTokens() {
  const [items, setItems] = useState<Tok[]>([]);
  const [name, setName] = useState('');
  const [write, setWrite] = useState(false);
  const [days, setDays] = useState(30);
  const [secret, setSecret] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(() => api.get<{ items: Tok[] }>('/api/tokens').then((r) => setItems(r.items)).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      const r = await api.post<Tok & { token: string }>('/api/tokens', { name, scopes: write ? ['read', 'write'] : ['read'], expiresInDays: days });
      setSecret(r.token); setName(''); load();
    } catch (x: any) { setErr(x.message); }
  };
  const revoke = async (id: string) => { setErr(''); try { await api.post(`/api/tokens/${id}/revoke`, {}); load(); } catch (x: any) { setErr(x.message); } };
  return (
    <div>
      <h1>Access tokens <Help text="Personal access tokens let an assistant or script act as you through the ITSM MCP server. Treat them like a password." /></h1>
      {err && <p role="alert" className="error">{err}</p>}
      {secret && (
        <div role="status" className="card">
          <p><b>Copy your new token now. It will not be shown again.</b></p>
          <code>{secret}</code>{' '}
          <button className="btn" onClick={() => navigator.clipboard?.writeText(secret)}>Copy</button>{' '}
          <button className="btn" onClick={() => setSecret('')}>Done</button>
        </div>
      )}
      <form className="card" onSubmit={create}>
        <h2>New token</h2>
        <label>Name <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} placeholder="Claude on my laptop" /></label>{' '}
        <label>Expires in <select value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 30, 90, 365].map((d) => <option key={d} value={d}>{d} days</option>)}</select></label>{' '}
        <label><input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} /> Allow changes (write) <Help text="Without this the token can only read. Even with it, closing records always needs approval." /></label>{' '}
        <button className="btn primary" type="submit">Create token</button>
      </form>
      <table>
        <thead><tr><th>Name</th><th>Access</th><th>Expires</th><th>Last used</th><th>Status</th><th /></tr></thead>
        <tbody>
          {items.map((t) => (
            <tr key={t.id}><td>{t.name}</td><td>{t.scopes.join(', ')}</td><td>{day(t.expiresAt)}</td><td>{day(t.lastUsedAt)}</td><td>{state(t)}</td>
              <td>{t.active && <button className="btn" onClick={() => revoke(t.id)} aria-label={`Revoke ${t.name}`}>Revoke</button>}</td></tr>))}
          {!items.length && <tr><td colSpan={6}>No tokens yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

type Admin = {
  serverUrl: string; settings: { enabled: boolean; disabledTools: string[] }; activeSessions: number;
  tools: { name: string; title: string; description: string; scope: string; needsApproval: boolean; inputSchema: unknown }[];
  clients: Tok[]; approvals: { id: string; tool: string; summary: string; status: string; requestedBy: string; createdAt: string }[];
};

export function McpAdmin() {
  const [a, setA] = useState<Admin | null>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      setA(await api.get<Admin>('/api/mcp/admin'));
      setLogs((await api.get<{ items: any[] }>('/api/mcp/logs')).items);
    } catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); await load(); } catch (e: any) { setErr(e.message); } };
  if (!a) return <div><h1>MCP server</h1>{err ? <p role="alert" className="error">{err}</p> : <p aria-busy="true">Loading…</p>}</div>;
  const toggleTool = (n: string) => act(() => api.patch('/api/mcp/settings', { disabledTools: a.settings.disabledTools.includes(n) ? a.settings.disabledTools.filter((x) => x !== n) : [...a.settings.disabledTools, n] }));
  return (
    <div>
      <h1>MCP server <Help text="Lets AI assistants work in ITSM through standard tools, as the signed-in user. Switch it off here at any time." /></h1>
      {err && <p role="alert" className="error">{err}</p>}
      <section className="card">
        <label><input type="checkbox" checked={a.settings.enabled} onChange={(e) => act(() => api.patch('/api/mcp/settings', { enabled: e.target.checked }))} /> Server is {a.settings.enabled ? 'on' : 'off'}</label>
        <p>Active sessions: {a.activeSessions}</p>
      </section>
      <HelpCard url={a.serverUrl} />
      <section className="card">
        <h2>Pending approvals <Help text="Closing records through an assistant never happens by itself. A person approves it here first." /></h2>
        <table><thead><tr><th>Request</th><th>By</th><th>Status</th><th /></tr></thead><tbody>
          {a.approvals.map((p) => (
            <tr key={p.id}><td>{p.summary}</td><td>{p.requestedBy}</td><td>{p.status}</td>
              <td>{p.status === 'pending' && <>
                <button className="btn primary" onClick={() => act(() => api.post(`/api/mcp/approvals/${p.id}/decision`, { decision: 'approve' }))}>Approve</button>{' '}
                <button className="btn" onClick={() => act(() => api.post(`/api/mcp/approvals/${p.id}/decision`, { decision: 'reject' }))}>Reject</button></>}</td></tr>))}
          {!a.approvals.length && <tr><td colSpan={4}>Nothing waiting.</td></tr>}
        </tbody></table>
      </section>
      <section className="card">
        <h2>Connected clients</h2>
        <table><thead><tr><th>Client</th><th>User</th><th>Access</th><th>Last used</th><th>Calls today</th><th>Status</th><th /></tr></thead><tbody>
          {a.clients.map((c) => (
            <tr key={c.id}><td>{c.name}</td><td>{c.userName ?? c.login}</td><td>{c.scopes.join(', ')}</td><td>{day(c.lastUsedAt)}</td><td>{c.callsToday}</td><td>{state(c)}</td>
              <td>{c.active && <button className="btn" onClick={() => act(() => api.post(`/api/mcp/clients/${c.id}/revoke`, {}))}>Revoke</button>}{' '}
                {!c.revokedAt && <button className="btn" onClick={() => act(() => api.post(`/api/mcp/clients/${c.id}/disable`, { disabled: !c.disabled }))}>{c.disabled ? 'Enable' : 'Kill switch'}</button>}</td></tr>))}
          {!a.clients.length && <tr><td colSpan={7}>No clients yet.</td></tr>}
        </tbody></table>
      </section>
      <section className="card">
        <h2>Tools <Help text="Untick a tool to stop all clients from using it." /></h2>
        <table><thead><tr><th>On</th><th>Tool</th><th>Access</th><th>What it does</th></tr></thead><tbody>
          {a.tools.map((t) => (
            <tr key={t.name}><td><input type="checkbox" aria-label={`Enable ${t.name}`} checked={!a.settings.disabledTools.includes(t.name)} onChange={() => toggleTool(t.name)} /></td>
              <td><code>{t.name}</code></td><td>{t.scope}{t.needsApproval ? ', needs approval' : ''}</td><td>{t.description}</td></tr>))}
        </tbody></table>
      </section>
      <section className="card">
        <h2>Recent calls</h2>
        <table><thead><tr><th>Time</th><th>Client</th><th>User</th><th>Tool</th><th>Result</th></tr></thead><tbody>
          {logs.map((l, i) => <tr key={i}><td>{String(l.ts).replace('T', ' ').slice(0, 19)}</td><td>{l.client}</td><td>{l.user}</td><td><code>{l.tool}</code></td><td>{l.result}</td></tr>)}
          {!logs.length && <tr><td colSpan={5}>No calls yet.</td></tr>}
        </tbody></table>
      </section>
    </div>
  );
}

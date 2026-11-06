import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, API_URL } from '../api/client';
import type { AccessToken } from '../api/types';
import { Field, Help } from '../components/Help';

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : 'never');

/** "Add to Claude" help card: how to connect an AI assistant to the ITSM MCP server. */
export function AddToClaude({ token }: { token?: string }) {
  const url = `${API_URL}/mcp`;
  const tok = token ?? '<your token>';
  const cli = `claude mcp add --transport http itsm ${url} --header "Authorization: Bearer ${tok}"`;
  const json = JSON.stringify({ mcpServers: { itsm: { type: 'http', url, headers: { Authorization: `Bearer ${tok}` } } } }, null, 2);
  return (
    <section className="card" aria-labelledby="add-claude">
      <h2 id="add-claude">Add to Claude <Help text="Connect an AI assistant to ITSM. It acts as you, with the scope of the token, and every call is logged." label="Help: Add to Claude" /></h2>
      <ol>
        <li>Create a token below and copy it (it is shown only once).</li>
        <li>In Claude Code, run:<pre><code>{cli}</code></pre></li>
        <li>Other MCP clients (Claude Desktop, Cursor, …): add a remote server with URL <code>{url}</code> and the header <code>Authorization: Bearer …</code>, or use this config:<pre><code>{json}</code></pre></li>
      </ol>
      <p>Use a <b>read</b> token unless the assistant should create comments or assign incidents. Treat the token like a password.</p>
    </section>
  );
}

export function AccessTokens() {
  const [items, setItems] = useState<AccessToken[]>([]);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<'read' | 'write'>('read');
  const [days, setDays] = useState(30);
  const [fresh, setFresh] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api.get<{ items: AccessToken[] }>('/api/tokens').then((r) => setItems(r.items)).catch((e) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const create = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    try {
      const r = await api.post<AccessToken & { token: string }>('/api/tokens', { name, scope, expiresInDays: days });
      setFresh(r.token); setName(''); load();
    } catch (err: any) { setError(err.message); }
  };
  const revoke = async (t: AccessToken) => {
    if (!window.confirm(`Revoke "${t.name}"? Clients using it stop working immediately.`)) return;
    try { await api.del(`/api/tokens/${t.id}`); load(); } catch (err: any) { setError(err.message); }
  };

  return (
    <div>
      <h1>Access tokens</h1>
      <p>Personal access tokens let AI assistants use ITSM through MCP as you. <Help text="A token has a scope (read or write), expires, and can be revoked at any time. Only a hash is stored, so a lost token cannot be shown again." label="Help: tokens" /></p>
      {error && <p role="alert" className="error">{error}</p>}
      {fresh && (
        <div role="status" className="card">
          <p><b>Copy your new token now. It will not be shown again.</b></p>
          <code>{fresh}</code>{' '}
          <button className="btn" onClick={() => navigator.clipboard?.writeText(fresh)}>Copy</button>{' '}
          <button className="btn" onClick={() => setFresh(null)}>Done</button>
        </div>
      )}
      <form className="section" onSubmit={create} aria-label="New token">
        <Field label="Name" help="What this token is for, for example 'Claude on my laptop'.">
          {(id) => <input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />}
        </Field>
        <Field label="Scope" help="Read can search and view. Write can also add comments, create incidents and assign them.">
          {(id) => <select id={id} value={scope} onChange={(e) => setScope(e.target.value as 'read' | 'write')}><option value="read">read</option><option value="write">write</option></select>}
        </Field>
        <Field label="Expires in (days)" help="1 to 90 days.">
          {(id) => <input id={id} type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} />}
        </Field>
        <button className="btn primary" type="submit">Create token</button>
      </form>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Scope</th><th>Ends</th><th>Last used</th><th>Client</th><th>Status</th><th /></tr></thead>
          <tbody>
            {items.length === 0 && <tr><td colSpan={7}>No tokens yet.</td></tr>}
            {items.map((t) => (
              <tr key={t.id}>
                <td>{t.name} <small>{t.hint}</small></td><td>{t.scope}</td><td>{fmt(t.expiresAt)}</td><td>{fmt(t.lastUsedAt)}</td><td>{t.lastClient ?? ''}</td><td>{t.status}</td>
                <td>{t.status === 'active' && <button className="btn" onClick={() => revoke(t)} aria-label={`Revoke ${t.name}`}>Revoke</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AddToClaude />
    </div>
  );
}

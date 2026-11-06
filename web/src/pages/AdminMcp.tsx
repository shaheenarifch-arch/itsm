import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import type { McpAdmin as Data, McpLogEntry } from '../api/types';
import { Help } from '../components/Help';
import { AddToClaude } from './AccessTokens';

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : 'never');

export function AdminMcp() {
  const [data, setData] = useState<Data | null>(null);
  const [logs, setLogs] = useState<McpLogEntry[]>([]);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      setData(await api.get<Data>('/api/admin/mcp'));
      setLogs((await api.get<{ items: McpLogEntry[] }>('/api/admin/mcp/logs?limit=50')).items);
    } catch (e: any) { setError(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  if (error) return <p role="alert" className="error">{error}</p>;
  if (!data) return <p aria-busy="true">Loading…</p>;

  const toggle = async () => { await api.patch('/api/admin/mcp', { enabled: !data.enabled }); load(); };
  const revoke = async (id: string, name: string) => {
    if (window.confirm(`Revoke "${name}"?`)) { await api.del(`/api/admin/mcp/tokens/${id}`); load(); }
  };
  return (
    <div>
      <h1>MCP server <Help text="The MCP server lets AI assistants use ITSM with personal access tokens. Switching it off stops all clients at once." label="Help: MCP server" /></h1>
      <section className="card">
        <p>Status: <b>{data.enabled ? 'On' : 'Off'}</b> · Endpoint: <code>{data.endpoint}</code> · Limits: {data.limits.perMinute} calls/min, {data.limits.writesPerMinute} writes/min per token</p>
        <button className="btn primary" onClick={toggle}>{data.enabled ? 'Switch off' : 'Switch on'}</button>
      </section>
      <h2>Clients</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Client</th><th>Tokens</th><th>Last used</th></tr></thead>
        <tbody>{data.clients.length === 0 && <tr><td colSpan={3}>No client has connected yet.</td></tr>}
          {data.clients.map((c) => <tr key={c.client}><td>{c.client}</td><td>{c.tokens}</td><td>{fmt(c.lastUsedAt)}</td></tr>)}</tbody>
      </table></div>
      <h2>Tokens</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Owner</th><th>Name</th><th>Scope</th><th>Ends</th><th>Last used</th><th>Status</th><th /></tr></thead>
        <tbody>{data.tokens.length === 0 && <tr><td colSpan={7}>No tokens.</td></tr>}
          {data.tokens.map((t) => (
            <tr key={t.id}><td>{t.owner}</td><td>{t.name} <small>{t.hint}</small></td><td>{t.scope}</td><td>{fmt(t.expiresAt)}</td><td>{fmt(t.lastUsedAt)}</td><td>{t.status}</td>
              <td>{t.status === 'active' && <button className="btn" onClick={() => revoke(t.id, t.name)} aria-label={`Revoke ${t.name}`}>Revoke</button>}</td></tr>
          ))}</tbody>
      </table></div>
      <h2>Recent calls</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Time</th><th>User</th><th>Client</th><th>Tool</th><th>Result</th></tr></thead>
        <tbody>{logs.length === 0 && <tr><td colSpan={5}>Nothing logged yet.</td></tr>}
          {logs.map((l, i) => <tr key={i}><td>{fmt(l.ts)}</td><td>{l.login ?? ''}</td><td>{l.client ?? ''}</td><td>{l.tool ?? l.event}</td><td>{l.ok ? 'ok' : l.error ?? 'failed'}</td></tr>)}</tbody>
      </table></div>
      <AddToClaude />
    </div>
  );
}

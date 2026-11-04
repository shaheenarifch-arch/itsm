import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Incident, ListResult, Summary } from '../api/types';
import { isOpen } from '../api/types';
import { Help } from '../components/Help';
import { Badge } from '../components/Badge';

function Bars({ data, title }: { data: Record<string, number>; title: string }) {
  const max = Math.max(1, ...Object.values(data));
  return (
    <ul className="bars" aria-label={title}>
      {Object.entries(data).sort().map(([k, v]) => (
        <li key={k}><span>{k}</span><span className="bar"><span style={{ width: `${(v / max) * 100}%` }} /></span><b>{v}</b></li>))}
    </ul>
  );
}

export function Dashboard() {
  const [s, setS] = useState<Summary | null>(null);
  const [mine, setMine] = useState<Incident[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get<Summary>('/api/stats/summary').then(setS).catch((e) => setErr(e.message));
    api.get<ListResult<Incident>>('/api/incidents?assigned_to=@me&sort=priority').then((r) => setMine(r.items.filter((i) => isOpen(i.state)))).catch(() => {});
  }, []);
  return (
    <div>
      <h1>Dashboard <Help text="A snapshot of open work. Counts update each time you open this page." /></h1>
      {err && <p role="alert" className="error">{err}</p>}
      {!s && !err && <p aria-busy="true">Loading…</p>}
      {s && (
        <div className="grid">
          <section className="card"><h2>Open tickets</h2><p className="big">{s.total_open}</p></section>
          <section className="card"><h2>By status <Help text="How many tickets are in each state." /></h2><Bars data={s.by_status} title="Tickets by status" /></section>
          <section className="card"><h2>By priority <Help text="1 is most urgent. Work from the top down." /></h2><Bars data={s.by_priority} title="Tickets by priority" /></section>
        </div>
      )}
      <section className="card">
        <h2>My open work <Help text="Open incidents assigned to you." /></h2>
        {mine.length === 0 ? <p className="muted">Nothing assigned to you.</p> : (
          <ul className="plain">{mine.map((i) => <li key={i.id}><Link to={`/incidents/${i.id}`}>{i.number}</Link> {i.short_description} <Badge value={i.state} /></li>)}</ul>)}
      </section>
    </div>
  );
}

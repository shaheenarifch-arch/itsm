import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { Incident, ListResult, ServiceRequest } from '../api/types';
import { Field, Help, Section } from '../components/Help';
import { Badge } from '../components/Badge';

export function Portal() {
  const [rows, setRows] = useState<{ n: string; s: string; st: string; t: string; u: string }[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    Promise.all([api.get<ListResult<Incident>>('/api/incidents?sort=updated_at&order=desc'), api.get<ListResult<ServiceRequest>>('/api/requests?sort=updated_at&order=desc')])
      .then(([i, r]) => setRows([
        ...i.items.map((x) => ({ n: x.number, s: x.short_description, st: x.state, t: 'Issue', u: x.updated_at })),
        ...r.items.map((x) => ({ n: x.number, s: x.short_description, st: x.state, t: 'Request', u: x.updated_at })),
      ].sort((a, b) => b.u.localeCompare(a.u)))).catch((e) => setErr(e.message));
  }, []);
  return (
    <div>
      <div className="row page-head"><h1>My tickets <Help text="Everything you have reported or asked for, newest first." /></h1><Link className="btn primary" to="/portal/new">Get help</Link></div>
      {err && <p role="alert" className="error">{err}</p>}
      {!rows && !err && <p aria-busy="true">Loading…</p>}
      {rows && (rows.length === 0 ? <p className="muted">You have no tickets yet.</p> : (
        <ul className="cards">{rows.map((r) => (
          <li key={r.n} className="card"><b>{r.n}</b> <span className="muted">{r.t}</span><p>{r.s}</p><Badge value={r.st} /> <span className="muted">updated {new Date(r.u).toLocaleDateString()}</span></li>))}</ul>))}
    </div>
  );
}

export function PortalNew() {
  const nav = useNavigate();
  const [type, setType] = useState<'incidents' | 'requests'>('incidents');
  const [short, setShort] = useState('');
  const [desc, setDesc] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    try { await api.post(`/api/${type}`, { short_description: short, description: desc }); nav('/portal'); } catch (x: any) { setErr(x.message); }
  };
  return (
    <div>
      <h1>Get help</h1>
      <form onSubmit={submit} aria-label="Get help form">
        <Section title="What do you need?" help="Pick one. Something broken is an issue; something you want is a request.">
          <Field label="Type" help="Issue: something is not working. Request: you need something new.">
            {(i) => <select id={i} value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="incidents">Report an issue</option><option value="requests">Request something</option></select>}
          </Field>
        </Section>
        <Section title="Tell us more" help="Write as you would to a colleague. We will ask if we need more.">
          <Field label="Summary" help="A few words, e.g. “Can't print”.">{(i) => <input id={i} value={short} onChange={(e) => setShort(e.target.value)} required />}</Field>
          <Field label="Details" help="What happened, and when? Optional.">{(i) => <textarea id={i} rows={5} value={desc} onChange={(e) => setDesc(e.target.value)} />}</Field>
        </Section>
        {err && <p role="alert" className="error">{err}</p>}
        <button className="btn primary">Submit</button>
      </form>
    </div>
  );
}

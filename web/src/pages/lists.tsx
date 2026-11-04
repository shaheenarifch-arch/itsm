import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { Change, CI, Incident, ListResult, ServiceRequest, User } from '../api/types';
import { INCIDENT_STATES, PRIORITIES, REQUEST_STATES, isOpen } from '../api/types';
import { ListView, type Column, type FilterDef } from '../components/ListView';
import { Badge } from '../components/Badge';
import { Help } from '../components/Help';

const opt = (a: string[]) => a.map((v) => ({ value: v, label: v }));
const fmt = (s: string) => new Date(s).toLocaleString();

const ticketCols = <T extends Incident | ServiceRequest>(): Column<T>[] => [
  { key: 'number', label: 'Number', sortable: true },
  { key: 'short_description', label: 'Summary', sortable: true },
  { key: 'state', label: 'State', sortable: true, render: (r) => <Badge value={r.state} /> },
  { key: 'priority', label: 'Priority', sortable: true, render: (r) => <Badge value={r.priority} /> },
  { key: 'assigned_to', label: 'Assigned to', sortable: true, render: (r) => r.assigned_to || '—' },
  { key: 'updated_at', label: 'Updated', sortable: true, render: (r) => fmt(r.updated_at) },
];
const mineOpt = [{ value: '@me', label: 'Me' }];

export function IncidentList() {
  const filters: FilterDef[] = [
    { key: 'state', label: 'State', options: opt(INCIDENT_STATES) },
    { key: 'priority', label: 'Priority', options: opt(PRIORITIES) },
    { key: 'assigned_to', label: 'Assigned to', options: mineOpt },
  ];
  return <ListView<Incident> name="incidents" title="Incidents" path="/api/incidents" defaultSort="updated_at"
    help="Something is broken or degraded. Use search and filters to narrow the list; the address bar keeps your filters so you can bookmark or share the view."
    columns={ticketCols<Incident>()} filters={filters} rowLink={(r) => `/incidents/${r.id}`} newLink="/incidents/new" />;
}

export function RequestList() {
  const filters: FilterDef[] = [
    { key: 'state', label: 'State', options: opt(REQUEST_STATES) },
    { key: 'priority', label: 'Priority', options: opt(PRIORITIES) },
    { key: 'assigned_to', label: 'Assigned to', options: mineOpt },
  ];
  return <ListView<ServiceRequest> name="requests" title="Requests" path="/api/requests" defaultSort="updated_at"
    help="Something a person asks for, such as new equipment or access." columns={ticketCols<ServiceRequest>()} filters={filters}
    rowLink={(r) => `/requests/${r.id}`} newLink="/requests/new" />;
}

export function ChangeList() {
  return <ListView<Change> name="changes" title="Changes" path="/api/changes" defaultSort="number"
    help="Planned changes to IT services. Read-only for now."
    columns={[
      { key: 'number', label: 'Number', sortable: true }, { key: 'short_description', label: 'Summary', sortable: true },
      { key: 'state', label: 'State', sortable: true, render: (r) => <Badge value={r.state} /> },
      { key: 'risk', label: 'Risk', sortable: true }, { key: 'planned_start', label: 'Planned start', render: (r) => fmt(r.planned_start) }]}
    filters={[{ key: 'state', label: 'State', options: opt(['Draft', 'Approved', 'Scheduled']) }, { key: 'risk', label: 'Risk', options: opt(['Low', 'Medium', 'High']) }]}
    rowLink={(r) => `/changes/${r.id}`} />;
}

export function CmdbList() {
  return <ListView<CI> name="cmdb" title="CMDB" path="/api/cis" defaultSort="name"
    help="Configuration items (CIs): the servers, devices and services your tickets relate to."
    columns={[{ key: 'name', label: 'Name', sortable: true }, { key: 'class', label: 'Class', sortable: true }, { key: 'status', label: 'Status', sortable: true },
      { key: 'owner', label: 'Owner' }, { key: 'environment', label: 'Environment' }]}
    filters={[{ key: 'class', label: 'Class', options: opt(['Server', 'Network device', 'Laptop']) }]}
    rowLink={(r) => `/cmdb/${r.id}`} />;
}

export function MyWork() {
  const [inc, setInc] = useState<Incident[]>([]);
  const [req, setReq] = useState<ServiceRequest[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get<User>('/api/me').then(async (me) => {
      // "assigned to me or my teams": fetch mine plus my teams' unassigned/assigned items
      const [i, r, t] = await Promise.all([
        api.get<ListResult<Incident>>('/api/incidents'), api.get<ListResult<ServiceRequest>>('/api/requests'),
        api.get<ListResult<{ id: string; name: string }>>('/api/teams'),
      ]);
      const myTeams = t.items.filter((x) => me.teams.includes(x.id)).map((x) => x.name);
      const mine = (x: { assigned_to: string | null; team: string | null; state: string }) =>
        isOpen(x.state) && (x.assigned_to === me.name || (x.team && myTeams.includes(x.team)));
      setInc(i.items.filter(mine)); setReq(r.items.filter(mine));
    }).catch((e) => setErr(e.message));
  }, []);
  const Table = ({ rows, base }: { rows: (Incident | ServiceRequest)[]; base: string }) => (
    <ul className="plain">{rows.length === 0 && <li className="muted">Nothing here.</li>}
      {rows.map((r) => <li key={r.id}><Link to={`/${base}/${r.id}`}>{r.number}</Link> {r.short_description} <Badge value={r.priority} /> <Badge value={r.state} /> <span className="muted">{r.assigned_to || 'team queue'}</span></li>)}</ul>
  );
  return (
    <div>
      <h1>My work <Help text="Open incidents and requests assigned to you or to one of your teams." /></h1>
      {err && <p role="alert" className="error">{err}</p>}
      <section className="card"><h2>Incidents <Help text="Open incidents in your queue." /></h2><Table rows={inc} base="incidents" /></section>
      <section className="card"><h2>Requests <Help text="Open requests in your queue." /></h2><Table rows={req} base="requests" /></section>
    </div>
  );
}

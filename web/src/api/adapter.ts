// Maps between the UI's view types (types.ts) and the ITSM API contract
// (server/openapi.yaml). The pages keep their simple shapes; this file is the
// only place that knows back-end status codes, numeric priorities, Ref objects and
// person/team ids. Mock mode (mock.ts) bypasses it.
import { HttpError } from './mock';
import type { CI, Change, Comment, Incident, ListResult, ServiceRequest, Summary, Team, User } from './types';
import { PRIORITIES } from './types';

export type Raw = (method: string, path: string, body?: unknown) => Promise<any>;

type Ref = { id: number; name: string } | null | undefined;
const refName = (r: Ref) => (r ? r.name : null);

// Back-end lifecycle codes → the UI's state labels.
const INCIDENT_STATE: Record<string, string> = {
  new: 'New', assigned: 'In Progress', escalated_tto: 'In Progress', escalated_ttr: 'In Progress',
  waiting_for_approval: 'On Hold', pending: 'On Hold', resolved: 'Resolved', closed: 'Closed',
};
const REQUEST_STATE: Record<string, string> = {
  new: 'New', waiting_for_approval: 'New', approved: 'Approved', assigned: 'In Progress', escalated_tto: 'In Progress',
  escalated_ttr: 'In Progress', pending: 'In Progress', resolved: 'Fulfilled', closed: 'Closed',
};
// UI state label → the status an agent can set (TicketUpdate.status). Other labels are not settable.
const SET_STATUS: Record<string, string> = { 'In Progress': 'assigned', 'On Hold': 'pending', Resolved: 'resolved', Fulfilled: 'resolved', Closed: 'closed' };
// Back-end CI classes for the UI's class filter.
const CI_CLASS: Record<string, string> = { Server: 'Server', 'Network device': 'NetworkDevice', Laptop: 'PC' };
const CI_LABEL: Record<string, string> = { Server: 'Server', NetworkDevice: 'Network device', PC: 'Laptop' };

const title = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '');
const priorityLabel = (n: number | null | undefined) => (n && n >= 1 && n <= 4 ? PRIORITIES[n - 1] : PRIORITIES[2]);
const priorityNumber = (label: string | undefined) => {
  const n = Number(String(label || '').trim().charAt(0));
  return n >= 1 && n <= 4 ? n : undefined;
};
const codesFor = (map: Record<string, string>, label: string) =>
  Object.entries(map).filter(([, l]) => l === label).map(([c]) => c).join(',');

const toComment = (c: any, i: number): Comment => ({ id: String(i + 1), author: c.author ?? '', body: c.message ?? '', created_at: c.date ?? '', kind: 'comment' });

function toIncident(t: any): Incident {
  return {
    id: String(t.id), number: t.ref ?? String(t.id), short_description: t.title ?? '', description: t.description ?? '',
    state: INCIDENT_STATE[t.status] ?? title(t.status), priority: priorityLabel(t.priority), caller: refName(t.caller) ?? '',
    assigned_to: refName(t.agent), team: refName(t.team), ci: null, created_at: t.createdAt ?? '', updated_at: t.updatedAt ?? '',
    ...(Array.isArray(t.comments) ? { comments: t.comments.map(toComment) } : {}),
  };
}

function toRequest(t: any): ServiceRequest & { comments?: Comment[] } {
  return {
    id: String(t.id), number: t.ref ?? String(t.id), short_description: t.title ?? '', description: t.description ?? '',
    state: REQUEST_STATE[t.status] ?? title(t.status), priority: priorityLabel(t.priority), requested_by: refName(t.caller) ?? '',
    assigned_to: refName(t.agent), team: refName(t.team), created_at: t.createdAt ?? '', updated_at: t.updatedAt ?? '',
    ...(Array.isArray(t.comments) ? { comments: t.comments.map(toComment) } : {}),
  };
}

const toChange = (c: any): Change => ({
  id: String(c.id), number: c.ref ?? String(c.id), short_description: c.title ?? '', description: c.description ?? '',
  state: title(c.status), risk: title(c.category), type: c.type ?? '', requested_by: refName(c.requestor) ?? '',
  planned_start: c.startAt ?? '', planned_end: c.endAt ?? '', created_at: c.createdAt ?? '',
});

const toCI = (c: any): CI => ({
  id: String(c.id), name: c.name ?? '', class: CI_LABEL[c.type] ?? c.type ?? '', status: title(c.status),
  owner: refName(c.organization) ?? '', environment: title(c.criticality), description: c.description ?? '',
});

const isAgent = (roles: string[] | undefined) => (roles ?? []).some((r) => !/^portal/i.test(r));
const meToUser = (m: any): User => ({ id: m.login, name: m.name, email: m.email ?? '', role: isAgent(m.roles) ? 'agent' : 'user', teams: [], admin: (m.roles ?? []).includes('Administrator') });
const personToUser = (p: any): User => ({ id: String(p.id), name: p.name, email: p.email ?? '', role: 'agent', teams: [] });

function sortRows<T>(rows: T[], sort: string | null, order: string | null): T[] {
  if (!sort) return rows;
  const dir = order === 'desc' ? -1 : 1;
  return [...rows].sort((a: any, b: any) => String(a[sort] ?? '').localeCompare(String(b[sort] ?? ''), undefined, { numeric: true }) * dir);
}

function toSummary(s: any): Summary {
  const by_status: Record<string, number> = {};
  const by_priority: Record<string, number> = {};
  let total_open = 0;
  for (const [code, n] of Object.entries<number>(s?.incidents?.byStatus ?? {})) {
    const label = INCIDENT_STATE[code] ?? title(code);
    by_status[label] = (by_status[label] ?? 0) + n;
    if (code !== 'resolved' && code !== 'closed') total_open += n;
  }
  for (const [k, n] of Object.entries<number>(s?.incidents?.byPriority ?? {})) {
    const label = k === 'none' ? 'None' : priorityLabel(Number(k));
    by_priority[label] = (by_priority[label] ?? 0) + n;
  }
  return { by_status, by_priority, total_open };
}

export function createApiAdapter(raw: Raw) {
  let me: any = null;
  let myPersonId: number | null = null;
  let people: any[] | null = null;
  let teams: any[] | null = null;
  const lastStatus = new Map<string, string>();

  const loadPeople = async () => (people ??= (await raw('GET', '/api/users?limit=500')).items ?? []);
  const loadTeams = async () => (teams ??= (await raw('GET', '/api/teams?limit=500')).items ?? []);
  const personId = async (name: string | null | undefined) => {
    if (!name) return null;
    const p = (await loadPeople()).find((x: any) => x.name === name);
    if (!p) throw new HttpError(400, `Unknown person: ${name}`);
    return p.id as number;
  };
  const teamId = async (name: string | null | undefined) => {
    if (!name) return null;
    const t = (await loadTeams()).find((x: any) => x.name === name);
    if (!t) throw new HttpError(400, `Unknown team: ${name}`);
    return t.id as number;
  };
  const myId = async () => {
    if (myPersonId != null) return myPersonId;
    me ??= await raw('GET', '/api/me');
    const all = await loadPeople();
    const p = all.find((x: any) => me.email && x.email === me.email) ?? all.find((x: any) => x.name === me.name);
    if (!p) throw new HttpError(400, 'Your account is not linked to a person record in the service desk.');
    myPersonId = p.id;
    return myPersonId as number;
  };

  return async function adapter(method: string, path: string, body?: any): Promise<any> {
    const url = new URL(path, 'http://x');
    const p = url.pathname;
    const sp = url.searchParams;
    const seg = p.replace(/^\/api\/?/, '').split('/').filter(Boolean);

    if (p === '/api/auth/login' && method === 'POST') {
      const r = await raw('POST', p, { login: body?.username ?? body?.email ?? '', password: body?.password ?? '' });
      me = r.user; myPersonId = null;
      return { token: 'session', user: meToUser(me) };
    }
    if (p === '/api/auth/logout') {
      me = null; myPersonId = null; people = null; teams = null; lastStatus.clear();
      return raw(method, p, body);
    }
    if (p === '/api/me') return meToUser((me = await raw('GET', p)));
    if (p === '/api/stats/summary') return toSummary(await raw('GET', p));
    if (p === '/api/users') return { items: (await raw('GET', '/api/users?limit=500')).items.map(personToUser), total: 0 };
    if (p === '/api/teams') {
      const items: Team[] = (await loadTeams()).map((t: any) => ({ id: String(t.id), name: t.name }));
      return { items, total: items.length };
    }

    const [kind, id, sub] = seg;
    if (kind === 'incidents' || kind === 'requests') {
      const map = kind === 'incidents' ? INCIDENT_STATE : REQUEST_STATE;
      const to = kind === 'incidents' ? toIncident : toRequest;
      if (method === 'GET' && !id) {
        const q = new URLSearchParams({ limit: '100' });
        if (sp.get('q')) q.set('q', sp.get('q')!);
        if (sp.get('state')) q.set('status', codesFor(map, sp.get('state')!) || sp.get('state')!);
        const pr = priorityNumber(sp.get('priority') ?? undefined);
        if (pr) q.set('priority', String(pr));
        if (sp.get('assigned_to') === '@me') q.set('agent', String(await myId()));
        const page = await raw('GET', `/api/${kind}?${q}`);
        const items = sortRows((page.items ?? []).map(to), sp.get('sort'), sp.get('order'));
        return { items, total: page.total ?? items.length } satisfies ListResult<unknown>;
      }
      if (method === 'GET' && id && !sub) {
        const t = await raw('GET', p);
        lastStatus.set(`${kind}/${id}`, t.status);
        return to(t);
      }
      if (method === 'POST' && !id) {
        const out: any = { title: body?.short_description ?? '', description: body?.description || body?.short_description || '' };
        const pr = priorityNumber(body?.priority);
        if (pr) out.urgency = pr;
        if (kind === 'requests') out.requestType = 'service_request';
        return to(await raw('POST', `/api/${kind}`, out));
      }
      if (method === 'PATCH' && id) {
        const out: any = {};
        if (body?.short_description !== undefined) out.title = body.short_description;
        if (body?.description !== undefined) out.description = body.description;
        const pr = priorityNumber(body?.priority);
        if (pr) out.urgency = pr;
        if (body?.assigned_to !== undefined) out.agent = await personId(body.assigned_to);
        if (body?.team !== undefined) out.team = await teamId(body.team);
        const current = lastStatus.get(`${kind}/${id}`);
        const want = body?.state ? SET_STATUS[body.state] : undefined;
        if (want && (!current || map[current] !== body.state)) out.status = want;
        const t = await raw('PATCH', p, out);
        lastStatus.set(`${kind}/${id}`, t.status);
        return to(t);
      }
      if (method === 'POST' && id && sub === 'comments') return toComment(await raw('POST', p, { message: body?.body ?? '' }), 0);
    }
    if (kind === 'changes') {
      if (method === 'GET' && !id) {
        const q = new URLSearchParams({ limit: '100' });
        if (sp.get('q')) q.set('q', sp.get('q')!);
        const page = await raw('GET', `/api/changes?${q}`);
        return { items: sortRows((page.items ?? []).map(toChange), sp.get('sort'), sp.get('order')), total: page.total ?? 0 };
      }
      if (method === 'GET' && id) return toChange(await raw('GET', p));
    }
    if (kind === 'cis') {
      if (method === 'GET' && !id) {
        const q = new URLSearchParams({ limit: '100' });
        if (sp.get('q')) q.set('q', sp.get('q')!);
        if (sp.get('class')) q.set('type', CI_CLASS[sp.get('class')!] ?? sp.get('class')!);
        const page = await raw('GET', `/api/cis?${q}`);
        return { items: sortRows((page.items ?? []).map(toCI), sp.get('sort'), sp.get('order')), total: page.total ?? 0 };
      }
      if (method === 'GET' && id) return toCI(await raw('GET', p));
    }
    return raw(method, path, body);
  };
}

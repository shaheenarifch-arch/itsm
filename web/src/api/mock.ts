import type { AccessToken, Change, CI, Comment, Incident, ServiceRequest, Summary, Team, User } from './types';
import { isOpen } from './types';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const d = (n: number) => new Date(Date.now() - n * 3600_000).toISOString();

export function seed() {
  const users: User[] = [
    { id: 'u1', name: 'Alex Agent', email: 'agent@example.com', role: 'agent', teams: ['t1'], admin: true },
    { id: 'u2', name: 'Sam Support', email: 'sam@example.com', role: 'agent', teams: ['t1', 't2'] },
    { id: 'u3', name: 'Una User', email: 'user@example.com', role: 'user', teams: [] },
  ];
  const teams: Team[] = [{ id: 't1', name: 'Service Desk' }, { id: 't2', name: 'Network' }];
  const subjects = ['Cannot connect to VPN', 'Laptop battery drains fast', 'Email not syncing on phone', 'Printer on floor 2 offline',
    'Shared drive is slow', 'Password reset loop', 'Wi-Fi drops in meeting room', 'Application crashes on start',
    'Monitor flickering', 'Access to CRM denied', 'Slow VPN in the evening', 'Teams audio echo'];
  const states = ['New', 'In Progress', 'On Hold', 'Resolved', 'In Progress', 'New'];
  const incidents: Incident[] = subjects.map((s, i) => ({
    id: `i${i + 1}`, number: `INC${String(1001 + i)}`, short_description: s,
    description: `${s}. Reported by the user; please investigate and update.`,
    state: states[i % states.length], priority: `${(i % 4) + 1} - ${['Critical', 'High', 'Medium', 'Low'][i % 4]}`,
    caller: 'Una User', assigned_to: i % 3 === 0 ? 'Alex Agent' : i % 3 === 1 ? 'Sam Support' : null,
    team: i % 2 ? 'Network' : 'Service Desk', ci: i % 2 ? 'ci2' : 'ci1', created_at: d(60 - i * 4), updated_at: d(30 - i),
    comments: [{ id: `c${i}`, author: 'Una User', body: 'First report of the problem.', created_at: d(50 - i), kind: 'comment' }],
  }));
  const requests: ServiceRequest[] = ['New laptop for new hire', 'Access to finance share', 'Install design software', 'Second monitor'].map((s, i) => ({
    id: `r${i + 1}`, number: `REQ${2001 + i}`, short_description: s, description: s,
    state: ['New', 'Approved', 'In Progress', 'Fulfilled'][i], priority: `${(i % 3) + 2} - ${['High', 'Medium', 'Low'][i % 3]}`,
    requested_by: 'Una User', assigned_to: i % 2 ? 'Sam Support' : 'Alex Agent', team: 'Service Desk', created_at: d(80 - i * 5), updated_at: d(20 - i),
  }));
  const changes: Change[] = ['Upgrade core switch firmware', 'Rotate VPN certificates', 'Migrate file server'].map((s, i) => ({
    id: `ch${i + 1}`, number: `CHG${3001 + i}`, short_description: s, description: `${s}. Includes rollback plan and communication.`,
    state: ['Scheduled', 'Approved', 'Draft'][i], risk: ['Medium', 'Low', 'High'][i], type: ['Normal', 'Standard', 'Normal'][i],
    requested_by: 'Sam Support', planned_start: d(-24 * (i + 1)), planned_end: d(-24 * (i + 1) + 2), created_at: d(100),
  }));
  const cis: CI[] = [
    { id: 'ci1', name: 'srv-app-01', class: 'Server', status: 'In production', owner: 'Service Desk', environment: 'Production', description: 'Primary application server.', related: ['ci2'] },
    { id: 'ci2', name: 'sw-core-01', class: 'Network device', status: 'In production', owner: 'Network', environment: 'Production', description: 'Core switch.', related: ['ci1'] },
    { id: 'ci3', name: 'lap-0412', class: 'Laptop', status: 'In stock', owner: 'Service Desk', environment: 'Office', description: 'Spare laptop.' },
  ];
  const tokens: AccessToken[] = [];
  return { users, teams, incidents, requests, changes, cis, tokens, mcpEnabled: true };
}

const match = (hay: string[], q?: string | null) => !q || hay.join(' ').toLowerCase().includes(q.toLowerCase());
function sortBy<T>(items: T[], sort?: string | null, order?: string | null) {
  if (!sort) return items;
  const dir = order === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => String((a as any)[sort] ?? '').localeCompare(String((b as any)[sort] ?? '')) * dir);
}

export function createMock(delay = 120) {
  const db = seed();
  let me: User | null = null;
  const wait = () => new Promise((r) => setTimeout(r, delay));

  return async function handle(method: string, path: string, body?: any): Promise<any> {
    await wait();
    const url = new URL(path, 'http://x');
    const p = url.pathname.replace(/^\/api/, '');
    const q = url.searchParams;
    const seg = p.split('/').filter(Boolean);

    if (p === '/auth/login' && method === 'POST') {
      const u = db.users.find((x) => x.email === body?.username || x.email === body?.email);
      if (!u || !body?.password) throw new HttpError(401, 'Wrong username or password');
      me = u;
      return { token: `mock-${u.id}`, user: u };
    }
    if (p === '/auth/logout') { me = null; return {}; }
    if (!me) throw new HttpError(401, 'Not signed in');
    if (p === '/me') return me;
    if (p === '/users') return { items: db.users, total: db.users.length };
    if (p === '/teams') return { items: db.teams, total: db.teams.length };

    const list = <T extends { id: string }>(all: T[], fields: (x: T) => string[], filters: string[]) => {
      let r = all.filter((x) => match(fields(x), q.get('q')));
      for (const f of filters) { const v = q.get(f); if (v) r = r.filter((x) => String((x as any)[f]) === (v === '@me' ? me!.name : v)); }
      if (me!.role === 'user') r = r.filter((x) => ['caller', 'requested_by'].some((k) => (x as any)[k] === me!.name));
      r = sortBy(r, q.get('sort'), q.get('order'));
      return { items: r, total: r.length };
    };
    const now = () => new Date().toISOString();
    const nextNo = (pre: string, arr: { number: string }[]) => pre + (Math.max(...arr.map((a) => +a.number.slice(3))) + 1);

    if (p === '/tokens' && method === 'GET') return { items: db.tokens.map((t) => ({ ...t })) };
    if (p === '/tokens' && method === 'POST') {
      const t: AccessToken = { id: `tok${db.tokens.length + 1}`, name: body.name, scope: body.scope, hint: '…mock', createdAt: now(),
        expiresAt: new Date(Date.now() + (body.expiresInDays ?? 30) * 86400_000).toISOString(), lastUsedAt: null, lastClient: null, status: 'active' };
      db.tokens.push(t); return { ...t, token: 'itsm_pat_mock_example_token' };
    }
    if (seg[0] === 'tokens' && method === 'DELETE') {
      const t = db.tokens.find((x) => x.id === seg[1]); if (!t) throw new HttpError(404, 'Not found'); t.status = 'revoked'; return null;
    }
    if (p === '/admin/mcp' && method === 'GET') return { enabled: db.mcpEnabled, endpoint: 'https://itsm-api.getservices.ai/mcp', tokens: db.tokens, clients: [], limits: { perMinute: 60, writesPerMinute: 10 } };
    if (p === '/admin/mcp' && method === 'PATCH') { db.mcpEnabled = !!body.enabled; return { enabled: db.mcpEnabled }; }
    if (p === '/admin/mcp/logs') return { items: [] };

    if (p === '/stats/summary') {
      const open = [...db.incidents, ...db.requests];
      const s: Summary = { by_status: {}, by_priority: {}, total_open: open.filter((x) => isOpen(x.state)).length };
      for (const x of open) { s.by_status[x.state] = (s.by_status[x.state] || 0) + 1; s.by_priority[x.priority] = (s.by_priority[x.priority] || 0) + 1; }
      return s;
    }

    if (seg[0] === 'incidents') {
      if (seg.length === 1 && method === 'GET') return list(db.incidents, (x) => [x.number, x.short_description, x.description], ['state', 'priority', 'assigned_to', 'team']);
      if (seg.length === 1 && method === 'POST') {
        const inc: Incident = { id: `i${db.incidents.length + 1}`, number: nextNo('INC', db.incidents), short_description: body.short_description, description: body.description || '',
          state: 'New', priority: body.priority || '3 - Medium', caller: me.name, assigned_to: null, team: null, ci: body.ci || null, created_at: now(), updated_at: now(), comments: [] };
        db.incidents.unshift(inc); return inc;
      }
      const inc = db.incidents.find((x) => x.id === seg[1]);
      if (!inc) throw new HttpError(404, 'Incident not found');
      if (seg[2] === 'comments' && method === 'POST') {
        const c: Comment = { id: `c${Date.now()}`, author: me.name, body: body.body, created_at: now(), kind: 'comment' };
        inc.comments = [...(inc.comments || []), c]; return c;
      }
      if (method === 'GET') return inc;
      if (method === 'PATCH' || method === 'PUT') {
        const log: string[] = [];
        for (const k of ['state', 'priority', 'assigned_to', 'team', 'short_description', 'description'] as const)
          if (k in body && body[k] !== (inc as any)[k]) { if (['state', 'priority', 'assigned_to'].includes(k)) log.push(`${k} → ${body[k] || 'unassigned'}`); (inc as any)[k] = body[k]; }
        inc.updated_at = now();
        if (log.length) inc.comments = [...(inc.comments || []), { id: `s${Date.now()}`, author: me.name, body: log.join(', '), created_at: now(), kind: 'system' }];
        return inc;
      }
    }
    if (seg[0] === 'requests') {
      if (seg.length === 1 && method === 'GET') return list(db.requests, (x) => [x.number, x.short_description], ['state', 'priority', 'assigned_to']);
      if (seg.length === 1 && method === 'POST') {
        const r: ServiceRequest = { id: `r${db.requests.length + 1}`, number: nextNo('REQ', db.requests), short_description: body.short_description, description: body.description || '',
          state: 'New', priority: body.priority || '3 - Medium', requested_by: me.name, assigned_to: null, team: null, created_at: now(), updated_at: now() };
        db.requests.unshift(r); return r;
      }
      const r = db.requests.find((x) => x.id === seg[1]);
      if (!r) throw new HttpError(404, 'Request not found');
      if (method === 'GET') return r;
      Object.assign(r, body, { updated_at: now() }); return r;
    }
    if (seg[0] === 'changes') {
      if (seg.length === 1) return list(db.changes, (x) => [x.number, x.short_description], ['state', 'risk']);
      const c = db.changes.find((x) => x.id === seg[1]); if (!c) throw new HttpError(404, 'Change not found'); return c;
    }
    if (seg[0] === 'cis') {
      if (seg.length === 1) return list(db.cis, (x) => [x.name, x.class], ['class', 'status']);
      const c = db.cis.find((x) => x.id === seg[1]); if (!c) throw new HttpError(404, 'CI not found'); return c;
    }
    throw new HttpError(404, `No mock for ${method} ${p}`);
  };
}

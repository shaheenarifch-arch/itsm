// The adapter translates between the UI's view types and the ITSM API contract
// (server/openapi.yaml). A fake API transport records every call.
import { describe, expect, it } from 'vitest';
import { createApiAdapter, type Raw } from '../api/adapter';
import { HttpError } from '../api/mock';

function fakeApi() {
  const calls: { method: string; path: string; body?: any }[] = [];
  const ticket = (id: number, status: string, priority: number) => ({
    id, ref: `I-${String(id).padStart(6, '0')}`, title: `Ticket ${id}`, description: 'd', status, impact: 2, urgency: priority, priority,
    origin: 'portal', caller: { id: 3, name: 'Ann Caller' }, team: { id: 5, name: 'Network' }, agent: { id: 7, name: 'Shaheen Arif' },
    service: null, createdAt: '2026-11-01T10:00:00Z', updatedAt: `2026-11-0${id}T10:00:00Z`,
  });
  const raw: Raw = async (method, path, body) => {
    calls.push({ method, path, body });
    const p = new URL(path, 'http://x').pathname;
    if (p === '/api/auth/login') {
      if ((body as any).login !== 'shaheen') throw new HttpError(401, 'Invalid login or password');
      return { user: { login: 'shaheen', name: 'Shaheen Arif', email: 'shaheen@example.com', roles: ['Support Agent'] } };
    }
    if (p === '/api/me') return { login: 'shaheen', name: 'Shaheen Arif', email: 'shaheen@example.com', roles: ['Support Agent'] };
    if (p === '/api/users') return { total: 2, items: [{ id: 3, name: 'Ann Caller', email: 'ann@example.com' }, { id: 7, name: 'Shaheen Arif', email: 'shaheen@example.com' }] };
    if (p === '/api/teams') return { total: 1, items: [{ id: 5, name: 'Network' }] };
    if (p === '/api/incidents' && method === 'GET') return { total: 2, limit: 100, offset: 0, items: [ticket(1, 'assigned', 2), ticket(2, 'new', 1)] };
    if (p === '/api/incidents/1' && method === 'GET') return { ...ticket(1, 'assigned', 2), comments: [{ date: '2026-11-02T09:00:00Z', author: 'shaheen', message: 'On it' }] };
    if (p === '/api/incidents/1' && method === 'PATCH') return { ...ticket(1, (body as any).status ?? 'assigned', 2) };
    if (p === '/api/incidents' && method === 'POST') return ticket(9, 'new', (body as any).urgency ?? 3);
    if (p === '/api/incidents/1/comments') return { date: '2026-11-03T09:00:00Z', author: 'shaheen', message: (body as any).message };
    if (p === '/api/stats/summary')
      return { generatedAt: 'x', incidents: { total: 6, byStatus: { new: 2, assigned: 1, escalated_tto: 1, resolved: 2 }, byPriority: { '1': 1, '3': 5 } }, requests: {}, changes: {} };
    throw new HttpError(404, `no fake for ${method} ${path}`);
  };
  return { raw, calls };
}

describe('API adapter', () => {
  it('logs in with the API field names and maps the user', async () => {
    const { raw, calls } = fakeApi();
    const api = createApiAdapter(raw);
    const r = await api('POST', '/api/auth/login', { username: 'shaheen', password: 'pw' });
    expect(calls[0].body).toEqual({ login: 'shaheen', password: 'pw' });
    expect(r.user).toMatchObject({ id: 'shaheen', name: 'Shaheen Arif', role: 'agent' });
    await expect(api('POST', '/api/auth/login', { username: 'x', password: 'y' })).rejects.toThrow('Invalid login');
  });

  it('translates list filters and maps tickets to the UI shape', async () => {
    const { raw, calls } = fakeApi();
    const api = createApiAdapter(raw);
    const r = await api('GET', '/api/incidents?state=In%20Progress&priority=2%20-%20High&assigned_to=%40me&sort=updated_at&order=desc');
    const list = calls.find((c) => c.path.startsWith('/api/incidents'))!;
    const q = new URL(list.path, 'http://x').searchParams;
    expect(q.get('status')).toBe('assigned,escalated_tto,escalated_ttr');
    expect(q.get('priority')).toBe('2');
    expect(q.get('agent')).toBe('7');
    expect(r.total).toBe(2);
    expect(r.items[0]).toMatchObject({ id: '2', number: 'I-000002', short_description: 'Ticket 2', state: 'New', priority: '1 - Critical', assigned_to: 'Shaheen Arif', team: 'Network' });
    expect(r.items[1].state).toBe('In Progress');
  });

  it('maps edits, status changes, assignment and comments', async () => {
    const { raw, calls } = fakeApi();
    const api = createApiAdapter(raw);
    const t = await api('GET', '/api/incidents/1');
    expect(t.comments).toEqual([{ id: '1', author: 'shaheen', body: 'On it', created_at: '2026-11-02T09:00:00Z', kind: 'comment' }]);

    await api('PATCH', '/api/incidents/1', { short_description: 'New title', description: 'd', state: 'In Progress', priority: '1 - Critical', assigned_to: 'Ann Caller', team: 'Network' });
    let patch = calls.filter((c) => c.method === 'PATCH').at(-1)!;
    expect(patch.body).toEqual({ title: 'New title', description: 'd', urgency: 1, agent: 3, team: 5 });

    await api('PATCH', '/api/incidents/1', { state: 'Resolved', assigned_to: null });
    patch = calls.filter((c) => c.method === 'PATCH').at(-1)!;
    expect(patch.body).toEqual({ status: 'resolved', agent: null });

    await expect(api('PATCH', '/api/incidents/1', { assigned_to: 'Nobody' })).rejects.toThrow('Unknown person');

    await api('POST', '/api/incidents/1/comments', { body: 'Fixed' });
    expect(calls.at(-1)!.body).toEqual({ message: 'Fixed' });

    const created = await api('POST', '/api/incidents', { short_description: 'VPN down', description: '', priority: '2 - High' });
    expect(calls.at(-1)!.body).toEqual({ title: 'VPN down', description: 'VPN down', urgency: 2 });
    expect(created.id).toBe('9');
  });

  it('maps the dashboard summary', async () => {
    const { raw } = fakeApi();
    const s = await createApiAdapter(raw)('GET', '/api/stats/summary');
    expect(s.by_status).toEqual({ New: 2, 'In Progress': 2, Resolved: 2 });
    expect(s.by_priority).toEqual({ '1 - Critical': 1, '3 - Medium': 5 });
    expect(s.total_open).toBe(4);
  });
});

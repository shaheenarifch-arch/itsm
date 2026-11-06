import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkItem, DEFAULT_ITEMS } from '../src/catalog.js';
import { start } from './helpers.js';

const byName = async (s, name) => (await s.call('GET', '/api/catalog')).body.items.find((i) => i.name === name);

test('default catalog is there and validates', async () => {
  for (const it of DEFAULT_ITEMS) checkItem(it);
  const s = await start();
  try {
    assert.equal((await s.call('GET', '/api/catalog')).status, 401);
    await s.login('erin', 'demo'); // portal user can browse and order
    const { body } = await s.call('GET', '/api/catalog');
    assert.equal(body.items.length, DEFAULT_ITEMS.length);
    assert.ok(body.items.every((i) => i.questions.length && i.active));
  } finally { await s.close(); }
});

test('end to end: order with approval -> tasks -> all closed -> request resolved', async () => {
  const s = await start();
  try {
    await s.login('erin', 'demo');
    const printer = await byName(s, 'Network printer');
    // validation: required answers and choice values
    const badOrder = await s.call('POST', `/api/catalog/${printer.id}/order`, { answers: { location: 'Floor 3', type: 'Laser' } });
    assert.equal(badOrder.status, 400);
    assert.ok(badOrder.body.error.details.some((d) => d.field === 'type'));
    assert.ok(badOrder.body.error.details.some((d) => d.field === 'cost_center'));

    const o = await s.call('POST', `/api/catalog/${printer.id}/order`, { answers: { location: 'Floor 3', type: 'Mono laser', cost_center: '4410' } });
    assert.equal(o.status, 201);
    const { order, ticket } = o.body;
    assert.match(ticket.ref, /^R-/);
    assert.equal(order.state, 'awaiting_approval');
    assert.equal(order.tasks.length, 0);
    assert.match(order.number, /^ORD-\d{6}$/);
    const req = await s.call('GET', `/api/requests/${ticket.id}`);
    assert.match(req.body.description, /Cost center: 4410/);
    assert.ok(req.body.comments.some((c) => /waiting for approval/.test(c.message)));

    // requester sees own order; cannot approve; can't see tasks
    assert.equal((await s.call('GET', `/api/orders/${order.id}`)).status, 200);
    assert.equal((await s.call('POST', `/api/orders/${order.id}/approval`, { decision: 'approve' })).status, 403);
    assert.equal((await s.call('GET', '/api/fulfillment-tasks')).status, 403);

    // admin approves -> 2 tasks
    s.clearCookie();
    await s.login('carol', 'demo');
    const pending = (await s.call('GET', '/api/approvals')).body.items;
    assert.deepEqual(pending.map((x) => x.id), [order.id]);
    assert.equal((await s.call('POST', `/api/orders/${order.id}/approval`, { decision: 'reject' })).status, 400, 'reject needs a note');
    const ap = await s.call('POST', `/api/orders/${order.id}/approval`, { decision: 'approve', note: 'ok for floor 3' });
    assert.equal(ap.body.state, 'in_fulfillment');
    assert.deepEqual(ap.body.tasks.map((t) => t.team), ['Service Desk', 'Network Operations']);
    assert.equal((await s.call('POST', `/api/orders/${order.id}/approval`, { decision: 'approve' })).status, 409);

    // agent works the tasks
    s.clearCookie();
    await s.login('alice', 'demo');
    const open = (await s.call('GET', '/api/fulfillment-tasks')).body.items;
    assert.equal(open.length, 2);
    const [t1, t2] = ap.body.tasks;
    assert.equal((await s.call('POST', `/api/fulfillment-tasks/${t1.id}`, { action: 'close' })).status, 400, 'close needs a note');
    assert.equal((await s.call('POST', `/api/fulfillment-tasks/${t1.id}`, { action: 'start' })).body.task.state, 'in_progress');
    let r = await s.call('POST', `/api/fulfillment-tasks/${t1.id}`, { action: 'close', note: 'PO 5512 placed' });
    assert.equal(r.body.order.state, 'in_fulfillment');
    r = await s.call('POST', `/api/fulfillment-tasks/${t2.id}`, { action: 'close', note: 'Installed as PRN-FL3-02' });
    assert.equal(r.body.order.state, 'fulfilled');
    assert.equal(r.body.order.ticketSync.ok, true);
    assert.equal((await s.call('POST', `/api/fulfillment-tasks/${t2.id}`, { action: 'close', note: 'again' })).status, 409);

    const done = await s.call('GET', `/api/requests/${ticket.id}`);
    assert.equal(done.body.status, 'resolved');
    assert.match(done.body.solution, /PRN-FL3-02/);
    const byTicket = await s.call('GET', `/api/orders/by-ticket/requests/${ticket.id}`);
    assert.equal(byTicket.body.id, order.id);
    assert.ok(byTicket.body.history.length >= 5);
    assert.equal((await s.call('GET', '/api/fulfillment-tasks')).body.items.length, 0);
  } finally { await s.close(); }
});

test('no-approval item starts work at once; incident item logs an incident', async () => {
  const s = await start();
  try {
    await s.login('alice', 'demo');
    const mb = await byName(s, 'Shared mailbox');
    const o = await s.call('POST', `/api/catalog/${mb.id}/order`, { answers: { address: 'finance@x.com', members: 'Ann, Raj' } });
    assert.equal(o.body.order.state, 'in_fulfillment');
    assert.equal(o.body.order.tasks.length, 1);
    const issue = await byName(s, 'Report an issue');
    const i = await s.call('POST', `/api/catalog/${issue.id}/order`, { answers: { summary: 'Printer jammed', details: 'Floor 3 printer shows error 49', impact: 'My team' } });
    assert.equal(i.status, 201);
    assert.match(i.body.ticket.ref, /^I-/);
    assert.equal(i.body.ticket.title, 'Printer jammed');
    assert.equal(i.body.order.state, 'logged');
    const mine = (await s.call('GET', '/api/orders')).body.items;
    assert.equal(mine.length, 2);
  } finally { await s.close(); }
});

test('reject closes the order and resolves the ticket with the reason', async () => {
  const s = await start();
  try {
    await s.login('carol', 'demo');
    const vpn = await byName(s, 'VPN access');
    const o = (await s.call('POST', `/api/catalog/${vpn.id}/order`, { answers: { reason: 'travel' } })).body;
    const r = await s.call('POST', `/api/orders/${o.order.id}/approval`, { decision: 'reject', note: 'Use the office network' });
    assert.equal(r.body.state, 'rejected');
    assert.equal(r.body.approval.self, true);
    assert.equal((await s.call('GET', `/api/requests/${o.ticket.id}`)).body.status, 'resolved');
  } finally { await s.close(); }
});

test('admins add catalog items (e.g. from Builder Studio); others cannot', async () => {
  const s = await start();
  try {
    const def = {
      name: 'Monitor', category: 'hardware', creates: 'request', approval: 'none', description: 'A second screen.',
      questions: [{ key: 'size', label: 'Size', type: 'choice', options: ['24"', '27"'], required: true }],
      tasks: [{ title: 'Deliver monitor', team: 'Service Desk' }], source: 'builder',
    };
    await s.login('alice', 'demo');
    assert.equal((await s.call('POST', '/api/catalog', def)).status, 403);
    s.clearCookie();
    await s.login('carol', 'demo');
    assert.equal((await s.call('POST', '/api/catalog', { ...def, tasks: [] })).status, 400);
    assert.equal((await s.call('POST', '/api/catalog', { ...def, questions: [{ key: 'Bad Key', label: 'x', type: 'text' }] })).status, 400);
    const c = await s.call('POST', '/api/catalog', def);
    assert.equal(c.status, 201);
    assert.equal(c.body.source, 'builder');
    assert.equal((await s.call('POST', '/api/catalog', def)).status, 409, 'no duplicate names');
    const off = await s.call('PATCH', `/api/catalog/${c.body.id}`, { active: false });
    assert.equal(off.body.version, 2);
    assert.ok(!(await byName(s, 'Monitor')));
  } finally { await s.close(); }
});

test('request comments endpoint', async () => {
  const s = await start();
  try {
    await s.login('alice', 'demo');
    const c = await s.call('POST', '/api/requests/1/comments', { message: 'On it' });
    assert.equal(c.status, 201);
  } finally { await s.close(); }
});

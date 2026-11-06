// Service Catalog: catalog items (with order-form questions), orders, approvals and fulfillment tasks.
//
//   order an item -> a real ticket (user request, or incident for "report an issue" items) in the back end
//                 -> approval (if the item needs one) -> one fulfillment task per team step
//                 -> every task closed -> order fulfilled -> ticket resolved with a summary
//
// Catalog, orders and tasks live in catalog.json in the data dir (written atomically). The ticket itself
// lives in the back end, and every step is also written to the ticket's public log, so the history is in
// both places. Back-end refusals never break the order: they are recorded on it (ticketSync) and shown.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './errors.js';
import { ENTITIES } from './mapping.js';

export const CATEGORIES = ['hardware', 'access', 'email', 'software', 'network', 'other'];
const Q_TYPES = ['text', 'textarea', 'choice'];
const MAX = { name: 120, text: 600, answer: 2000, questions: 12, tasks: 6, options: 12 };
const bad = (msg, details) => new HttpError(400, 'validation_failed', msg, details);
const now = () => new Date().toISOString();
const str = (v, max) => typeof v === 'string' && v.trim() && v.length <= max;

/** Default catalog, created on first run. Teams match the seeded teams. */
export const DEFAULT_ITEMS = [
  {
    name: 'New laptop', category: 'hardware', creates: 'request', approval: 'manager',
    description: 'A standard-build laptop for a new starter or a replacement.',
    help: 'Your manager approves it, then the Service Desk orders and sets it up.',
    questions: [
      { key: 'model', label: 'Model', type: 'choice', options: ['Standard 14"', 'Performance 16"'], required: true },
      { key: 'for_whom', label: 'Who is it for?', type: 'text', required: true, help: 'Full name of the person who will use it.' },
      { key: 'needed_by', label: 'Needed by', type: 'text', required: false, help: 'A date, e.g. 2026-11-20.' },
    ],
    tasks: [{ title: 'Order the laptop', team: 'Service Desk' }, { title: 'Image, enrol and hand over', team: 'Service Desk' }],
  },
  {
    name: 'Network printer', category: 'hardware', creates: 'request', approval: 'manager',
    description: 'A new network printer for an office floor.',
    help: 'After approval, the printer is ordered, then installed and added to the print server.',
    questions: [
      { key: 'location', label: 'Floor / room', type: 'text', required: true },
      { key: 'type', label: 'Printer type', type: 'choice', options: ['Mono laser', 'Colour laser', 'Multifunction'], required: true },
      { key: 'cost_center', label: 'Cost center', type: 'text', required: true },
    ],
    tasks: [{ title: 'Order the printer', team: 'Service Desk' }, { title: 'Install and add to the print server', team: 'Network Operations' }],
  },
  {
    name: 'Shared drive access', category: 'access', creates: 'request', approval: 'manager',
    description: 'Read or write access to a shared folder.',
    help: 'The folder owner\'s manager approves; Application Support grants the access.',
    questions: [
      { key: 'folder', label: 'Folder or drive', type: 'text', required: true, help: 'e.g. \\\\files\\Finance' },
      { key: 'level', label: 'Access level', type: 'choice', options: ['Read', 'Read and write'], required: true },
      { key: 'reason', label: 'Why do you need it?', type: 'textarea', required: true },
    ],
    tasks: [{ title: 'Grant folder access', team: 'Application Support' }],
  },
  {
    name: 'Application access', category: 'access', creates: 'request', approval: 'manager',
    description: 'An account or role in a business application.',
    help: 'Approved by your manager, then set up by Application Support.',
    questions: [
      { key: 'app', label: 'Application', type: 'choice', options: ['ERP', 'CRM', 'HR portal', 'Other'], required: true },
      { key: 'role', label: 'Role or access needed', type: 'text', required: true },
    ],
    tasks: [{ title: 'Create the account / role', team: 'Application Support' }],
  },
  {
    name: 'Shared mailbox', category: 'email', creates: 'request', approval: 'none',
    description: 'A new shared mailbox, or access to an existing one.',
    help: 'No approval needed. The Service Desk sets it up.',
    questions: [
      { key: 'address', label: 'Mailbox address', type: 'text', required: true },
      { key: 'members', label: 'Who needs access?', type: 'textarea', required: true },
    ],
    tasks: [{ title: 'Create mailbox and add members', team: 'Service Desk' }],
  },
  {
    name: 'Install software', category: 'software', creates: 'request', approval: 'none',
    description: 'Install licensed software on your computer.',
    help: 'Standard software is installed without approval.',
    questions: [
      { key: 'software', label: 'Software', type: 'text', required: true },
      { key: 'device', label: 'Computer name', type: 'text', required: false, help: 'Shown in Settings > About. Leave blank if unsure.' },
    ],
    tasks: [{ title: 'Install the software', team: 'Service Desk' }],
  },
  {
    name: 'VPN access', category: 'network', creates: 'request', approval: 'manager',
    description: 'Remote access to the company network.',
    help: 'Manager approval, then Network Operations enables your account.',
    questions: [{ key: 'reason', label: 'Why do you need remote access?', type: 'textarea', required: true }],
    tasks: [{ title: 'Enable VPN for the user', team: 'Network Operations' }],
  },
  {
    name: 'Report an issue', category: 'other', creates: 'incident', approval: 'none',
    description: 'Something that used to work is broken or slow.',
    help: 'This opens an incident for the Service Desk. For something new, pick a request item instead.',
    questions: [
      { key: 'summary', label: 'What is wrong?', type: 'text', required: true },
      { key: 'details', label: 'Details', type: 'textarea', required: true, help: 'Error messages, when it started, who is affected.' },
      { key: 'impact', label: 'How many people are affected?', type: 'choice', options: ['Just me', 'My team', 'Many teams'], required: true },
    ],
    tasks: [],
  },
];

/** Validate and clean an item definition. */
export function checkItem(v, partial = false) {
  if (!v || typeof v !== 'object') throw bad('item must be an object');
  const out = {};
  const need = (k) => !partial || k in v;
  if (need('name')) { if (!str(v.name, MAX.name)) throw bad(`name is required (max ${MAX.name} chars)`); out.name = v.name.trim(); }
  if (need('category')) { if (!CATEGORIES.includes(v.category)) throw bad(`category must be one of: ${CATEGORIES.join(', ')}`); out.category = v.category; }
  if (need('description')) { if (!str(v.description, MAX.text)) throw bad('description is required'); out.description = v.description.trim(); }
  if ('help' in v) { if (v.help !== '' && !str(v.help, MAX.text)) throw bad('help is too long'); out.help = (v.help || '').trim(); }
  if (need('creates')) { if (!['request', 'incident'].includes(v.creates)) throw bad('creates must be request or incident'); out.creates = v.creates; }
  if (need('approval')) { if (!['none', 'manager'].includes(v.approval)) throw bad('approval must be none or manager'); out.approval = v.approval; }
  if ('visibility' in v || !partial) {
    const vis = v.visibility ?? 'everyone';
    if (!['everyone', 'agents'].includes(vis)) throw bad('visibility must be everyone or agents');
    out.visibility = vis;
  }
  if ('active' in v) out.active = !!v.active;
  if (need('questions')) {
    if (!Array.isArray(v.questions) || !v.questions.length || v.questions.length > MAX.questions) throw bad(`questions: 1 to ${MAX.questions}`);
    const keys = new Set();
    out.questions = v.questions.map((q, i) => {
      const where = `questions[${i}]`;
      if (!q || !/^[a-z][a-z0-9_]{0,39}$/.test(q.key ?? '') || keys.has(q.key)) throw bad(`${where}.key must be unique, lower_snake_case`);
      keys.add(q.key);
      if (!str(q.label, MAX.name)) throw bad(`${where}.label is required`);
      if (!Q_TYPES.includes(q.type)) throw bad(`${where}.type must be one of: ${Q_TYPES.join(', ')}`);
      const c = { key: q.key, label: q.label.trim(), type: q.type, required: !!q.required };
      if (q.help) { if (!str(q.help, MAX.text)) throw bad(`${where}.help is too long`); c.help = q.help.trim(); }
      if (q.type === 'choice') {
        if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > MAX.options || !q.options.every((o) => str(o, MAX.name))) {
          throw bad(`${where}.options: 2 to ${MAX.options} short strings`);
        }
        c.options = q.options.map((o) => o.trim());
      }
      return c;
    });
  }
  if (need('tasks')) {
    if (!Array.isArray(v.tasks) || v.tasks.length > MAX.tasks) throw bad(`tasks: 0 to ${MAX.tasks}`);
    out.tasks = v.tasks.map((t, i) => {
      if (!t || !str(t.title, MAX.name) || !str(t.team, MAX.name)) throw bad(`tasks[${i}] needs a title and a team`);
      return { title: t.title.trim(), team: t.team.trim() };
    });
  }
  const creates = out.creates ?? v.creates;
  if (creates === 'request' && out.tasks && !out.tasks.length && !partial) throw bad('a request item needs at least one fulfillment task');
  return out;
}

export class CatalogStore {
  constructor(dir) {
    this.file = join(dir, 'catalog.json');
    this.state = { items: [], orders: [], tasks: [], seq: { order: 0, task: 0 } };
    let loaded = false;
    try {
      mkdirSync(dir, { recursive: true });
      const saved = JSON.parse(readFileSync(this.file, 'utf8'));
      this.state = { ...this.state, ...saved, seq: { ...this.state.seq, ...saved.seq } };
      loaded = true;
    } catch { /* first run */ }
    if (!loaded) {
      for (const it of DEFAULT_ITEMS) this.addItem({ login: 'system', name: 'System' }, it, 'seed');
    }
  }

  save() {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(`catalog write failed: ${e.message}`);
    }
  }

  addItem(user, def, source = 'admin') {
    const clean = checkItem(def);
    if (this.state.items.some((x) => x.active && x.name.toLowerCase() === clean.name.toLowerCase())) {
      throw new HttpError(409, 'duplicate', `An active catalog item called "${clean.name}" already exists.`);
    }
    const it = { id: randomUUID(), ...clean, help: clean.help ?? '', active: true, version: 1, source, createdBy: user.login, createdAt: now(), updatedAt: now() };
    this.state.items.push(it);
    this.save();
    return it;
  }

  item(id) {
    const it = this.state.items.find((x) => x.id === id);
    if (!it) throw new HttpError(404, 'not_found', 'Not found');
    return it;
  }

  order(id) {
    const o = this.state.orders.find((x) => x.id === id);
    if (!o) throw new HttpError(404, 'not_found', 'Not found');
    return o;
  }

  task(id) {
    const t = this.state.tasks.find((x) => x.id === id);
    if (!t) throw new HttpError(404, 'not_found', 'Not found');
    return t;
  }

  next(kind) {
    this.state.seq[kind] += 1;
    return `${kind === 'order' ? 'ORD' : 'TSK'}-${String(this.state.seq[kind]).padStart(6, '0')}`;
  }
}

/**
 * Register catalog routes on the app's router.
 * @param {{route:Function, reply:Function, backend:object, store:CatalogStore, audit:object, isAdmin:Function, isAgent:Function, clientIp:Function}} d
 */
export function registerCatalog({ route, reply, backend, store, audit, isAdmin, isAgent, clientIp }) {
  const who = (u) => ({ login: u.login, name: u.name ?? u.login });
  const log = (ctx, event, extra) => audit.write(event, { login: ctx.session.user.login, ip: clientIp(ctx.req), ...extra });
  const canSee = (u, it) => it.active && (it.visibility === 'everyone' || isAgent(u));
  const mayView = (u, o) => o.requestedBy.login === u.login || isAgent(u);
  const needAgent = (u) => { if (!isAgent(u)) throw new HttpError(403, 'forbidden', 'Fulfillment is for agents.'); };
  const needAdmin = (u, what) => { if (!isAdmin(u)) throw new HttpError(403, 'forbidden', `Only administrators can ${what}.`); };
  const history = (o, u, what) => { o.history.push({ at: now(), who: u.login, what }); o.updatedAt = now(); };
  const ent = (o) => ENTITIES[o.ticketType];

  /** Write to the ticket's public log; never throws, records the outcome on the order. */
  async function ticketNote(o, msg, u) {
    try {
      await backend.addComment(ent(o), o.ticketId, msg, u);
    } catch (e) {
      o.ticketSync = { ok: false, at: now(), error: `Couldn't add a note to ${o.ticketRef}: ${e.message}` };
    }
  }

  /** Move the ticket to resolved. If the back end wants it assigned first, assign it to the task's team and the closer. */
  async function resolveTicket(o, solution, u, teamName) {
    const e = ent(o);
    try {
      await backend.update(e, o.ticketId, { status: 'resolved', solution }, u);
      o.ticketSync = { ok: true, at: now(), status: 'resolved' };
      return;
    } catch (first) {
      if (first.status !== 409) { o.ticketSync = { ok: false, at: now(), error: first.message }; return; }
    }
    try {
      const teams = await backend.list(ENTITIES.teams, { filters: {}, q: teamName, limit: 50, offset: 0 });
      const team = teams.items.find((t) => t.name.toLowerCase() === String(teamName).toLowerCase());
      const values = { status: 'assigned', ...(team ? { team: team.id } : {}), ...(u.contactId ? { agent: u.contactId } : {}) };
      await backend.update(e, o.ticketId, values, u);
      await backend.update(e, o.ticketId, { status: 'resolved', solution }, u);
      o.ticketSync = { ok: true, at: now(), status: 'resolved' };
    } catch (second) {
      o.ticketSync = { ok: false, at: now(), error: `Order fulfilled, but ${o.ticketRef} could not be resolved automatically: ${second.message}. Resolve it on the ticket.` };
    }
  }

  function createTasks(o, it) {
    for (const t of it.tasks) {
      const task = {
        id: randomUUID(), number: store.next('task'), orderId: o.id, orderNumber: o.number, ticketRef: o.ticketRef,
        itemName: o.itemName, title: t.title, team: t.team, state: 'open', assignee: null, notes: [], createdAt: now(), updatedAt: now(), closedAt: null,
      };
      store.state.tasks.push(task);
      o.taskIds.push(task.id);
    }
  }

  const tasksOf = (o) => o.taskIds.map((id) => store.state.tasks.find((t) => t.id === id)).filter(Boolean);
  const publicOrder = (o) => ({ ...o, tasks: tasksOf(o) });

  // ---- catalog
  route('GET', '/api/catalog', true, (ctx) => {
    const u = ctx.session.user;
    const all = ctx.query.all === '1' && isAdmin(u);
    return { items: store.state.items.filter((it) => (all ? true : canSee(u, it))).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)) };
  });
  route('GET', '/api/catalog/:id', true, (ctx) => {
    const it = store.item(ctx.params.id);
    if (!canSee(ctx.session.user, it) && !isAdmin(ctx.session.user)) throw new HttpError(404, 'not_found', 'Not found');
    return it;
  });
  route('POST', '/api/catalog', true, (ctx) => {
    const u = ctx.session.user;
    needAdmin(u, 'add catalog items');
    const it = store.addItem(u, ctx.body ?? {}, ctx.body?.source === 'builder' ? 'builder' : 'admin');
    log(ctx, 'catalog_item_created', { item: it.id, name: it.name, source: it.source });
    return reply(201, it);
  });
  route('PATCH', '/api/catalog/:id', true, (ctx) => {
    const u = ctx.session.user;
    needAdmin(u, 'change catalog items');
    const it = store.item(ctx.params.id);
    const changes = checkItem(ctx.body ?? {}, true);
    Object.assign(it, changes, { version: it.version + 1, updatedAt: now() });
    store.save();
    log(ctx, 'catalog_item_changed', { item: it.id, name: it.name, version: it.version, active: it.active });
    return it;
  });

  // ---- order an item
  route('POST', '/api/catalog/:id/order', true, async (ctx) => {
    const u = ctx.session.user;
    const it = store.item(ctx.params.id);
    if (!canSee(u, it)) throw new HttpError(404, 'not_found', 'Not found');
    const given = ctx.body?.answers ?? {};
    if (typeof given !== 'object' || Array.isArray(given)) throw bad('answers must be an object of question key -> answer');
    const errors = [];
    const answers = [];
    for (const q of it.questions) {
      const raw = given[q.key];
      const val = typeof raw === 'string' ? raw.trim() : '';
      if (raw !== undefined && typeof raw !== 'string') errors.push({ field: q.key, message: 'must be text' });
      else if (val.length > MAX.answer) errors.push({ field: q.key, message: 'too long' });
      else if (q.required && !val) errors.push({ field: q.key, message: `${q.label} is required` });
      else if (val && q.type === 'choice' && !q.options.includes(val)) errors.push({ field: q.key, message: `pick one of: ${q.options.join(', ')}` });
      if (val) answers.push({ key: q.key, label: q.label, value: val });
    }
    if (errors.length) throw bad('Please check the form', errors);

    const ticketType = it.creates === 'incident' ? 'incidents' : 'requests';
    const summary = it.creates === 'incident' ? (answers.find((a) => a.key === 'summary')?.value ?? it.name) : it.name;
    const description = [`Ordered from the Service Catalog: ${it.name}`, '', ...answers.map((a) => `${a.label}: ${a.value}`),
      '', it.approval === 'manager' ? 'Needs approval before work starts.' : 'No approval needed.'].join('\n');
    const values = { title: summary.slice(0, 250), description };
    if (ticketType === 'requests') values.requestType = 'service_request';
    if (it.creates === 'incident') {
      const imp = answers.find((a) => a.key === 'impact')?.value;
      if (imp) values.impact = { 'Just me': 3, 'My team': 2, 'Many teams': 1 }[imp] ?? 3;
    }
    const ticket = await backend.create(ENTITIES[ticketType], values, u);

    const o = {
      id: randomUUID(), number: store.next('order'), itemId: it.id, itemName: it.name, itemVersion: it.version,
      ticketType, ticketId: ticket.id, ticketRef: ticket.ref, requestedBy: who(u), answers,
      approval: { required: it.approval === 'manager', state: it.approval === 'manager' ? 'pending' : 'not_needed', by: null, at: null, note: null },
      state: it.creates === 'incident' ? 'logged' : (it.approval === 'manager' ? 'awaiting_approval' : 'in_fulfillment'),
      taskIds: [], history: [], ticketSync: { ok: true, at: now(), status: ticket.status }, createdAt: now(), updatedAt: now(),
    };
    history(o, u, `Ordered ${it.name}; ${ticket.ref} created`);
    if (o.state === 'in_fulfillment') { createTasks(o, it); history(o, u, `${it.tasks.length} fulfillment task(s) created`); }
    store.state.orders.push(o);
    store.save();
    log(ctx, 'catalog_order', { order: o.number, item: it.name, ticket: ticket.ref });
    if (o.state === 'awaiting_approval') await ticketNote(o, `Order ${o.number} is waiting for approval.`, u);
    else if (o.state === 'in_fulfillment') await ticketNote(o, `Order ${o.number}: work started. Tasks: ${tasksOf(o).map((t) => `${t.number} ${t.title} (${t.team})`).join('; ')}.`, u);
    store.save();
    return reply(201, { order: publicOrder(o), ticket });
  });

  // ---- orders
  route('GET', '/api/orders', true, (ctx) => {
    const u = ctx.session.user;
    const scope = ctx.query.scope === 'all' && isAgent(u) ? 'all' : 'mine';
    const items = store.state.orders.filter((o) => scope === 'all' || o.requestedBy.login === u.login)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200).map(publicOrder);
    return { items, scope };
  });
  route('GET', '/api/orders/:id', true, (ctx) => {
    const o = store.order(ctx.params.id);
    if (!mayView(ctx.session.user, o)) throw new HttpError(404, 'not_found', 'Not found');
    return publicOrder(o);
  });
  route('GET', '/api/orders/by-ticket/:type/:tid', true, (ctx) => {
    const o = store.state.orders.find((x) => x.ticketType === ctx.params.type && String(x.ticketId) === ctx.params.tid);
    if (!o || !mayView(ctx.session.user, o)) throw new HttpError(404, 'not_found', 'No catalog order for this ticket');
    return publicOrder(o);
  });

  // ---- approvals
  route('GET', '/api/approvals', true, (ctx) => {
    const u = ctx.session.user;
    if (!isAdmin(u)) return { items: [] };
    return { items: store.state.orders.filter((o) => o.state === 'awaiting_approval').map(publicOrder) };
  });
  route('POST', '/api/orders/:id/approval', true, async (ctx) => {
    const u = ctx.session.user;
    needAdmin(u, 'approve orders');
    const o = store.order(ctx.params.id);
    if (o.state !== 'awaiting_approval') throw new HttpError(409, 'not_pending', 'This order is not waiting for approval.');
    const decision = ctx.body?.decision;
    if (!['approve', 'reject'].includes(decision)) throw bad('decision must be approve or reject');
    const note = typeof ctx.body?.note === 'string' ? ctx.body.note.trim().slice(0, 1000) : '';
    if (decision === 'reject' && !note) throw bad('Say why it is rejected (note).');
    const self = o.requestedBy.login === u.login;
    o.approval = { required: true, state: decision === 'approve' ? 'approved' : 'rejected', by: who(u), at: now(), note: note || null, self };
    if (decision === 'approve') {
      const it = store.item(o.itemId);
      o.state = 'in_fulfillment';
      createTasks(o, it);
      history(o, u, `Approved${self ? ' (own order)' : ''}${note ? `: ${note}` : ''}; ${o.taskIds.length} task(s) created`);
      await ticketNote(o, `Order ${o.number} approved by ${u.name ?? u.login}${note ? `: ${note}` : ''}. Tasks: ${tasksOf(o).map((t) => `${t.number} ${t.title} (${t.team})`).join('; ')}.`, u);
    } else {
      o.state = 'rejected';
      history(o, u, `Rejected: ${note}`);
      await ticketNote(o, `Order ${o.number} rejected by ${u.name ?? u.login}: ${note}`, u);
      await resolveTicket(o, `Rejected: ${note}`, u, 'Service Desk');
    }
    store.save();
    log(ctx, decision === 'approve' ? 'catalog_approved' : 'catalog_rejected', { order: o.number, ticket: o.ticketRef, self });
    return publicOrder(o);
  });

  // ---- fulfillment tasks
  route('GET', '/api/fulfillment-tasks', true, (ctx) => {
    needAgent(ctx.session.user);
    const state = ctx.query.state ?? 'open';
    const items = store.state.tasks
      .filter((t) => (state === 'all' ? true : state === 'open' ? ['open', 'in_progress'].includes(t.state) : t.state === state))
      .filter((t) => !ctx.query.team || t.team === ctx.query.team)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return { items };
  });
  route('POST', '/api/fulfillment-tasks/:id', true, async (ctx) => {
    const u = ctx.session.user;
    needAgent(u);
    const t = store.task(ctx.params.id);
    const o = store.order(t.orderId);
    const action = ctx.body?.action;
    const note = typeof ctx.body?.note === 'string' ? ctx.body.note.trim().slice(0, 2000) : '';
    if (!['start', 'close', 'cancel'].includes(action)) throw bad('action must be start, close or cancel');
    if (['closed', 'cancelled'].includes(t.state)) throw new HttpError(409, 'task_done', 'This task is already finished.');
    if (action === 'close' && !note) throw bad('Add a note saying what was done.');
    if (action === 'cancel' && !note) throw bad('Say why it is cancelled.');
    if (action === 'start') { t.state = 'in_progress'; t.assignee = who(u); }
    if (action === 'close') { t.state = 'closed'; t.assignee ??= who(u); t.closedAt = now(); }
    if (action === 'cancel') { t.state = 'cancelled'; t.closedAt = now(); }
    if (note) t.notes.push({ at: now(), who: u.login, text: note });
    t.updatedAt = now();
    history(o, u, `${t.number} ${action === 'start' ? 'started' : action === 'close' ? 'closed' : 'cancelled'}${note ? `: ${note}` : ''}`);
    await ticketNote(o, `${t.number} ${t.title}: ${action === 'start' ? 'work started' : action === 'close' ? `done. ${note}` : `cancelled. ${note}`}`, u);

    const tasks = tasksOf(o);
    if (tasks.every((x) => ['closed', 'cancelled'].includes(x.state))) {
      const done = tasks.filter((x) => x.state === 'closed');
      o.state = done.length ? 'fulfilled' : 'cancelled';
      history(o, u, o.state === 'fulfilled' ? 'All tasks done: order fulfilled' : 'All tasks cancelled');
      const solution = `${o.itemName} ${o.state === 'fulfilled' ? 'delivered' : 'cancelled'}. ${tasks.map((x) => `${x.number} ${x.title}: ${x.state}${x.notes.at(-1) ? ` (${x.notes.at(-1).text})` : ''}`).join('; ')}`;
      await resolveTicket(o, solution.slice(0, 4000), u, t.team);
    }
    store.save();
    log(ctx, 'catalog_task', { task: t.number, action, order: o.number });
    return { task: t, order: publicOrder(o) };
  });
}

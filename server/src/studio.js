import { randomBytes } from 'node:crypto';
import { HttpError } from './errors.js';

/**
 * Studio: a thin, server-side proxy to the AI builder, plus a built-in demo builder for mock mode.
 *
 * The browser only ever talks to itsm-api with its session cookie. This module adds the shared service
 * token (ITSM_BUILDER_TOKEN, never sent to the browser) and tells the builder who is asking.
 *
 * Builder contract (relative to ITSM_BUILDER_URL), same paths and shapes as the itsm-api routes:
 *   POST   /sessions                                  {mode:'build'|'ask', prompt}  -> session
 *   GET    /sessions/:id                              -> session   (polled every 1-2 s by the UI)
 *   POST   /sessions/:id/answers                      {answers:{[questionId]:string}} -> session
 *   POST   /sessions/:id/plan                         {decision:'approve'|'adjust', note?} -> session
 *   POST   /sessions/:id/gates/:gateId                {decision:'approve'|'reject'} -> session
 *   GET    /sessions/:id/checkpoints/:cpId            -> {checkpoint, description, groups}
 *   POST   /sessions/:id/checkpoints/:cpId/restore    -> session
 * Request headers added: Authorization: Bearer <token>, X-ITSM-User, X-ITSM-User-Name, X-ITSM-Roles.
 */

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_PROMPT = 4000;
const MAX_OWNED = 5000;

export const canAsk = (user) => (user.roles ?? []).some((r) => !/^portal user$/i.test(r) && !/^rest services user$/i.test(r));
export const canBuild = (user) => (user.roles ?? []).some((r) => /^administrator$/i.test(r));

function checkId(v) {
  if (!ID_RE.test(v)) throw new HttpError(404, 'not_found', 'Not found');
  return v;
}

function str(v, name, max = MAX_PROMPT) {
  if (typeof v !== 'string' || !v.trim() || v.length > max) {
    throw new HttpError(400, 'validation_failed', `${name} must be a non-empty string (max ${max} chars)`);
  }
  return v.trim();
}

const oneOf = (v, list, name) => {
  if (!list.includes(v)) throw new HttpError(400, 'validation_failed', `${name} must be one of: ${list.join(', ')}`);
  return v;
};

/** Talks to the real builder over HTTP. */
function remoteBuilder(config) {
  const base = config.builderUrl.replace(/\/+$/, '');
  return async (method, path, body, user) => {
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          Authorization: `Bearer ${config.builderToken}`,
          'X-ITSM-User': user.login,
          'X-ITSM-User-Name': encodeURIComponent(user.name ?? user.login),
          'X-ITSM-Roles': encodeURIComponent((user.roles ?? []).join(',')),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(config.builderTimeoutMs),
      });
    } catch {
      throw new HttpError(502, 'builder_unavailable', 'The builder is not reachable right now. Try again in a moment.');
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON upstream body */ }
    if (res.ok) {
      if (data === null || typeof data !== 'object') throw new HttpError(502, 'builder_bad_response', 'The builder sent an unexpected reply.');
      return data;
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 403) {
      const m = data?.error?.message ?? data?.message;
      throw new HttpError(res.status === 404 ? 404 : 400, res.status === 404 ? 'not_found' : 'builder_rejected',
        typeof m === 'string' ? m.slice(0, 300) : 'The builder could not accept that request.');
    }
    // 401/403 from upstream means our service token is wrong: that is a server problem, not the user's.
    console.error(`builder returned ${res.status} for ${method} ${path}`);
    throw new HttpError(502, 'builder_unavailable', 'The builder is not available right now. Contact support if this continues.');
  };
}

/* ---------------------------------------------------------------- demo builder (mock mode only) */

const BUILD_SCRIPT = [
  { title: 'Create the table and fields', say: 'Connecting the dots…' },
  { title: 'Add the detection rule', say: 'Teaching the rule what to look for…', gate: { kind: 'script', title: 'Run setup script', purpose: 'Creates the rule record and its default settings.', scope: 'New table only; no existing records are touched.', code: "create_table('x_detection_rule', ['name','window_hours','threshold']);\ninsert('x_detection_rule', {name:'Default', window_hours:24, threshold:60});" }, worker: true },
  { title: 'Add the owner notification', say: 'Wiring up who gets told…', gate: { kind: 'code', title: 'Edit notification handler', purpose: 'Sends a message to the owner when the rule fires.', scope: 'One new handler; existing notifications are unchanged.', code: "on('x_detection_rule.fired', (r) => notify(r.owner, 'Check ' + r.number));" } },
  { title: 'Publish to the workspace', say: 'Putting it on your menu…' },
  { title: 'Self-check against real data', say: 'Reading a few real records to check my assumptions…' },
];
const TEST_PLAN = ['Create dedicated test records', 'Run the rule against them (recent, older, outside the window)', 'Clean up the test records'];

function demoBuilder() {
  const store = new Map();
  const view = (s) => JSON.parse(JSON.stringify(s));
  const get = (id) => {
    const s = store.get(id);
    if (!s) throw new HttpError(404, 'not_found', 'Not found');
    return s;
  };

  function tick(s) {
    if (s.status === 'building') {
      const cur = s.plan.steps.find((x) => x.state === 'running' || x.state === 'todo');
      if (!cur) {
        s.selfCheck = [
          { text: 'Built the rule: 1 error (field name clash)', result: 'error' },
          { text: 'Fixed the field name and rebuilt: 0 errors', result: 'fixed' },
          { text: 'Read-only query: stored codes match the labels shown', result: 'ok' },
        ];
        s.checkpoints.push({
          id: `cp${s.checkpoints.length + 1}`, name: `v${s.checkpoints.length + 1} — ${s.title}`, createdAt: new Date().toISOString(),
          items: [
            { type: 'Table', name: 'x_detection_rule', change: 'New', category: 'Data' },
            { type: 'Rule', name: 'Default detection rule', change: 'New', category: 'Logic' },
            { type: 'Notification', name: 'Owner alert', change: 'New', category: 'Notifications' },
            { type: 'Menu item', name: s.title, change: 'Changed', category: 'Workspace' },
          ],
        });
        s.test = { plan: TEST_PLAN.map((t) => ({ title: t, state: 'todo' })), cleanedUp: false };
        s.status = 'testing';
        s.statusLine = 'Testing with dedicated test records…';
        return;
      }
      if (cur.state === 'todo') { cur.state = 'running'; s.statusLine = BUILD_SCRIPT[s.plan.steps.indexOf(cur)].say; return; }
      const spec = BUILD_SCRIPT[s.plan.steps.indexOf(cur)];
      if (spec.gate && !s.gates.some((g) => g.stepId === cur.id)) {
        s.gates.push({ id: `g${s.gates.length + 1}`, stepId: cur.id, state: 'pending', ...spec.gate });
        s.status = 'awaiting_gate';
        s.statusLine = 'Waiting for your approval…';
        return;
      }
      if (spec.worker && cur.worker && cur.worker.tools < 17) { cur.worker.tools = Math.min(17, cur.worker.tools + 6); return; }
      if (cur.worker) cur.worker.running = false;
      cur.state = 'done';
      s.plan.done += 1;
    } else if (s.status === 'testing') {
      const t = s.test.plan.find((x) => x.state !== 'done');
      if (t) { t.state = 'done'; if (t === s.test.plan.at(-1)) s.test.cleanedUp = true; return; }
      s.report = {
        architecture: ['Request', 'Rule', 'Notification', 'Workspace'],
        installed: s.checkpoints.at(-1).items.map((i) => ({ name: i.name, type: i.type, purpose: `${i.change} ${i.type.toLowerCase()}` })),
        how: ['A record is created or changed.', 'The rule scores it against your settings.', 'If it is over the threshold, the owner is told.'],
        validated: ['0 build errors', 'Tested on dedicated test records only', 'Test records cleaned up', 'Record numbers unique'],
        followups: ['Change the window or threshold', 'Add a dashboard for this', 'Send alerts to chat as well'],
      };
      s.status = 'done';
      s.statusLine = 'All done.';
    }
  }

  return async (method, path, body, user) => {
    const parts = path.split('/').filter(Boolean); // sessions, id, ...
    if (method === 'POST' && parts.length === 1) {
      const id = randomBytes(9).toString('base64url');
      const prompt = body.prompt;
      const s = {
        id, mode: body.mode, prompt, title: prompt.length > 48 ? `${prompt.slice(0, 46)}…` : prompt, owner: user.login,
        status: 'clarifying', statusLine: 'Thinking about what you need…', cost: 0.02,
        clarify: null, plan: null, gates: [], selfCheck: [], checkpoints: [], test: null, report: null, answer: null, demo: true,
      };
      if (body.mode === 'ask') {
        s.status = 'answered';
        s.statusLine = 'Here is what I found.';
        s.answer = { text: 'Demo answer: this is sample data because the builder is running in demo mode.', columns: ['Priority', 'Open'], rows: [['P1', 2], ['P2', 5], ['P3', 9], ['P4', 4]] };
      } else {
        s.clarify = { questions: [
          { id: 'scope', text: 'Where should this live?', hint: 'For example: a new app, or inside Incidents.' },
          { id: 'meaning', text: 'Should it follow fixed rules, or use AI judgement?', hint: 'Loose answers are fine.' },
          { id: 'signals', text: 'Which data should it look at?', hint: 'For example: recent changes on the same item.' },
          { id: 'action', text: 'What should happen when it detects something?', hint: 'For example: notify the owner.' },
        ] };
      }
      store.set(id, s);
      return view(s);
    }
    const s = get(checkId(parts[1] ?? ''));
    if (s.owner !== user.login) throw new HttpError(404, 'not_found', 'Not found');
    if (method === 'GET' && parts.length === 2) { tick(s); return view(s); }
    if (method === 'POST' && parts[2] === 'answers' && s.status === 'clarifying') {
      s.answers = body.answers;
      s.clarify = null;
      s.plan = {
        summary: `Build: ${s.title}`, revision: 1, approved: false, done: 0, total: BUILD_SCRIPT.length,
        flow: ['Trigger', 'Check', 'Decide', 'Act'],
        deviations: [{ what: 'Starts with a safe default threshold of 60', why: 'You did not give a number; it is easy to change later.' }],
        steps: BUILD_SCRIPT.map((b, i) => ({ id: `s${i + 1}`, title: b.title, state: 'todo', ...(b.worker ? { worker: { label: 'Building the rule', tools: 0, running: true } } : {}) })),
      };
      s.status = 'awaiting_approval';
      s.statusLine = 'Waiting for approval';
      s.cost += 0.04;
      return view(s);
    }
    if (method === 'POST' && parts[2] === 'plan' && s.status === 'awaiting_approval') {
      if (body.decision === 'approve') { s.plan.approved = true; s.status = 'building'; s.statusLine = 'Starting the build…'; }
      else { s.plan.revision += 1; s.plan.deviations.push({ what: `Adjusted: ${body.note ?? ''}`.slice(0, 300), why: 'You asked for this change.' }); }
      return view(s);
    }
    if (method === 'POST' && parts[2] === 'gates' && parts.length === 4) {
      const g = s.gates.find((x) => x.id === parts[3] && x.state === 'pending');
      if (!g) throw new HttpError(404, 'not_found', 'Not found');
      g.state = body.decision === 'approve' ? 'approved' : 'rejected';
      if (g.state === 'rejected') { s.status = 'failed'; s.statusLine = `Stopped: you rejected "${g.title}". Nothing else was changed.`; return view(s); }
      s.status = 'building';
      return view(s);
    }
    if (parts[2] === 'checkpoints' && parts.length >= 4) {
      const cp = s.checkpoints.find((x) => x.id === parts[3]);
      if (!cp) throw new HttpError(404, 'not_found', 'Not found');
      if (method === 'GET') {
        const groups = {};
        for (const i of cp.items) (groups[i.category] ??= []).push(i);
        return { checkpoint: cp, description: `This version adds ${cp.items.filter((i) => i.change === 'New').length} new items and changes ${cp.items.filter((i) => i.change === 'Changed').length}.`, groups: Object.entries(groups).map(([category, items]) => ({ category, count: items.length, items })) };
      }
      if (method === 'POST' && parts[4] === 'restore') { cp.restoredAt = new Date().toISOString(); s.statusLine = `Restored ${cp.name}`; return view(s); }
    }
    throw new HttpError(409, 'wrong_state', 'That action is not available right now.');
  };
}

/* ---------------------------------------------------------------- public API */

/**
 * @param {{builderUrl:string, builderToken:string, builderTimeoutMs:number, mock:boolean}} config
 */
export function createStudio(config) {
  const upstream = config.mock ? demoBuilder() : (config.builderToken ? remoteBuilder(config) : null);
  /** builder session id -> login of the user who started it (we never let user B read user A's session). */
  const owners = new Map();

  const need = (user, build) => {
    if (!canAsk(user)) throw new HttpError(403, 'forbidden', 'Studio is for service desk staff.');
    if (build && !canBuild(user)) throw new HttpError(403, 'forbidden', 'Only administrators can build. You can still ask about your data.');
    if (!upstream) throw new HttpError(503, 'studio_unavailable', 'Studio is not switched on yet. Contact support.');
  };
  const own = (id, user) => {
    checkId(id);
    if (owners.get(id) !== user.login) throw new HttpError(404, 'not_found', 'Not found');
    return id;
  };
  const clean = (s) => { const { owner, ...rest } = s; return rest; };

  return {
    async start(user, body) {
      const mode = oneOf(body?.mode, ['build', 'ask'], 'mode');
      const prompt = str(body?.prompt, 'prompt');
      need(user, mode === 'build');
      const s = await upstream('POST', '/sessions', { mode, prompt }, user);
      checkId(String(s.id));
      if (owners.size >= MAX_OWNED) owners.delete(owners.keys().next().value);
      owners.set(s.id, user.login);
      return clean(s);
    },
    async get(user, id) { need(user, false); return clean(await upstream('GET', `/sessions/${own(id, user)}`, undefined, user)); },
    async answers(user, id, body) {
      need(user, true);
      const a = body?.answers;
      if (!a || typeof a !== 'object' || Array.isArray(a) || Object.keys(a).length > 8) throw new HttpError(400, 'validation_failed', 'answers must be an object');
      const answers = {};
      for (const [k, v] of Object.entries(a)) { checkId(k); answers[k] = typeof v === 'string' ? v.slice(0, 2000) : ''; }
      return clean(await upstream('POST', `/sessions/${own(id, user)}/answers`, { answers }, user));
    },
    async plan(user, id, body) {
      need(user, true);
      const decision = oneOf(body?.decision, ['approve', 'adjust'], 'decision');
      const payload = { decision };
      if (decision === 'adjust') payload.note = str(body?.note, 'note', 2000);
      return clean(await upstream('POST', `/sessions/${own(id, user)}/plan`, payload, user));
    },
    async gate(user, id, gateId, body) {
      need(user, true);
      const decision = oneOf(body?.decision, ['approve', 'reject'], 'decision');
      return clean(await upstream('POST', `/sessions/${own(id, user)}/gates/${checkId(gateId)}`, { decision }, user));
    },
    async checkpoint(user, id, cpId) {
      need(user, false);
      return upstream('GET', `/sessions/${own(id, user)}/checkpoints/${checkId(cpId)}`, undefined, user);
    },
    async restore(user, id, cpId) {
      need(user, true);
      return clean(await upstream('POST', `/sessions/${own(id, user)}/checkpoints/${checkId(cpId)}/restore`, {}, user));
    },
  };
}

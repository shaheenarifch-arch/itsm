// Notification + flow engine for Builder Studio builds.
// Watches tickets by comparing snapshots (works the same whether a change came through this API,
// the back end's own screens, or email): status transitions and new tickets become events,
// and every active notification/flow build that matches an event writes to the in-app feed.
// Email / Slack / SMS delivery is not connected yet: those entries are kept in the feed and say so.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENTITIES } from './mapping.js';
import { all, CLOSED, SLA_TARGET_HOURS } from './dashboards.js';

const MAX_FEED = 500;
const SWEEP_MS = 60_000;
const WHO = { caller: 'the caller', team: 'the assignment team', oncall: 'on-call', manager: 'a manager' };
const CHANNEL = { email: 'Email', slack: 'Slack', sms: 'SMS', inapp: 'In-app' };
const ACTION = {
  notify_oncall: 'On-call notified',
  open_bridge: 'Bridge requested',
  create_task: 'Follow-up task logged',
  assign_team: 'Team assignment requested',
};
const THEN = { wait_ack: 'Waiting for acknowledgement', escalate_15m: 'Escalates in 15 minutes if not acknowledged', post_update: 'Update posted on the ticket' };
const EVENT = {
  p1_created: 'P1 created', incident_resolved: 'Incident resolved', sla_breach: 'SLA breached',
  change_approved: 'Change approved', request_approved: 'Request approved', ci_down: 'CI down',
};

const nameOf = (v) => (v && typeof v === 'object' ? v.name : v) || '';
const breached = (r, now) => !CLOSED.has(r.status) && SLA_TARGET_HOURS[r.priority] && r.createdAt
  && now - Date.parse(r.createdAt) >= SLA_TARGET_HOURS[r.priority] * 3_600_000;

export class Engine {
  constructor({ dataDir, backend, builds }) {
    this.file = join(dataDir, 'engine.json');
    this.backend = backend;
    this.builds = builds;
    this.state = { feed: [], seen: null, breached: [], read: {} };
    try {
      mkdirSync(dataDir, { recursive: true });
      const s = JSON.parse(readFileSync(this.file, 'utf8'));
      if (Array.isArray(s.feed)) this.state = { ...this.state, ...s };
    } catch { /* first run */ }
    this.running = null;
    this.timer = null;
  }

  start() {
    this.timer = setInterval(() => this.sweep().catch((e) => console.error(`engine sweep: ${e.message}`)), SWEEP_MS);
    this.timer.unref?.();
  }

  stop() { if (this.timer) clearInterval(this.timer); }

  save() {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(`engine write failed: ${e.message}`);
    }
  }

  /** One sweep at a time; callers share the running one. */
  sweep() {
    if (!this.running) this.running = this.doSweep().finally(() => { this.running = null; });
    return this.running;
  }

  async doSweep(now = Date.now()) {
    const rules = [...this.builds.active('notification'), ...this.builds.active('flow')];
    const [inc, req, chg] = await Promise.all([
      all(this.backend, ENTITIES.incidents), all(this.backend, ENTITIES.requests), all(this.backend, ENTITIES.changes),
    ]);
    const snap = {};
    for (const [k, list] of [['I', inc], ['R', req], ['C', chg]]) for (const r of list) snap[`${k}${r.id}`] = r.status;
    const first = this.state.seen === null;
    const events = [];
    if (!first) {
      const prev = this.state.seen;
      for (const r of inc) {
        const was = prev[`I${r.id}`];
        if (was === undefined && r.priority === 1) events.push({ type: 'p1_created', ticket: r, kind: 'incidents' });
        if (was !== undefined && was !== 'resolved' && r.status === 'resolved') events.push({ type: 'incident_resolved', ticket: r, kind: 'incidents' });
      }
      for (const r of req) {
        const was = prev[`R${r.id}`];
        if (was === undefined && r.priority === 1) events.push({ type: 'p1_created', ticket: r, kind: 'requests' });
        if (was === 'waiting_for_approval' && r.status !== 'waiting_for_approval' && r.status !== 'rejected') events.push({ type: 'request_approved', ticket: r, kind: 'requests' });
      }
      for (const r of chg) {
        const was = prev[`C${r.id}`];
        if (was !== undefined && was !== 'approved' && r.status === 'approved') events.push({ type: 'change_approved', ticket: r, kind: 'changes' });
      }
    }
    const breachedNow = new Set(inc.filter((r) => breached(r, now)).map((r) => r.id));
    if (!first) {
      for (const r of inc) if (breachedNow.has(r.id) && !this.state.breached.includes(r.id)) events.push({ type: 'sla_breach', ticket: r, kind: 'incidents' });
    }
    this.state.seen = snap;
    this.state.breached = [...breachedNow];
    for (const ev of events) {
      for (const b of rules) if (b.spec.trigger === ev.type) await this.fire(b, ev, now);
    }
    this.state.feed = this.state.feed.slice(-MAX_FEED);
    this.save();
    return { events: events.length, first };
  }

  async fire(b, ev, now) {
    const t = ev.ticket;
    const ref = t.ref || `#${t.id}`;
    const base = {
      id: randomUUID(), at: new Date(now).toISOString(), build: b.id, buildName: b.name, kind: b.kind,
      event: ev.type, eventLabel: EVENT[ev.type], ticket: { kind: ev.kind, id: t.id, ref, title: t.title || '' },
    };
    if (b.kind === 'notification') {
      const to = b.spec.notify === 'team' && nameOf(t.team) ? `${nameOf(t.team)} (assignment team)`
        : b.spec.notify === 'caller' && nameOf(t.caller) ? `${nameOf(t.caller)} (caller)` : WHO[b.spec.notify];
      const delivered = b.spec.channel === 'inapp';
      this.state.feed.push({
        ...base, to, channel: CHANNEL[b.spec.channel], delivery: delivered ? 'delivered' : 'not_connected',
        text: `${EVENT[ev.type]}: ${ref} ${t.title || ''}`.trim(),
        note: delivered ? '' : `${CHANNEL[b.spec.channel]} sending isn't connected yet, so this was kept here in-app.`,
      });
      return;
    }
    // flow: log each step; post the update as a real comment on incidents and requests.
    const steps = [ACTION[b.spec.action], THEN[b.spec.then]];
    if (b.spec.then === 'post_update' && (ev.kind === 'incidents' || ev.kind === 'requests')) {
      try {
        await this.backend.addComment(ENTITIES[ev.kind], t.id, `Flow "${b.name}": ${EVENT[ev.type]}. ${ACTION[b.spec.action]}.`, { login: 'flow', name: 'ITSM flow' });
      } catch (e) {
        steps[1] = `Couldn't post the update: ${e.message}`;
      }
    }
    this.state.feed.push({ ...base, to: 'on-call', channel: 'Flow', delivery: 'delivered', text: `${EVENT[ev.type]}: ${ref} ${t.title || ''}`.trim(), steps, note: '' });
  }

  /** Feed for one user, newest first, with an unread count. */
  feed(user, limit = 50) {
    const lastRead = this.state.read[user.login] || '';
    const items = this.state.feed.slice().reverse().slice(0, limit);
    return { items, unread: this.state.feed.filter((x) => x.at > lastRead).length };
  }

  markRead(user) {
    this.state.read[user.login] = new Date().toISOString();
    this.save();
    return { unread: 0 };
  }
}


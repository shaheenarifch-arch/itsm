// Builder Studio builds: every approved build is a versioned record, with an audit trail and undo.
// One small JSON file in the data dir, written atomically (same approach as tokens.js).
// Build kinds: dashboard, report, notification, flow, role (catalog items live in catalog.js).
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './errors.js';

export const KINDS = ['dashboard', 'report', 'notification', 'flow', 'role'];
/** Allowed spec values for the non-dashboard kinds. */
export const SPECS = {
  report: {
    on: ['sla_breaches', 'incidents_by_team', 'change_success', 'asset_lifecycle'],
    groupBy: ['team', 'service', 'priority', 'month'],
    period: ['7d', '30d', 'quarter', 'year'],
    deliver: ['screen', 'email_weekly', 'csv'],
  },
  notification: {
    trigger: ['p1_created', 'incident_resolved', 'sla_breach', 'change_approved'],
    notify: ['caller', 'team', 'oncall', 'manager'],
    channel: ['email', 'slack', 'sms', 'inapp'],
  },
  flow: {
    trigger: ['p1_created', 'request_approved', 'ci_down'],
    action: ['notify_oncall', 'open_bridge', 'create_task', 'assign_team'],
    then: ['wait_ack', 'escalate_15m', 'post_update'],
  },
  role: {
    for: ['service_desk', 'fulfiller', 'approver', 'auditor'],
    access: ['incidents', 'changes', 'cmdb', 'everything'],
    approve: ['yes', 'no'],
  },
};
export const DASHBOARD = {
  shows: ['open_incidents_sla', 'team_workload', 'asset_inventory', 'change_calendar'],
  groupBy: ['team', 'priority', 'service', 'status'],
  period: ['today', '7d', '30d', 'quarter'],
  placement: ['home', 'team', 'preview'],
};
const LABELS = {
  open_incidents_sla: 'Open incidents & SLA risk',
  team_workload: 'Team workload',
  asset_inventory: 'Asset inventory',
  change_calendar: 'Change calendar',
  team: 'assignment team', priority: 'priority', service: 'service', status: 'status',
  today: 'today', '7d': 'last 7 days', '30d': 'last 30 days', quarter: 'this quarter', year: 'this year', month: 'month',
  sla_breaches: 'SLA breaches', incidents_by_team: 'Incidents', change_success: 'Change success rate', asset_lifecycle: 'Asset lifecycle',
  p1_created: 'a P1 is created', incident_resolved: 'an incident is resolved', sla_breach: 'an SLA is breached', change_approved: 'a change is approved',
  request_approved: 'a request is approved', ci_down: 'a CI goes down',
  caller: 'the caller', oncall: 'on-call', manager: 'a manager', email: 'email', slack: 'Slack', sms: 'SMS', inapp: 'in-app',
  notify_oncall: 'notify on-call', open_bridge: 'open a bridge', create_task: 'create a task', assign_team: 'assign a team',
  service_desk: 'Service Desk', fulfiller: 'Fulfiller', approver: 'Approver', auditor: 'Read-only auditor',
  incidents: 'incidents', changes: 'changes', cmdb: 'CMDB & assets', everything: 'everything',
};
const MAX_BUILDS = 500;
const MAX_NAME = 120;

const bad = (msg) => new HttpError(400, 'validation_failed', msg);

/** Validate a dashboard spec; returns a clean copy. */
export function checkDashboardSpec(spec) {
  if (!spec || typeof spec !== 'object') throw bad('spec must be an object');
  const out = {};
  for (const k of ['shows', 'groupBy', 'period', 'placement']) {
    if (!DASHBOARD[k].includes(spec[k])) throw bad(`spec.${k} must be one of: ${DASHBOARD[k].join(', ')}`);
    out[k] = spec[k];
  }
  return out;
}

/** Validate a spec for any kind; returns a clean copy. */
export function checkSpec(kind, spec) {
  if (kind === 'dashboard') return checkDashboardSpec(spec);
  if (!spec || typeof spec !== 'object') throw bad('spec must be an object');
  const rules = SPECS[kind];
  const out = {};
  for (const k of Object.keys(rules)) {
    if (!rules[k].includes(spec[k])) throw bad(`spec.${k} must be one of: ${rules[k].join(', ')}`);
    out[k] = spec[k];
  }
  return out;
}

export const defaultName = (s, kind = 'dashboard') => {
  if (kind === 'report') return `${LABELS[s.on]} by ${LABELS[s.groupBy]}, ${LABELS[s.period]}`;
  if (kind === 'notification') return `Tell ${LABELS[s.notify]} by ${LABELS[s.channel]} when ${LABELS[s.trigger]}`;
  if (kind === 'flow') return `When ${LABELS[s.trigger]}: ${LABELS[s.action]}, then ${s.then === 'wait_ack' ? 'wait for ack' : s.then === 'escalate_15m' ? 'escalate in 15m' : 'post an update'}`;
  if (kind === 'role') return `${LABELS[s.for]} — ${LABELS[s.access]}${s.approve === 'yes' ? ', can approve' : ''}`;
  return `${LABELS[s.shows]} by ${LABELS[s.groupBy]}, ${LABELS[s.period]}`;
};

export class BuildStore {
  /** @param {string} dir */
  constructor(dir) {
    this.file = join(dir, 'builds.json');
    this.state = { builds: [] };
    try {
      mkdirSync(dir, { recursive: true });
      const saved = JSON.parse(readFileSync(this.file, 'utf8'));
      if (Array.isArray(saved.builds)) this.state.builds = saved.builds;
    } catch { /* first run */ }
  }

  save() {
    try {
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.state), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(`builds write failed: ${e.message}`);
    }
  }

  find(id) {
    const b = this.state.builds.find((x) => x.id === id);
    if (!b) throw new HttpError(404, 'not_found', 'Not found');
    return b;
  }

  /** Who may see a build: its owner always; team dashboards and every non-dashboard build, every agent. */
  visibleTo(b, user, isAgentUser) {
    return b.owner === user.login || (isAgentUser && (b.kind !== 'dashboard' || b.spec.placement === 'team'));
  }

  /** Active builds of one kind (used by the notification/flow engine). */
  active(kind) {
    return this.state.builds.filter((b) => b.status === 'active' && b.kind === kind);
  }

  list(user, isAgentUser, { placement } = {}) {
    return this.state.builds
      .filter((b) => this.visibleTo(b, user, isAgentUser))
      .filter((b) => !placement || (b.status === 'active' && b.spec.placement === placement))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** Approve a build: creates v1 of a new build. */
  create(user, { kind, spec, name, sessionId, source }) {
    if (!KINDS.includes(kind)) throw bad(`kind must be one of: ${KINDS.join(', ')}`);
    const clean = checkSpec(kind, spec);
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME)) {
      throw bad(`name must be a non-empty string (max ${MAX_NAME} chars)`);
    }
    if (this.state.builds.filter((b) => b.status === 'active').length >= MAX_BUILDS) {
      throw new HttpError(409, 'limit_reached', `At most ${MAX_BUILDS} active builds. Undo some first.`);
    }
    const now = new Date().toISOString();
    const b = {
      id: randomUUID(),
      kind,
      name: (name ?? defaultName(clean, kind)).trim(),
      spec: clean,
      status: 'active',
      version: 1,
      owner: user.login,
      ownerName: user.name ?? user.login,
      sessionId: typeof sessionId === 'string' ? sessionId.slice(0, 64) : null,
      source: source === 'chat' ? 'chat' : 'guided',
      createdAt: now,
      updatedAt: now,
      versions: [{ version: 1, action: 'approved', spec: clean, name: (name ?? defaultName(clean, kind)).trim(), by: user.login, at: now }],
    };
    this.state.builds.push(b);
    this.save();
    return b;
  }

  /** Change a build (new version). */
  update(user, id, { spec, name }) {
    const b = this.find(id);
    if (b.status !== 'active') throw new HttpError(409, 'not_active', 'This build was undone. Build it again instead.');
    const clean = spec === undefined ? b.spec : checkSpec(b.kind, spec);
    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > MAX_NAME)) {
      throw bad(`name must be a non-empty string (max ${MAX_NAME} chars)`);
    }
    const now = new Date().toISOString();
    b.version += 1;
    b.spec = clean;
    if (name !== undefined) b.name = name.trim();
    b.updatedAt = now;
    b.versions.push({ version: b.version, action: 'changed', spec: clean, name: b.name, by: user.login, at: now });
    this.save();
    return b;
  }

  /** Undo the latest version: go back one version, or remove the build if it is at v1. */
  undo(user, id) {
    const b = this.find(id);
    if (b.status !== 'active') throw new HttpError(409, 'not_active', 'Already undone.');
    const now = new Date().toISOString();
    const prev = b.versions.at(-2); // the version before the live one
    if (prev) {
      b.version += 1;
      b.spec = prev.spec;
      b.name = prev.name;
      b.versions.push({ version: b.version, action: 'restored', restoredFrom: prev.version, spec: prev.spec, name: prev.name, by: user.login, at: now });
    } else {
      b.status = 'removed';
      b.versions.push({ version: b.version, action: 'removed', spec: b.spec, name: b.name, by: user.login, at: now });
    }
    b.updatedAt = now;
    this.save();
    return b;
  }
}

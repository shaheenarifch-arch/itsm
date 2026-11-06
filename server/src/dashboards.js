// Dashboard data for Builder Studio dashboards: computed from live tickets/CIs through the backend.
// Read-only. Every widget says what it counted, so the numbers can be checked.
import { ENTITIES } from './mapping.js';

const DAY = 86_400_000;
const PAGE = 200;
const MAX_ROWS = 2000;
export const CLOSED = new Set(['resolved', 'closed']);
const ESCALATED = new Set(['escalated_tto', 'escalated_ttr']);
/** Default resolution targets in hours by priority (1 = critical). At risk = open for 75% of the target or escalated. */
export const SLA_TARGET_HOURS = { 1: 4, 2: 8, 3: 24, 4: 72 };
const AT_RISK_SHARE = 0.75;

export function periodStart(period, now = new Date()) {
  const t = now.getTime();
  if (period === 'today') return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (period === '7d') return new Date(t - 7 * DAY);
  if (period === '30d') return new Date(t - 30 * DAY);
  if (period === 'year') return new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const q = Math.floor(now.getUTCMonth() / 3) * 3;
  return new Date(Date.UTC(now.getUTCFullYear(), q, 1));
}

export async function all(backend, ent) {
  const items = [];
  for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
    const page = await backend.list(ent, { filters: {}, q: undefined, limit: PAGE, offset });
    items.push(...page.items);
    if (items.length >= page.total || page.items.length < PAGE) break;
  }
  return items;
}

const keyOf = (r, groupBy) => {
  const v = r[groupBy];
  if (v && typeof v === 'object') return v.name || 'Unassigned';
  if (v === null || v === undefined || v === '') return groupBy === 'team' ? 'Unassigned' : 'None';
  return groupBy === 'priority' ? `P${v}` : String(v);
};

export function atRisk(r, now = Date.now()) {
  if (CLOSED.has(r.status)) return false;
  if (ESCALATED.has(r.status)) return true;
  const target = SLA_TARGET_HOURS[r.priority];
  if (!target || !r.createdAt) return false;
  return now - Date.parse(r.createdAt) >= target * 3_600_000 * AT_RISK_SHARE;
}

const sortRows = (rows, by) => rows.sort((a, b) => b[by] - a[by] || a.group.localeCompare(b.group));

/**
 * @param {object} backend
 * @param {{shows:string, groupBy:string, period:string}} spec
 */
export async function dashboardData(backend, spec, now = new Date()) {
  const from = periodStart(spec.period, now);
  const inPeriod = (d) => d && Date.parse(d) >= from.getTime() && Date.parse(d) <= now.getTime();
  const base = { generatedAt: now.toISOString(), periodFrom: from.toISOString(), periodTo: now.toISOString(), notes: [] };

  if (spec.shows === 'open_incidents_sla') {
    const inc = await all(backend, ENTITIES.incidents);
    const groups = new Map();
    for (const r of inc) {
      const g = keyOf(r, spec.groupBy);
      const row = groups.get(g) ?? { group: g, open: 0, atRisk: 0, opened: 0, resolved: 0 };
      if (!CLOSED.has(r.status)) row.open += 1;
      if (atRisk(r, now.getTime())) row.atRisk += 1;
      if (inPeriod(r.createdAt)) row.opened += 1;
      if (inPeriod(r.resolvedAt)) row.resolved += 1;
      groups.set(g, row);
    }
    const rows = sortRows([...groups.values()].filter((x) => x.open || x.opened || x.resolved), 'open');
    const sum = (k) => rows.reduce((s, x) => s + x[k], 0);
    base.notes.push('Open = every status except resolved and closed. At SLA risk = escalated, or open for 75% of its resolution target (P1 4h, P2 8h, P3 24h, P4 72h).');
    return {
      ...base,
      kpis: [
        { label: 'Open incidents', value: sum('open') },
        { label: 'At SLA risk', value: sum('atRisk'), tone: sum('atRisk') ? 'critical' : 'good' },
        { label: 'Opened in period', value: sum('opened') },
        { label: 'Resolved in period', value: sum('resolved') },
      ],
      columns: [
        { key: 'group', label: label(spec.groupBy) },
        { key: 'open', label: 'Open' },
        { key: 'atRisk', label: 'At SLA risk' },
        { key: 'opened', label: 'Opened in period' },
        { key: 'resolved', label: 'Resolved in period' },
      ],
      chart: { value: 'open', highlight: 'atRisk' },
      rows,
    };
  }

  if (spec.shows === 'team_workload') {
    const [inc, req] = await Promise.all([all(backend, ENTITIES.incidents), all(backend, ENTITIES.requests)]);
    const groups = new Map();
    const add = (r, k) => {
      if (CLOSED.has(r.status)) return;
      const g = keyOf(r, spec.groupBy);
      const row = groups.get(g) ?? { group: g, incidents: 0, requests: 0, total: 0 };
      row[k] += 1;
      row.total += 1;
      groups.set(g, row);
    };
    inc.forEach((r) => add(r, 'incidents'));
    req.forEach((r) => add(r, 'requests'));
    const rows = sortRows([...groups.values()], 'total');
    base.notes.push('Workload = open incidents and open user requests right now. The period does not filter open work.');
    return {
      ...base,
      kpis: [
        { label: 'Open incidents', value: rows.reduce((s, x) => s + x.incidents, 0) },
        { label: 'Open requests', value: rows.reduce((s, x) => s + x.requests, 0) },
      ],
      columns: [
        { key: 'group', label: label(spec.groupBy) },
        { key: 'incidents', label: 'Incidents' },
        { key: 'requests', label: 'Requests' },
        { key: 'total', label: 'Total' },
      ],
      chart: { value: 'total' },
      rows,
    };
  }

  if (spec.shows === 'asset_inventory') {
    const cis = await all(backend, ENTITIES.cis);
    const by = spec.groupBy === 'status' ? 'status' : 'type';
    if (by !== spec.groupBy) base.notes.push(`Configuration items have no ${label(spec.groupBy).toLowerCase()}, so they are grouped by type.`);
    base.notes.push('Counts every configuration item in the CMDB; the period does not apply.');
    const groups = new Map();
    for (const r of cis) {
      const g = keyOf(r, by);
      groups.set(g, (groups.get(g) ?? 0) + 1);
    }
    const rows = sortRows([...groups].map(([group, count]) => ({ group, count })), 'count');
    return {
      ...base,
      kpis: [{ label: 'Configuration items', value: cis.length }],
      columns: [{ key: 'group', label: by === 'type' ? 'Type' : 'Status' }, { key: 'count', label: 'Items' }],
      chart: { value: 'count' },
      rows,
    };
  }

  // change_calendar
  const chg = await all(backend, ENTITIES.changes);
  const when = (r) => r.startAt || r.createdAt;
  const ahead = now.getTime() + 30 * DAY;
  const list = chg.filter((r) => when(r) && Date.parse(when(r)) >= from.getTime() && Date.parse(when(r)) <= ahead)
    .sort((a, b) => when(a).localeCompare(when(b)));
  if (spec.groupBy !== 'status') base.notes.push(`Changes have no ${label(spec.groupBy).toLowerCase()}, so they are grouped by status.`);
  base.notes.push('Changes planned to start from the period start up to 30 days ahead (creation date when no start date is set).');
  const groups = new Map();
  for (const r of list) groups.set(r.status ?? 'none', (groups.get(r.status ?? 'none') ?? 0) + 1);
  return {
    ...base,
    kpis: [{ label: 'Changes in window', value: list.length }],
    columns: [{ key: 'group', label: 'Status' }, { key: 'count', label: 'Changes' }],
    chart: { value: 'count' },
    rows: sortRows([...groups].map(([group, count]) => ({ group, count })), 'count'),
    items: list.slice(0, 50).map((r) => ({ ref: r.ref, title: r.title, status: r.status, startAt: when(r) })),
  };
}

function label(groupBy) {
  return { team: 'Assignment team', priority: 'Priority', service: 'Service', status: 'Status' }[groupBy] ?? groupBy;
}

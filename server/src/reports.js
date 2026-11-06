// Reports built in Builder Studio: grouped counts from live tickets/CIs, with a CSV export.
import { ENTITIES } from './mapping.js';
import { all, CLOSED, periodStart, SLA_TARGET_HOURS } from './dashboards.js';

const LABEL = { team: 'Assignment team', service: 'Service', priority: 'Priority', month: 'Month' };

const groupOf = (r, by, dateKey) => {
  if (by === 'month') return (r[dateKey] || '').slice(0, 7) || 'No date';
  const v = r[by];
  if (v && typeof v === 'object') return v.name || 'Unassigned';
  if (v === null || v === undefined || v === '') return by === 'team' ? 'Unassigned' : 'None';
  return by === 'priority' ? `P${v}` : String(v);
};

const breached = (r, now) => {
  const target = SLA_TARGET_HOURS[r.priority];
  if (!target || !r.createdAt) return false;
  const end = r.resolvedAt ? Date.parse(r.resolvedAt) : now;
  return end - Date.parse(r.createdAt) > target * 3_600_000 || String(r.status).startsWith('escalated');
};

/** @param {{on:string, groupBy:string, period:string}} spec */
export async function reportData(backend, spec, now = new Date()) {
  const from = periodStart(spec.period, now).getTime();
  const inPeriod = (d) => d && Date.parse(d) >= from && Date.parse(d) <= now.getTime();
  const groups = new Map();
  const bump = (g, cols) => {
    const row = groups.get(g) ?? { group: g };
    for (const [k, n] of Object.entries(cols)) row[k] = (row[k] || 0) + n;
    groups.set(g, row);
  };
  let columns; let notes;

  if (spec.on === 'sla_breaches' || spec.on === 'incidents_by_team') {
    const inc = (await all(backend, ENTITIES.incidents)).filter((r) => inPeriod(r.createdAt));
    for (const r of inc) {
      bump(groupOf(r, spec.groupBy, 'createdAt'), {
        total: 1, open: CLOSED.has(r.status) ? 0 : 1, breached: breached(r, now.getTime()) ? 1 : 0,
      });
    }
    columns = [{ key: 'group', label: LABEL[spec.groupBy] }, { key: 'total', label: 'Incidents opened' }, { key: 'open', label: 'Still open' }, { key: 'breached', label: 'SLA breached' }];
    notes = 'Incidents opened in the period. SLA breached = took longer than its resolution target (P1 4h, P2 8h, P3 24h, P4 72h), or escalated.';
  } else if (spec.on === 'change_success') {
    const chg = (await all(backend, ENTITIES.changes)).filter((r) => inPeriod(r.createdAt));
    for (const r of chg) {
      const done = r.status === 'closed' || r.status === 'implemented';
      const failed = r.status === 'failed' || r.status === 'rejected';
      bump(groupOf(r, spec.groupBy === 'month' ? 'month' : 'status', 'createdAt'), { total: 1, done: done ? 1 : 0, failed: failed ? 1 : 0 });
    }
    columns = [{ key: 'group', label: spec.groupBy === 'month' ? 'Month' : 'Status' }, { key: 'total', label: 'Changes' }, { key: 'done', label: 'Implemented or closed' }, { key: 'failed', label: 'Failed or rejected' }];
    notes = 'Changes created in the period. Changes have no team, service or priority field, so they are grouped by status (or month).';
  } else {
    const cis = await all(backend, ENTITIES.cis);
    for (const r of cis) bump(groupOf(r, spec.groupBy === 'month' ? 'month' : 'status', 'productionAt'), { total: 1, production: r.status === 'production' ? 1 : 0, obsolete: r.status === 'obsolete' ? 1 : 0 });
    columns = [{ key: 'group', label: spec.groupBy === 'month' ? 'Went live (month)' : 'Lifecycle status' }, { key: 'total', label: 'CIs' }, { key: 'production', label: 'In production' }, { key: 'obsolete', label: 'Obsolete' }];
    notes = 'Every configuration item, by lifecycle status (or the month it went live). The period does not filter assets.';
  }
  const rows = [...groups.values()].map((r) => Object.fromEntries(columns.map((c) => [c.key, r[c.key] ?? 0])))
    .sort((a, b) => (spec.groupBy === 'month' ? a.group.localeCompare(b.group) : b.total - a.total || a.group.localeCompare(b.group)));
  return { generatedAt: now.toISOString(), periodFrom: new Date(from).toISOString(), columns, rows, notes };
}

const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (d) => [d.columns.map((c) => cell(c.label)).join(','), ...d.rows.map((r) => d.columns.map((c) => cell(r[c.key])).join(','))].join('\n');

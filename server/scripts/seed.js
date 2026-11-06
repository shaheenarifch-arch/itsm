#!/usr/bin/env node
// Seed test data into the ITSM back end so every screen has something real to show.
// Safe to re-run: anything that already exists (matched by name / title) is left alone.
//
//   sudo -u itsm-api node server/scripts/seed.js            # uses /etc/itsm/env
//   node server/scripts/seed.js --dry-run                   # print what it would create
//   ADMIN_FIRST=Shaheen ADMIN_LAST=Arif node server/scripts/seed.js   # also fix the admin's placeholder name
//
// Creates: 1 organization, 6 people, 3 teams (with members), 4 services, 4 configuration items,
// 8 incidents and 4 user requests spread over teams, priorities and statuses.
import { loadConfig } from '../src/config.js';

const ORG = 'Demo Company';
const PEOPLE = [
  { first_name: 'Alice', name: 'Morgan', email: 'alice.morgan@example.com', function: 'Support Agent' },
  { first_name: 'Bob', name: 'Nguyen', email: 'bob.nguyen@example.com', function: 'Network Engineer' },
  { first_name: 'Raj', name: 'Patel', email: 'raj.patel@example.com', function: 'Desktop Technician' },
  { first_name: 'Ann', name: 'Lee', email: 'ann.lee@example.com', function: 'Application Analyst' },
  { first_name: 'Dave', name: 'Okafor', email: 'dave.okafor@example.com', function: 'Accountant' },
  { first_name: 'Erin', name: 'Brooks', email: 'erin.brooks@example.com', function: 'HR Partner' },
];
const TEAMS = [
  { name: 'Service Desk', email: 'servicedesk@example.com', members: ['Alice Morgan', 'Raj Patel'] },
  { name: 'Network Operations', email: 'netops@example.com', members: ['Bob Nguyen'] },
  { name: 'Application Support', email: 'appsupport@example.com', members: ['Ann Lee'] },
];
const SERVICES = ['Email and Calendar', 'VPN', 'ERP', 'Workstations'];
const CIS = [
  { class: 'Server', name: 'srv-mail-01' },
  { class: 'Server', name: 'srv-erp-01' },
  { class: 'NetworkDevice', name: 'fw-hq-01' },
  { class: 'PC', name: 'pc-fin-014' },
];
// title, caller, team, agent, service, impact, urgency, status ('new' | 'assigned' | 'resolved'), hoursAgo
const INCIDENTS = [
  ['Email not syncing on mobile', 'Dave Okafor', 'Service Desk', 'Alice Morgan', 'Email and Calendar', 3, 3, 'assigned'],
  ['VPN drops every 10 minutes', 'Erin Brooks', 'Network Operations', 'Bob Nguyen', 'VPN', 2, 2, 'assigned'],
  ['ERP month-end report fails', 'Dave Okafor', 'Application Support', 'Ann Lee', 'ERP', 2, 1, 'assigned'],
  ['Laptop will not boot', 'Erin Brooks', 'Service Desk', 'Raj Patel', 'Workstations', 3, 2, 'assigned'],
  ['Shared calendar missing for Finance', 'Dave Okafor', 'Service Desk', null, 'Email and Calendar', 2, 3, 'new'],
  ['Wi-Fi slow on floor 3', 'Erin Brooks', 'Network Operations', null, 'VPN', 2, 3, 'new'],
  ['ERP login error 403', 'Dave Okafor', 'Application Support', 'Ann Lee', 'ERP', 3, 3, 'resolved'],
  ['Monitor flickering', 'Erin Brooks', 'Service Desk', 'Raj Patel', 'Workstations', 3, 4, 'resolved'],
];
const REQUESTS = [
  ['New starter laptop for Finance', 'Dave Okafor', 'Service Desk', 'Raj Patel', 'Workstations', 3, 3, 'assigned'],
  ['Access to ERP purchasing module', 'Erin Brooks', 'Application Support', null, 'ERP', 3, 3, 'new'],
  ['VPN token for contractor', 'Dave Okafor', 'Network Operations', 'Bob Nguyen', 'VPN', 3, 3, 'assigned'],
  ['Shared mailbox hr-help@', 'Erin Brooks', 'Service Desk', 'Alice Morgan', 'Email and Calendar', 3, 4, 'resolved'],
];

export async function seed(rest, { dryRun = false, admin = null, log = console.log } = {}) {
  const made = { created: [], existing: [], skipped: [] };
  const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const first = async (cls, oql) => Object.values((await rest('core/get', { class: cls, key: oql, output_fields: 'id' })).objects ?? {})[0];
  let fake = 0;
  async function ensure(cls, where, fields, label) {
    const hit = await first(cls, `SELECT ${cls} WHERE ${where}`);
    if (hit) { made.existing.push(`${cls}: ${label}`); return Number(hit.key); }
    if (dryRun) { made.created.push(`${cls}: ${label}`); fake -= 1; return fake; }
    const r = await rest('core/create', { class: cls, fields, comment: 'ITSM seed', output_fields: 'id' });
    const obj = Object.values(r.objects ?? {})[0];
    if (!obj || obj.code !== 0) throw new Error(`Could not create ${cls} ${label}: ${obj?.message ?? r.message}`);
    made.created.push(`${cls}: ${label}`);
    return Number(obj.key);
  }
  async function stimulus(cls, key, stim, fields, label) {
    if (dryRun || key < 0) return;
    const r = await rest('core/apply_stimulus', { class: cls, key, stimulus: stim, fields, comment: 'ITSM seed', output_fields: 'id' });
    const obj = Object.values(r.objects ?? {})[0];
    if (!obj || obj.code !== 0) made.skipped.push(`${label}: ${stim} refused (${obj?.message ?? r.message})`);
  }

  const org = await ensure('Organization', `name = ${q(ORG)}`, { name: ORG }, ORG);
  const people = {};
  for (const p of PEOPLE) {
    people[`${p.first_name} ${p.name}`] = await ensure('Person', `email = ${q(p.email)}`, { ...p, org_id: org }, `${p.first_name} ${p.name}`);
  }
  const teams = {};
  for (const t of TEAMS) {
    teams[t.name] = await ensure('Team', `name = ${q(t.name)}`, {
      name: t.name, email: t.email, org_id: org, persons_list: t.members.map((m) => ({ person_id: people[m] })),
    }, t.name);
  }
  const services = {};
  for (const s of SERVICES) services[s] = await ensure('Service', `name = ${q(s)}`, { name: s, org_id: org }, s);
  for (const c of CIS) await ensure(c.class, `name = ${q(c.name)}`, { name: c.name, org_id: org }, c.name);

  for (const [cls, rows] of [['Incident', INCIDENTS], ['UserRequest', REQUESTS]]) {
    for (const [title, caller, team, agent, service, impact, urgency, status] of rows) {
      const where = `title = ${q(title)}`;
      if (await first(cls, `SELECT ${cls} WHERE ${where}`)) { made.existing.push(`${cls}: ${title}`); continue; }
      const key = await ensure(cls, where, {
        title, description: `${title}. (Test data.)`, org_id: org, caller_id: people[caller], service_id: services[service],
        impact: String(impact), urgency: String(urgency), origin: 'portal', ...(cls === 'UserRequest' ? { request_type: 'service_request' } : {}),
      }, title);
      if (status !== 'new' && agent) {
        await stimulus(cls, key, 'ev_assign', { team_id: teams[team], agent_id: people[agent] }, title);
      } else if (status === 'new') {
        // leave it new but put it in the team's queue
        if (!dryRun && key > 0) await rest('core/update', { class: cls, key, fields: { team_id: teams[team] }, comment: 'ITSM seed', output_fields: 'id' });
      }
      if (status === 'resolved') await stimulus(cls, key, 'ev_resolve', { solution: 'Fixed during test-data setup.' }, title);
    }
  }

  if (admin?.first && admin?.last) {
    const u = await first('User', `SELECT User WHERE login = ${q(admin.login ?? 'admin')}`);
    if (u) {
      const user = Object.values((await rest('core/get', { class: 'User', key: Number(u.key), output_fields: 'contactid' })).objects ?? {})[0];
      const pid = Number(user?.fields?.contactid);
      if (pid && !dryRun) {
        const r = await rest('core/update', { class: 'Person', key: pid, fields: { first_name: admin.first, name: admin.last }, comment: 'ITSM seed: admin name', output_fields: 'id' });
        const obj = Object.values(r.objects ?? {})[0];
        if (obj?.code === 0) made.created.push(`Person: admin renamed to ${admin.first} ${admin.last}`);
        else made.skipped.push(`admin rename refused (${obj?.message ?? r.message})`);
      } else if (pid) made.created.push(`Person: admin would be renamed to ${admin.first} ${admin.last}`);
    } else made.skipped.push(`no user called ${admin.login ?? 'admin'}`);
  }

  log(`${dryRun ? 'Would create' : 'Created'} ${made.created.length}, already there ${made.existing.length}, skipped ${made.skipped.length}`);
  for (const l of made.created) log(`  + ${l}`);
  for (const l of made.skipped) log(`  ! ${l}`);
  return made;
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  if (config.mock) { console.error('ITSM_MOCK is on: the mock already has test data. Nothing to do.'); process.exit(1); }
  const rest = async (operation, params = {}) => {
    const body = new URLSearchParams({ version: '1.3', auth_user: config.itopUser, auth_pwd: config.itopPassword, json_data: JSON.stringify({ operation, ...params }) });
    const res = await fetch(config.itopUrl, { method: 'POST', body, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`back end HTTP ${res.status}`);
    const json = await res.json();
    if (json.code !== 0) throw new Error(`back end error ${json.code}: ${json.message}`);
    return json;
  };
  const admin = process.env.ADMIN_FIRST && process.env.ADMIN_LAST
    ? { first: process.env.ADMIN_FIRST, last: process.env.ADMIN_LAST, login: process.env.ADMIN_LOGIN || 'admin' } : null;
  seed(rest, { dryRun: process.argv.includes('--dry-run'), admin }).catch((e) => { console.error(`Seed failed: ${e.message}`); process.exit(1); });
}

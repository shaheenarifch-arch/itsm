/* studio.js — Builder Studio, Phase 1 (simulated builds).
   Loads after the main script and replaces vStudio()/wireStudio().
   Experience: describe → app container → 4 clarifying questions → plan + flow diagram (approve / suggest)
   → live run (docs research, read structure, worker agent with tool counter, self-fix loop, review,
   check against real data, code approval gate, scope guard, build & install, checkpoints) → test on
   dedicated test data → 3-part report + "What was validated" + follow-up options.
   Right panel: Plan · Agents (live performance) · Change set (versioned, grouped) · Results (wide tables).
   Phase 2 replaces the simulated steps with the real builder service on the VM. */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ helpers */
  var E = function (s) { return (typeof esc === 'function') ? esc(s) : String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var Q = function (s, r) { return (r || document).querySelector(s); };
  var QA = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var say = function (m) { try { toast(m); } catch (e) { } };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var cap = function (s) { s = String(s || ''); return s.charAt(0).toUpperCase() + s.slice(1); };
  var fmtT = function (ms) { var s = Math.round(ms / 1000); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'; };
  var money = function (n) { return '$' + n.toFixed(3); };
  var HELP_URL = '#studio-help';

  /* ------------------------------------------------------------------ build types (4 questions each) */
  var LIVES = { k: 'Lives in', q: 'Where should it live?', o: ['Service Desk app', 'Self-Service Portal', 'Admin only'] };
  var BASE = (typeof BUILD_FLOWS === 'object') ? BUILD_FLOWS : {};
  var FLOWS = {};
  Object.keys(BASE).forEach(function (k) {
    var f = BASE[k], qs = f.qs.slice(0, 4);
    if (qs.length < 4) qs = [LIVES].concat(qs);
    FLOWS[k] = { noun: f.noun, qs: qs };
  });
  FLOWS.integration = { noun: 'integration', qs: [
    { k: 'System', q: 'Which vendor or system?', o: ['Dynatrace', 'Slack', 'Jira', 'Another REST API'] },
    { k: 'Purpose', q: 'What should it do?', o: ['Send alerts out', 'Pull data in', 'Two-way sync'] },
    { k: 'Type', q: 'Integration type?', o: ['REST', 'Webhook', 'Email', 'SOAP'] },
    { k: 'Auth', q: 'How does it authenticate?', o: ['OAuth 2.0', 'API key', 'Basic auth'] }
  ] };
  FLOWS.app = { noun: 'app', qs: [
    { k: 'Lives in', q: 'Where does this live — a new app or inside an existing module?', o: ['New app', 'Inside Incidents', 'Inside Changes'] },
    { k: 'Meaning', q: 'What should "detect" mean here?', o: ['Simple rules', 'Scoring (0–100)', 'Learned model later'] },
    { k: 'Signals', q: 'Which data signals should it use?', o: ['Same CI + recent change', 'CI + related CIs', 'Change risk + past failures'] },
    { k: 'Action', q: 'What should happen when it finds something?', o: ['Log + notify change owner', 'Also create an incident', 'Flag on dashboard only'] }
  ] };
  var CHIPS = [['Build a dashboard', 'dashboard'], ['Create a catalog item', 'catalog item'], ['Make a report', 'report'], ['Add a notification', 'notification'], ['Build a flow', 'flow'], ['Create a role', 'role'], ['Create an integration', 'integration'], ['Build an app (e.g. change-failure detection)', 'app']];

  /* ------------------------------------------------------------------ what each build type creates */
  function items(type, a) {
    var n = buildName(type, a);
    var I = function (cat, t, name, purpose, code) { return { cat: cat, type: t, name: name, purpose: purpose, code: code || null }; };
    switch (type) {
      case 'dashboard': return [
        I('Data', 'Data source', a[0] + ' by ' + a[1], 'Feeds the widgets with ' + a[0].toLowerCase()),
        I('Interface', 'Dashboard', n, 'The page users open'),
        I('Interface', 'Widget', 'Count by ' + a[1], 'Headline numbers'),
        I('Interface', 'Widget', 'Trend · ' + a[2], 'Line chart over ' + a[2].toLowerCase()),
        I('Interface', 'Widget', 'Top 10 list', 'Click-through to records'),
        I('Security', 'Access rule', n + ' — read', 'Who can see it (' + a[3] + ')'),
        I('Server logic', 'Data script', 'Aggregate by ' + a[1], 'Groups and counts the records', 'function aggregate(rows) {\n  // group ' + a[0].toLowerCase() + ' by ' + a[1].toLowerCase() + '\n  return rows.reduce((m, r) => {\n    const k = r.' + keyOf(a[1]) + ' || "Unassigned";\n    m[k] = (m[k] || 0) + 1;\n    return m;\n  }, {});\n}')];
      case 'catalog item': return [
        I('Interface', 'Catalog item', a[0], 'Visible to: ' + a[3]),
        I('Data', 'Variable set', a[0] + ' — questions', '4 questions with help text'),
        I('Server logic', 'Record producer', 'Create ' + a[1], 'Turns the request into a ' + a[1].toLowerCase(), 'function onSubmit(req) {\n  const rec = newRecord("' + a[1].toLowerCase() + '");\n  rec.short_description = req.title;\n  rec.caller = req.user;\n  rec.source = "catalog";\n  return rec.insert(); // number comes from the platform counter\n}'),
        I('Automation', 'Approval rule', a[2], 'Routes for approval'),
        I('Automation', 'Notification', 'Request received', 'Tells the requester it was logged'),
        I('Security', 'Visibility rule', 'Who can request', 'Limits who sees the item')];
      case 'report': return [
        I('Data', 'Data source', a[0], 'Records for the report'),
        I('Interface', 'Report', n, 'Grouped by ' + a[1] + ' · ' + a[2]),
        I('Automation', 'Schedule', a[3] + ' delivery', 'Sends or refreshes it'),
        I('Server logic', 'Report query', 'Query · ' + a[0], 'Filters the period: ' + a[2], 'function query(range) {\n  return table("' + keyOf(a[0]) + '")\n    .where("opened_at", ">=", range.start)\n    .groupBy("' + keyOf(a[1]) + '");\n}'),
        I('Security', 'Access rule', n + ' — read', 'Who can open it')];
      case 'notification': return [
        I('Automation', 'Event rule', 'On ' + a[1], 'Fires the notification'),
        I('Automation', 'Notification', n, 'Sent via ' + a[3]),
        I('Interface', 'Message template', n + ' — template', 'Subject, body and link to the record'),
        I('Server logic', 'Recipient script', 'Resolve ' + a[2], 'Works out who receives it', 'function recipients(rec) {\n  // ' + a[2] + '\n  return rec.assignment_group ? members(rec.assignment_group) : [rec.caller];\n}')];
      case 'flow': return [
        I('Automation', 'Flow', n, 'Runs automatically'),
        I('Automation', 'Trigger', a[1], 'Starts the flow'),
        I('Automation', 'Action', a[2], 'First step'),
        I('Automation', 'Action', a[3], 'Next step'),
        I('Server logic', 'Escalation script', 'Escalate if no ack', 'Timer-based escalation', 'async function escalate(rec) {\n  if (!(await acked(rec, { minutes: 15 }))) notify(onCall(rec.service));\n}')];
      case 'role': return [
        I('Security', 'Role', a[1] + (a[3] === 'Yes' ? ' + approver' : ''), 'New role'),
        I('Security', 'Access rule', a[2] + ' — read', 'Read access'),
        I('Security', 'Access rule', a[2] + ' — write', 'Write access'),
        I('Data', 'Role link', a[1] + ' ← group', 'Assigns the role to the group'),
        I('Server logic', 'Audit hook', 'Log role changes', 'Who/when for every grant', 'function onGrant(user, role, by) {\n  audit.log({ user, role, by, at: now() });\n}')];
      case 'integration': return [
        I('Data', 'Connection', a[0], a[2] + ' endpoint'),
        I('Security', 'Auth profile', a[0] + ' · ' + a[3], 'Secrets kept in the vault, never in code'),
        I('Server logic', a[2] + ' message', a[0] + ' — ' + a[1].toLowerCase(), 'Builds and sends the payload', 'async function send(rec) {\n  const body = mapFields(rec); // incident → ' + a[0] + '\n  const res = await http.post(conn("' + a[0] + '"), body, { auth: "' + a[3] + '" });\n  if (!res.ok) throw retryable(res);\n}'),
        I('Data', 'Field mapping', 'Incident ↔ ' + a[0], 'Which fields go where'),
        I('Automation', 'Retry job', 'Retry failed sends', 'Backs off up to 5 times'),
        I('Interface', 'Health widget', a[0] + ' status', 'Shows last sync and errors')];
      default: return [ // app — change-failure detection style
        I('Data', 'Table', 'Failure detection', 'One record per detection'),
        I('Interface', 'Form layout', 'Failure detection — form', 'Two-column form with help text'),
        I('Server logic', 'Numbering rule', 'FD number (before insert)', 'Uses the platform counter on its own table'),
        I('Server logic', 'Correlation rule', 'On new incident (after insert)', 'Finds recently completed changes', 'function correlate(inc) {\n  const window = setting("fd.window_hours", 24);\n  const chgs = changes.completedWithin(window)        // real completion time,\n    .onCi(inc.ci, { includeRelated: true });        // not "last updated"\n  for (const c of chgs) {\n    const score = scoreOf(c, inc);                  // 0–100\n    if (score >= setting("fd.threshold", 20))\n      createDetection(c, inc, score, reasonOf(c, inc));\n  }\n}'),
        I('Server logic', 'Score script', 'Score 0–100', 'Recency + risk + past failures'),
        I('Automation', 'Notification', 'Notify change owner', 'Email with the reason'),
        I('Interface', 'Dashboard widget', 'Detections this week', 'Shows on the Service Desk dashboard')];
    }
  }
  function keyOf(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''); }
  function buildName(type, a) {
    if (type === 'app') return 'Change-failure detection';
    if (type === 'integration') return a[0] + ' integration';
    if (type === 'role') return a[1] + ' role';
    if (type === 'catalog item') return a[0];
    if (type === 'dashboard' || type === 'report') return cap(a[0] + ' ' + FLOWS[type].noun);
    return cap((a[1] || a[0] || type) + ' ' + FLOWS[type].noun);
  }
  function flowNodes(type, a) {
    switch (type) {
      case 'dashboard': return [a[0], 'Group by ' + a[1], a[2], a[3]];
      case 'catalog item': return ['User asks', a[0], a[2], 'Creates ' + a[1]];
      case 'report': return [a[0], 'Group by ' + a[1], a[2], a[3]];
      case 'notification': return [a[1], 'Find ' + a[2], 'Template', a[3]];
      case 'flow': return [a[1], a[2], a[3], 'Done'];
      case 'role': return [a[1], 'Role', a[2], a[3] === 'Yes' ? 'Can approve' : 'No approve'];
      case 'integration': return ['Incident', 'Map fields', a[2] + ' · ' + a[3], a[0]];
      default: return ['New incident', 'Find changes (24h)', 'Score 0–100', a[3]];
    }
  }

  /* ------------------------------------------------------------------ state */
  var B = null, token = 0, speed = 1, tab = 'plan', ticker = null, waiters = {};
  function fresh() {
    return { type: null, qi: 0, ans: [], phase: 'idle', name: '', plan: [], notes: [], done: 0, changes: [], cps: [], ver: 0,
      agents: [], tools: 0, fixes: 0, cost: 0, started: 0, waitMs: 0, results: null, filter: '', status: '' };
  }
  function agent(name, role) {
    var a = { name: name, role: role, status: 'Idle', tools: 0, steps: 0, fixes: 0, cost: 0, ms: 0, started: 0, log: [] };
    B.agents.push(a); return a;
  }

  /* ------------------------------------------------------------------ CSS */
  var css = document.createElement('style');
  css.textContent = [
    '.bs-wrap{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr);gap:18px;align-items:start}',
    '@media (max-width:1050px){.bs-wrap{grid-template-columns:1fr}}',
    '.bs-chat{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);box-shadow:var(--shadow);display:flex;flex-direction:column;height:calc(100vh - 210px);min-height:520px}',
    '.bs-body{flex:1;padding:18px;display:flex;flex-direction:column;gap:14px;overflow-y:auto}',
    '.bs-status{display:none;align-items:center;gap:9px;padding:9px 16px;border-top:1px solid var(--border);font-size:12.5px;color:var(--fg-dim)}',
    '.bs-status.on{display:flex}',
    '.bs-spin{width:13px;height:13px;border:2px solid var(--teal-soft);border-top-color:var(--teal);border-radius:50%;animation:bsr .8s linear infinite;flex-shrink:0}',
    '@keyframes bsr{to{transform:rotate(360deg)}}',
    '.bs-in{display:flex;gap:8px;padding:12px;border-top:1px solid var(--border)}',
    '.bs-in input{flex:1;border:1px solid var(--border-2,var(--border));border-radius:9px;padding:10px 12px;background:var(--surface);color:var(--fg);font:inherit}',
    '.bs-card{background:var(--surface-2);border:1px solid var(--border);border-radius:12px;padding:12px 14px;font-size:13px}',
    '.bs-card h5{margin:0 0 8px;font-size:13.5px;font-weight:800;display:flex;align-items:center;gap:8px}',
    '.bs-card h5 .r{margin-left:auto;font-weight:700;color:var(--muted);font-size:12px}',
    '.bs-steps{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:5px}',
    '.bs-steps li{display:flex;gap:9px;align-items:flex-start}',
    '.bs-ic{width:18px;height:18px;border-radius:50%;display:grid;place-items:center;font-size:11px;flex-shrink:0;border:1.5px solid var(--border-2,var(--border));color:var(--muted)}',
    '.bs-ic.ok{background:var(--teal);border-color:var(--teal);color:#fff}',
    '.bs-ic.run{border-color:var(--teal);border-top-color:transparent;animation:bsr .8s linear infinite}',
    '.bs-ic.err{background:var(--crit);border-color:var(--crit);color:#fff}',
    '.bs-ic.wait{border-color:var(--warn);color:var(--warn)}',
    '.bs-tools{margin:6px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:12.5px;color:var(--fg-dim)}',
    '.bs-tools li{display:flex;gap:8px;align-items:flex-start}',
    '.bs-tools li small{color:var(--muted);margin-left:auto;white-space:nowrap}',
    '.bs-coll{cursor:pointer;user-select:none}.bs-coll::before{content:"▾ ";color:var(--muted)}.bs-card.shut .bs-coll::before{content:"▸ "}.bs-card.shut .bs-tools{display:none}',
    '.bs-worker{border-left:3px solid var(--info,#3b82f6)}',
    '.bs-gate{border-left:3px solid var(--warn)}',
    '.bs-pre{background:#0f172a;color:#e2e8f0;border-radius:9px;padding:10px 12px;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;overflow:auto;white-space:pre;margin:8px 0}',
    '.bs-row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center}',
    '.bs-cp{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);border:1px dashed var(--border-2,var(--border));border-radius:10px;padding:7px 10px}',
    '.bs-cp b{color:var(--fg)}.bs-cp .chip{padding:3px 10px;font-size:12px}',
    '.bs-diag{width:100%;height:auto;margin:6px 0 4px}',
    '.bs-tbl{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:6px}',
    '.bs-tbl th,.bs-tbl td{border-bottom:1px solid var(--border);padding:6px 8px;text-align:left;vertical-align:top}',
    '.bs-tbl th{color:var(--muted);font-weight:700;font-size:11px;text-transform:uppercase;letter-spacing:.03em}',
    '.bs-side{background:var(--surface);border:1px solid var(--border);border-radius:var(--r);box-shadow:var(--shadow);display:flex;flex-direction:column;height:calc(100vh - 210px);min-height:520px}',
    '.bs-tabs{display:flex;border-bottom:1px solid var(--border);padding:0 8px}',
    '.bs-tabs button{background:none;border:0;padding:12px 12px;font-weight:700;font-size:13px;color:var(--muted);cursor:pointer;border-bottom:2px solid transparent}',
    '.bs-tabs button.on{color:var(--teal-d);border-bottom-color:var(--teal)}',
    '.bs-tabs .n{font-size:10.5px;background:var(--surface-2);border-radius:8px;padding:1px 6px;margin-left:4px}',
    '.bs-pane{flex:1;overflow:auto;padding:16px}',
    '.bs-kv{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--border);font-size:13px}.bs-kv b{color:var(--muted);font-weight:600}',
    '.bs-bar{height:8px;background:var(--surface-2);border-radius:6px;overflow:hidden;margin:8px 0 4px}.bs-bar i{display:block;height:100%;background:var(--teal);transition:width .4s}',
    '.bs-agent{border:1px solid var(--border);border-radius:12px;padding:12px 14px;margin-bottom:12px}',
    '.bs-agent h6{margin:0;font-size:13.5px;font-weight:800;display:flex;gap:8px;align-items:center}',
    '.bs-dot{width:8px;height:8px;border-radius:50%;background:var(--muted)}.bs-dot.run{background:var(--teal);box-shadow:0 0 0 3px var(--teal-soft)}.bs-dot.wait{background:var(--warn)}',
    '.bs-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px}',
    '.bs-stats div{background:var(--surface-2);border-radius:9px;padding:7px 8px}.bs-stats b{display:block;font-size:16px}.bs-stats span{font-size:11px;color:var(--muted)}',
    '.bs-spark{display:flex;align-items:flex-end;gap:2px;height:28px;margin-top:8px}.bs-spark i{flex:1;background:var(--teal);opacity:.55;border-radius:2px 2px 0 0;min-height:2px}.bs-spark i.e{background:var(--crit);opacity:.8}',
    '.bs-grp{margin:12px 0 4px;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);display:flex;justify-content:space-between}',
    '.bs-it{display:flex;gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid var(--border);font-size:13px}',
    '.bs-badge{font-size:10px;font-weight:800;border-radius:6px;padding:2px 6px;background:var(--teal-soft);color:var(--teal-d)}.bs-badge.chg{background:#fef3c7;color:#92400e}.bs-badge.gone{background:var(--surface-2);color:var(--muted);text-decoration:line-through}',
    '.bs-it .t{color:var(--muted);font-size:12px;margin-left:auto;white-space:nowrap}',
    '.bs-filter{width:100%;border:1px solid var(--border);border-radius:9px;padding:8px 10px;background:var(--surface);color:var(--fg);font:inherit;margin-top:8px}',
    '.bs-speed{display:flex;gap:4px;align-items:center;font-size:12px;color:var(--muted)}',
    '.bs-speed button{border:1px solid var(--border);background:var(--surface);border-radius:7px;padding:4px 8px;font-weight:700;font-size:12px;cursor:pointer;color:var(--fg-dim)}.bs-speed button.on{border-color:var(--teal);color:var(--teal-d)}',
    '.bs-help{font-size:12px;color:var(--muted);margin-top:8px}.bs-help a{color:var(--teal-d);font-weight:700;cursor:pointer}',
    '.bs-sugg{display:flex;gap:6px;margin-top:8px}.bs-sugg input{flex:1;border:1px solid var(--border);border-radius:8px;padding:7px 9px;background:var(--surface);color:var(--fg);font:inherit;font-size:12.5px}',
    '.bs-pass{color:var(--ok,#16a34a);font-weight:800}.bs-fail{color:var(--crit);font-weight:800}'
  ].join('\n');
  document.head.appendChild(css);

  /* ------------------------------------------------------------------ view */
  vStudio = function () {
    return '<div class="page-h"><div><h1>Builder Studio</h1><p class="sub">Build anything a developer builds — just by asking. Floppy asks 4 questions, shows a plan, and builds only after you approve. Every step is shown live.</p></div>' +
      '<div class="r" style="display:flex;gap:10px;align-items:center"><div class="bs-speed" title="Playback speed of the live build (Phase 1 runs simulated builds)">Speed <button data-sp="1" class="on">1×</button><button data-sp="0.5">2×</button><button data-sp="0.25">4×</button></div>' +
      '<button class="btn ghost" id="bsNew" title="Start a new build (the current one stays in the change set history)">＋ New build</button><span class="tag" style="align-self:center">Floppy · LIVE</span></div></div>' +
      '<div class="bs-wrap"><div class="bs-chat"><div class="bs-body" id="bsBody"></div>' +
      '<div class="bs-status" id="bsStatus"><span class="bs-spin"></span><span id="bsStatusT">Working…</span><span style="margin-left:auto" id="bsStatusR"></span></div>' +
      '<div class="bs-in"><input id="bsIn" placeholder="Describe what to build, answer a question in your own words, or ask about your data…" title="Type a request. Examples: \'a dashboard of P1 incidents\', \'create integration with Slack\', \'check my assigned incidents\'"><button class="btn teal" id="bsSend">Send</button></div></div>' +
      '<div class="bs-side"><div class="bs-tabs" id="bsTabs"></div><div class="bs-pane" id="bsPane"></div></div></div>';
  };

  wireStudio = function () {
    token++; clearInterval(ticker);
    var last = (B && B.phase === 'done') ? B : null;
    B = last || fresh(); tab = last ? 'changes' : 'plan';
    QA('.bs-speed button').forEach(function (b) {
      b.classList.toggle('on', +b.dataset.sp === speed);
      b.onclick = function () { speed = +b.dataset.sp; QA('.bs-speed button').forEach(function (x) { x.classList.toggle('on', x === b); }); say('Speed ' + b.textContent); };
    });
    Q('#bsNew').onclick = function () { B = null; wireStudio(); };
    var send = function () { var t = (Q('#bsIn').value || '').trim(); if (!t) return; Q('#bsIn').value = ''; onText(t); };
    Q('#bsSend').onclick = send;
    Q('#bsIn').onkeydown = function (e) { if (e.key === 'Enter') send(); };
    ticker = setInterval(function () { if (view !== 'studio') { clearInterval(ticker); return; } if (tab === 'agents' && B.phase === 'run') side(); }, 1000);
    if (last) {
      bot('Welcome back. <b>' + E(last.name) + '</b> (v' + last.ver + ') is installed — ' + last.changes.filter(function (x) { return !x.gone; }).length + ' items, ' + last.tools + ' tools, ' + money(last.cost) + '. Its change set, agent performance and test results are on the right.',
        [{ t: 'Open ' + last.name, v: 'cmd:open' }, { t: 'Agent performance', v: 'cmd:agents' }, { t: 'Build something new', v: 'cmd:new' }]);
      side(); return;
    }
    bot('Hi Shaheen — I\'m <b>Floppy</b>, your ITSM builder. Tell me what to build and I\'ll plan it, show you every step live, and only build after you approve. Pick one or just type:', CHIPS.map(function (c) { return { t: c[0], v: 'type:' + c[1] }; }));
    bot('<span class="bs-help">You can also ask about your data — e.g. <i>"check my assigned incidents"</i>. <a data-help="1">How the builder works →</a></span>');
    side();
  };

  /* ------------------------------------------------------------------ chat primitives */
  function body() { return Q('#bsBody'); }
  function scroll() { var b = body(); if (b) b.scrollTop = b.scrollHeight; }
  function msg(cls, avatar, html) {
    var b = body(); if (!b) return null;
    var d = document.createElement('div'); d.className = 'msg ' + cls;
    d.innerHTML = '<div class="mi">' + avatar + '</div><div class="bub" style="max-width:100%;min-width:0">' + html + '</div>';
    b.appendChild(d); scroll(); return d.querySelector('.bub');
  }
  function bot(html, chips) {
    var bub = msg('b', '✦', html + (chips ? '<div class="chip-row">' + chips.map(function (c) { return '<button class="chip" data-v="' + E(c.v) + '" title="' + E(c.h || '') + '">' + E(c.t) + '</button>'; }).join('') + '</div>' : ''));
    if (bub && chips) QA('[data-v]', bub).forEach(function (x) { x.onclick = function () { QA('[data-v]', bub).forEach(function (y) { y.disabled = true; y.style.opacity = y === x ? '1' : '.45'; }); onChip(x.dataset.v, x.textContent); }; });
    if (bub) QA('[data-help]', bub).forEach(function (x) { x.onclick = showHelp; });
    return bub;
  }
  function user(t) { msg('u', 'SA', E(t)); }
  function card(html, cls) {
    var b = body(); if (!b) return null;
    var d = document.createElement('div'); d.className = 'bs-card ' + (cls || ''); d.innerHTML = html;
    b.appendChild(d); scroll(); return d;
  }
  function status(t, right) {
    var s = Q('#bsStatus'); if (!s) return;
    if (!t) { s.classList.remove('on'); return; }
    s.classList.add('on'); Q('#bsStatusT').textContent = t; Q('#bsStatusR').textContent = right || '';
  }
  function showHelp() {
    bot('<b>How the builder works</b><ol style="margin:6px 0 0 18px;padding:0">' +
      '<li>Describe it — or click a starter.</li><li>Floppy creates a container, then asks 4 questions. Loose answers are fine.</li>' +
      '<li>You get a plan + flow diagram. <b>Approve</b> or <b>Suggest adjustments</b>. Nothing is built before you approve.</li>' +
      '<li>Every step runs live: docs research, reading your structure, a worker agent, self-fixes, review.</li>' +
      '<li>Code and scripts stop for <b>Approve / Reject</b>. Approved scripts are locked — change them only by asking Floppy.</li>' +
      '<li>A checkpoint after each step: <b>Review</b> the change set or <b>Restore</b> (undo).</li>' +
      '<li>Testing uses dedicated test data only, then it\'s cleaned up. You get a full report.</li></ol>' +
      '<div class="bs-help">The <b>Agents</b> tab shows each agent\'s live performance: tools used, time, self-fixes and cost.</div>');
  }

  /* ------------------------------------------------------------------ input routing */
  function onChip(v, label) {
    if (v.indexOf('type:') === 0) { user(label); return start(v.slice(5)); }
    if (v.indexOf('ans:') === 0) { user(v.slice(4)); return answer(v.slice(4)); }
    if (v.indexOf('wait:') === 0) { var k = v.split(':')[1], val = v.split(':').slice(2).join(':'); user(label); if (waiters[k]) { var w = waiters[k]; delete waiters[k]; w(val); } return; }
    if (v.indexOf('cmd:') === 0) { user(label); return command(v.slice(4)); }
  }
  function onText(t) {
    user(t);
    var low = t.toLowerCase();
    if (B.phase === 'clarify') return answer(t, true);
    if (B.phase === 'plan') return suggest(t);
    if (B.phase === 'run') { bot('I\'m mid-build — I\'ve noted that and will raise it at the next checkpoint. You can also use <b>Restore</b> on any checkpoint.'); B.notes.push(t); return; }
    if (/^(show|check|list|how many|what|which|find|count)\b/.test(low) && /(incident|change|request|problem|task|ticket|assigned)/.test(low)) return dataQuestion(t);
    if (/^(help|how)/.test(low)) return showHelp();
    var f = null;
    Object.keys(FLOWS).forEach(function (k) { if (low.indexOf(k) >= 0 || low.indexOf(FLOWS[k].noun) >= 0) f = k; });
    if (!f) {
      if (/integrat|connect|webhook|api\b|sync/.test(low)) f = 'integration';
      else if (/detect|failure|correlat|app\b|application/.test(low)) f = 'app';
      else if (/report/.test(low)) f = 'report';
      else if (/notif|email|alert/.test(low)) f = 'notification';
      else if (/role|access|permission/.test(low)) f = 'role';
      else if (/flow|workflow|orchestr|escalat/.test(low)) f = 'flow';
      else if (/catalog|request form|record producer/.test(low)) f = 'catalog item';
      else f = 'dashboard';
    }
    start(f, t);
  }
  function command(c) {
    if (c === 'new') { B = null; return wireStudio(); }
    if (c === 'open') return openBuilt();
    if (c === 'stay') { if (B) clearTimeout(B.autoOpen); return bot('OK — staying here. Use “Open now” whenever you\'re ready.', [{ t: 'Open ' + B.name, v: 'cmd:open' }]); }
    if (c === 'rerun') { B.phase = 'plan'; return approve(); }
    if (c === 'results') { tab = 'results'; return side(); }
    if (c === 'changes') { tab = 'changes'; return side(); }
    if (c === 'agents') { tab = 'agents'; return side(); }
    if (c.indexOf('resume:') === 0) return run(+c.split(':')[1]);
  }

  /* ------------------------------------------------------------------ 1. container + 2. clarify */
  function start(type, raw) {
    token++; var keep = B; B = fresh(); B.type = type; B.phase = 'clarify'; B.raw = raw || '';
    if (keep && keep.cps.length) say('Previous build kept in history');
    var main = agent('Floppy', 'Main agent · plans, reviews, deploys'); main.status = 'Clarifying';
    var fl = FLOWS[type];
    var c = card('<h5>📦 Creating app container <span class="r">step 0</span></h5><ul class="bs-tools"><li><span class="bs-ic run"></span>Reserving a scope for this ' + fl.noun + '…</li></ul>');
    tool(main, 0.0004);
    setTimeout(function () {
      if (!c) return;
      c.querySelector('.bs-tools').innerHTML = '<li><span class="bs-ic ok">✓</span>Container ready — nothing is built inside it until you approve the plan.</li>';
      // Use what the request already says: answer those questions now and only ask the rest.
      var pre = prefill(B.raw, fl.qs);
      pre.forEach(function (v, i) { if (v) B.ans[i] = v; });
      while (B.qi < 4 && B.ans[B.qi]) B.qi++;
      var got = fl.qs.map(function (q, i) { return pre[i] ? '<b>' + E(q.k) + '</b>: ' + E(pre[i]) : ''; }).filter(Boolean);
      var left = fl.qs.filter(function (q, i) { return !pre[i]; }).length;
      bot('A <b>' + fl.noun + '</b> — nice. ' + (got.length ? 'From your request I already have ' + got.join(', ') + '. ' : '') +
        (left ? 'I\'ll ask <b>' + left + ' quick question' + (left > 1 ? 's' : '') + '</b> so I build the right thing. Loose answers are fine; type in your own words if none fit.' : 'That covers all 4 questions, so here\'s the plan.'));
      if (B.qi < 4) { ask(); side(); } else { side(); setTimeout(plan, 300 * speed); }
    }, 500 * speed);
    side();
  }
  function ask() {
    var q = FLOWS[B.type].qs[B.qi];
    bot('<b>' + (B.qi + 1) + ' of 4.</b> ' + E(q.q), q.o.map(function (o) { return { t: o, v: 'ans:' + o }; }));
  }
  // An option counts as already answered when its key words appear in the request
  // ("dashboard of open incidents by priority" -> Shows: Open incidents…, Grouped by: Priority).
  function prefill(raw, qs) {
    var low = ' ' + String(raw || '').toLowerCase().replace(/[^a-z0-9& ]+/g, ' ') + ' ';
    var used = {};
    return qs.map(function (q) {
      var hit = null;
      (q.o || []).forEach(function (o) {
        if (hit) return;
        var core = o.toLowerCase().split(/\s*[&(—-]\s*/)[0].replace(/[^a-z0-9 ]+/g, ' ').trim();
        if (!core || core.length < 4 || used[core]) return;
        if (low.indexOf(' ' + core + ' ') > -1 || (core.split(' ').length === 1 && low.indexOf(' by ' + core + ' ') > -1)) { hit = o; used[core] = 1; }
      });
      return hit;
    });
  }
  function answer(v, free) {
    if (B.phase !== 'clarify') return;
    var q = FLOWS[B.type].qs[B.qi];
    if (free) bot('Got it — I\'ll treat that as <b>' + E(q.k.toLowerCase()) + ': ' + E(v) + '</b> and fill in sensible defaults around it.');
    B.ans[B.qi] = v; B.qi++; side();
    if (B.qi < 4) setTimeout(ask, 200 * speed);
    else setTimeout(plan, 300 * speed);
  }

  /* ------------------------------------------------------------------ 3. plan + approval */
  function planSteps() {
    var n = B.name;
    return [
      { t: 'Research platform docs & read existing structure', d: 'Look up how this is done here, then read the current tables and settings' },
      { t: 'Build ' + n + ' (worker agent)', d: 'Create every item in the change set; fix errors until clean' },
      { t: 'Review, check against real data & approve code', d: 'Main agent re-reads the work; you approve any code before it runs' },
      { t: 'Build & install', d: 'Install everything in one step as a new version' },
      { t: 'Test on dedicated test data & report', d: 'Visible test plan, cleanup, then a full report' }
    ];
  }
  function diagram(nodes) {
    var w = 150, gap = 26, h = 46, W = nodes.length * w + (nodes.length - 1) * gap;
    var s = '<svg class="bs-diag" viewBox="0 0 ' + W + ' ' + (h + 8) + '" role="img" aria-label="Flow diagram">';
    nodes.forEach(function (n, i) {
      var x = i * (w + gap);
      s += '<rect x="' + x + '" y="4" width="' + w + '" height="' + h + '" rx="10" fill="var(--teal-soft)" stroke="var(--teal)" stroke-width="1.2"/>';
      s += '<text x="' + (x + w / 2) + '" y="' + (4 + h / 2 + 4) + '" text-anchor="middle" font-size="12" font-weight="700" fill="var(--fg)">' + E(String(n).slice(0, 22)) + '</text>';
      if (i < nodes.length - 1) s += '<path d="M' + (x + w + 3) + ' ' + (4 + h / 2) + ' h' + (gap - 8) + '" stroke="var(--muted)" stroke-width="1.6" marker-end="url(#bsa)"/>';
    });
    return s + '<defs><marker id="bsa" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="var(--muted)"/></marker></defs></svg>';
  }
  function plan() {
    B.phase = 'plan'; B.name = buildName(B.type, B.ans); B.plan = planSteps(); B.items = items(B.type, B.ans);
    B.agents[0].status = 'Waiting for approval';
    status('');
    bot('Here\'s my plan for <b>' + E(B.name) + '</b>. Nothing changes until you approve.');
    var c = card('', 'bs-plan'); B.planCard = c; drawPlan(); side();
  }
  function drawPlan() {
    var c = B.planCard; if (!c) return;
    var st = B.phase === 'plan' ? 'Waiting for approval' : (B.phase === 'run' ? 'Building' : (B.phase === 'done' ? 'Complete' : cap(B.phase)));
    c.innerHTML = '<h5>🗺️ Plan — ' + E(B.name) + ' <span class="r">' + B.done + '/' + B.plan.length + ' · ' + st + '</span></h5>' +
      diagram(flowNodes(B.type, B.ans)) +
      '<ul class="bs-steps">' + B.plan.map(function (p, i) {
        var cls = i < B.done ? 'ok' : (B.phase === 'run' && i === B.done ? 'run' : '');
        return '<li><span class="bs-ic ' + cls + '">' + (i < B.done ? '✓' : (cls ? '' : i + 1)) + '</span><div><b>' + E(p.t) + '</b><div style="color:var(--muted);font-size:12px">' + E(p.d) + '</div></div></li>';
      }).join('') + '</ul>' +
      (B.notes.length ? '<div class="bs-help">Your adjustments: ' + B.notes.map(E).join(' · ') + '</div>' : '') +
      (B.phase === 'plan' ? '<div class="bs-row"><button class="btn teal" data-a="approve" title="Start the build. Code still stops for your approval later.">Approve plan</button><span style="font-size:12px;color:var(--muted)">Creates ' + B.items.length + ' items · est. cost ' + money(0.006 + B.items.length * 0.0012) + '</span></div>' +
        '<div class="bs-sugg"><input placeholder="Suggest adjustments… e.g. \'also check related CIs\'" title="Floppy updates the plan and waits for approval again"><button class="btn ghost" data-a="sugg">Suggest</button></div>' : '');
    var ab = c.querySelector('[data-a=approve]'); if (ab) ab.onclick = function () { user('Approve plan'); approve(); };
    var sb = c.querySelector('[data-a=sugg]'); if (sb) sb.onclick = function () { var i = c.querySelector('.bs-sugg input'); var t = (i.value || '').trim(); if (t) { user(t); suggest(t); } };
  }
  function suggest(t) {
    B.notes.push(t); drawPlan();
    bot('Updated the plan with: <b>' + E(t) + '</b>. It stays waiting for your approval.');
  }
  function approve() {
    if (B.phase !== 'plan') return;
    B.phase = 'run'; B.started = Date.now(); B.ver++;
    B.agents[0].status = 'Running'; B.agents[0].started = Date.now();
    drawPlan(); tab = 'agents'; side();
    bot('Approved ✓ Starting now. Watch each step below — the <b>Agents</b> tab shows live performance.');
    run(0);
  }

  /* ------------------------------------------------------------------ 4. live run */
  function tool(a, cost, err) {
    a.tools++; B.tools++; var c = cost || 0.0006; a.cost += c; B.cost += c;
    a.log.push(err ? -1 : (200 + Math.round(Math.random() * 900)));
  }
  async function act(list, a, label, detail, opts) {
    opts = opts || {};
    var li = document.createElement('li');
    li.innerHTML = '<span class="bs-ic run"></span><span>' + label + (detail ? ' <span style="color:var(--muted)">— ' + detail + '</span>' : '') + '</span><small></small>';
    list.appendChild(li); scroll();
    var t0 = Date.now();
    await sleep((opts.ms || 650) * speed);
    var ic = li.querySelector('.bs-ic');
    if (opts.err) { ic.className = 'bs-ic err'; ic.textContent = '!'; tool(a, 0.0008, true); }
    else { ic.className = 'bs-ic ok'; ic.textContent = '✓'; tool(a, opts.cost); }
    li.querySelector('small').textContent = fmtT(Date.now() - t0 + 1);
    a.ms = Date.now() - (a.started || B.started);
    if (tab === 'agents') side();
    return li;
  }
  function stepCard(i, title) {
    var c = card('<h5 class="bs-coll">Step ' + (i + 1) + ' of ' + B.plan.length + ' — ' + E(title) + ' <span class="r">running</span></h5><ul class="bs-tools"></ul>');
    c.querySelector('h5').onclick = function () { c.classList.toggle('shut'); };
    return c;
  }
  function finishStep(i, c) {
    c.querySelector('h5 .r').textContent = 'done';
    c.classList.add('shut');
    B.done = i + 1; B.agents[0].steps++; drawPlan();
    checkpoint(i);
  }
  function checkpoint(i) {
    var snap = B.changes.map(function (x) { return Object.assign({}, x); });
    var cp = { n: B.cps.length + 1, after: i, snap: snap, at: new Date() };
    B.cps.push(cp);
    var d = document.createElement('div'); d.className = 'bs-cp';
    d.innerHTML = '🏁 <b>Checkpoint ' + cp.n + '</b> after step ' + (i + 1) + ' · ' + snap.filter(function (x) { return !x.gone; }).length + ' items' +
      '<span style="margin-left:auto"></span><button class="chip" data-r="1" title="See exactly what changed up to here">Review</button><button class="chip" data-x="1" title="Undo everything after this checkpoint">Restore</button>';
    d.querySelector('[data-r]').onclick = function () { tab = 'changes'; B.reviewCp = cp.n; side(); };
    d.querySelector('[data-x]').onclick = function () { restore(cp); };
    body().appendChild(d); scroll(); side();
  }
  function restore(cp) {
    token++; status('');
    B.changes = cp.snap.map(function (x) { return Object.assign({}, x); });
    B.done = cp.after + 1; B.phase = 'paused'; B.cps = B.cps.slice(0, cp.n);
    B.agents.forEach(function (a) { a.status = a.status === 'Done' ? 'Done' : 'Stopped'; });
    drawPlan(); side();
    bot('Restored to <b>checkpoint ' + cp.n + '</b> — everything after step ' + (cp.after + 1) + ' was undone.' + (B.done < B.plan.length ? ' Want me to continue from step ' + (B.done + 1) + '?' : ''),
      B.done < B.plan.length ? [{ t: 'Continue from step ' + (B.done + 1), v: 'cmd:resume:' + B.done }, { t: 'Review change set', v: 'cmd:changes' }] : [{ t: 'Review change set', v: 'cmd:changes' }]);
  }
  function gate(key, html, chips) {
    var t0 = Date.now();
    var c = card(html, 'bs-gate');
    var row = document.createElement('div'); row.className = 'bs-row';
    chips.forEach(function (ch) {
      var b = document.createElement('button'); b.className = ch.primary ? 'btn teal' : 'btn ghost'; b.textContent = ch.t; b.title = ch.h || '';
      b.onclick = function () { QA('button', row).forEach(function (x) { x.disabled = true; x.style.opacity = x === b ? '1' : '.4'; }); user(ch.t); if (waiters[key]) { var w = waiters[key]; delete waiters[key]; w(ch.v); } };
      row.appendChild(b);
    });
    c.appendChild(row); scroll();
    B.agents.forEach(function (a) { if (a.status === 'Running') a.status = 'Waiting for you'; });
    status('Waiting for your approval…'); side();
    return new Promise(function (res) { waiters[key] = function (v) { B.waitMs += Date.now() - t0; B.agents.forEach(function (a) { if (a.status === 'Waiting for you') a.status = 'Running'; }); res(v); }; });
  }
  function addItem(it, state) {
    var ex = B.changes.find(function (x) { return x.name === it.name && x.type === it.type; });
    if (ex) { ex.state = 'Changed'; ex.v = B.ver; }
    else B.changes.push(Object.assign({ state: state || 'New', v: B.ver }, it));
    if (tab === 'changes') side();
  }

  var PHRASES = ['Connecting the dots…', 'Reading the fine print…', 'Lining things up…', 'Checking my work…', 'Wiring it together…', 'Double-checking the data…'];

  async function run(from) {
    var my = ++token; B.phase = 'run'; drawPlan();
    var alive = function () { return my === token && view === 'studio'; };
    var main = B.agents[0];
    main.status = 'Running'; if (!main.started) main.started = Date.now();
    var it = B.items, a = B.ans, fl = FLOWS[B.type];
    try {
      for (var i = from; i < B.plan.length; i++) {
        if (!alive()) return;
        var p = B.plan[i]; bot('<b>Step ' + (i + 1) + ' — ' + E(p.t) + '</b>'); status(PHRASES[i % PHRASES.length], (i + 1) + '/' + B.plan.length);
        var c = stepCard(i, p.t), L = c.querySelector('.bs-tools');

        if (i === 0) {
          await act(L, main, 'Searched docs', '"' + fl.noun + ' best practice"'); if (!alive()) return;
          await act(L, main, 'Searched docs', '"numbering and access on new tables"'); if (!alive()) return;
          await act(L, main, 'Explained doc', 'how ' + fl.noun + 's are installed and versioned'); if (!alive()) return;
          await act(L, main, 'Read structure', 'app file tree (' + (8 + it.length) + ' files)'); if (!alive()) return;
          await act(L, main, 'Read structure', 'app entry file + app config'); if (!alive()) return;
          await act(L, main, 'Read data', 'incidents, changes and CMDB field names'); if (!alive()) return;
        }

        if (i === 1) {
          var wk = B.agents.find(function (x) { return x.role.indexOf('Worker') === 0; }) || agent(B.name + ' Implementation', 'Worker agent · writes the files');
          wk.status = 'Running'; wk.started = wk.started || Date.now();
          await act(L, main, 'Handed build to worker', 'with docs + structure context (saves re-reading)'); if (!alive()) return;
          var w = card('<h5 class="bs-coll">🤖 ' + E(wk.name) + ' <span class="r" data-wc>Running · 0 tools</span></h5><ul class="bs-tools"></ul>', 'bs-worker');
          w.querySelector('h5').onclick = function () { w.classList.toggle('shut'); };
          var WL = w.querySelector('.bs-tools'), wc = w.querySelector('[data-wc]');
          var upd = function () { wc.textContent = (wk.status === 'Done' ? 'Done' : 'Running') + ' · ' + wk.tools + ' tools'; };
          for (var k = 0; k < it.length; k++) {
            await act(WL, wk, 'Created ' + it[k].type.toLowerCase(), E(it[k].name), { ms: 520 }); addItem(it[k]); upd(); if (!alive()) return;
          }
          await act(WL, wk, 'Build', 'compiling ' + it.length + ' items', { err: true, ms: 700 }); upd(); if (!alive()) return;
          WL.lastChild.querySelector('span:nth-child(2)').innerHTML += ' <span class="bs-fail">1 error</span> — a script used a format this platform doesn\'t accept';
          await act(WL, wk, 'Self-fix', 'rewrote it in a compatible format (small targeted edit)'); wk.fixes++; B.fixes++; upd(); if (!alive()) return;
          await act(WL, wk, 'Rebuild', '0 errors'); upd(); if (!alive()) return;
          await act(WL, wk, 'Handed back', 'deploy is the main agent\'s job — not done by worker'); wk.status = 'Done'; wk.steps++; upd(); side(); if (!alive()) return;
          w.classList.add('shut');
        }

        if (i === 2) {
          await act(L, main, 'Reviewed worker files', it.length + ' items re-read'); if (!alive()) return;
          await act(L, main, 'Live data check', 'ran a read-only query on real records'); if (!alive()) return;
          bot('🔎 Found something: <b>status is stored as a code</b> ("resolved"), not the label ("Resolved"). I\'m correcting the logic with a small targeted edit.');
          await act(L, main, 'Targeted edit', 'compare status codes, not labels'); B.fixes++; main.fixes++; if (!alive()) return;
          var codeItem = it.find(function (x) { return x.code; });
          if (codeItem) addItem(Object.assign({}, codeItem), 'Changed');
          if (B.type === 'app' || B.type === 'integration' || B.notes.length) {
            var extra = B.type === 'app' ? 'also check <b>related / dependent CIs</b>, not just the same CI' : (B.type === 'integration' ? 'add a <b>retry job</b> so failed sends aren\'t lost' : 'apply your note: <b>' + E(B.notes[B.notes.length - 1]) + '</b>');
            var sv = await gate('scope', '<h5>⚠️ Scope check</h5>I\'d like to go slightly beyond the approved plan: ' + extra + '. OK to include it?',
              [{ t: 'Yes, include it', v: 'yes', primary: true }, { t: 'No, stick to the plan', v: 'no' }]);
            if (!alive()) return;
            status(PHRASES[2], (i + 1) + '/' + B.plan.length);
            B.deviation = sv === 'yes' ? extra.replace(/<[^>]+>/g, '') : null;
            await act(L, main, sv === 'yes' ? 'Added to plan' : 'Kept to plan', sv === 'yes' ? 'noted as a deviation in the report' : 'no extra work'); if (!alive()) return;
          }
          if (codeItem) {
            var gv = await gate('code', '<h5>🔒 Approve code before it runs</h5><div style="font-size:12.5px"><b>' + E(codeItem.type) + ':</b> ' + E(codeItem.name) + '<br><b>Scope:</b> ' + E(B.name) + ' only · <b>Purpose:</b> ' + E(codeItem.purpose) + '</div>' +
              '<div class="bs-pre">' + E(codeItem.code) + '</div><div class="bs-help">Once approved, this script is <b>locked read-only</b> — no one hand-edits it. To change it, ask Floppy; that creates a new version for approval. Logged for audit.</div>',
              [{ t: 'Approve', v: 'ok', primary: true, h: 'Run and lock this code' }, { t: 'Reject', v: 'no', h: 'Floppy stops and asks what to change' }]);
            if (!alive()) return;
            if (gv === 'no') {
              B.phase = 'paused'; main.status = 'Stopped'; status(''); drawPlan(); side();
              bot('Rejected — nothing was installed. Tell me what to change in the code (e.g. "use a 12-hour window") and I\'ll revise it for approval.', [{ t: 'Start over', v: 'cmd:new' }]);
              B.phase = 'plan'; drawPlan(); return;
            }
            B.locked = codeItem.name;
            await act(L, main, 'Approval logged', 'Shaheen Arif · ' + new Date().toLocaleTimeString() + ' · v' + B.ver); if (!alive()) return;
          }
        }

        if (i === 3) {
          await act(L, main, 'Build & Install', 'v' + B.ver + ' — ' + B.changes.length + ' items in one step', { ms: 1100 }); if (!alive()) return;
          await act(L, main, 'Saved change set', '"v' + B.ver + ' — ' + B.name + '"'); if (!alive()) return;
        }

        if (i === 4) {
          var R = [];
          bot('Test plan: <b>1)</b> create dedicated test records (tagged TEST) <b>2)</b> run 3 different cases <b>3)</b> poll for results — no fixed waits <b>4)</b> verify numbers are unique <b>5)</b> clean up test data.');
          await act(L, main, 'Created test data', '3 records tagged TEST · real records untouched'); if (!alive()) return;
          var cases = testCases(B.type, a);
          for (var t = 0; t < cases.length; t++) {
            await act(L, main, 'Case ' + (t + 1), cases[t][0]); if (!alive()) return;
            await act(L, main, 'Polling for result', 'found on attempt ' + (t + 2) + ' of 5', { ms: 450 }); if (!alive()) return;
            R.push(cases[t]);
          }
          await act(L, main, 'Verified', 'record numbers unique, reasons written'); if (!alive()) return;
          await act(L, main, 'Cleaned up', '3 TEST records removed'); if (!alive()) return;
          B.results = { title: 'Test results — ' + B.name, cols: ['Case', 'Input', 'Expected', 'Actual', 'Result'], rows: R.map(function (r, j) { return [String(j + 1), r[0], r[1], r[2], r[1] === r[2] ? 'PASS' : 'FAIL']; }) };
          bot('All 3 cases passed with <b>different</b> outcomes (so the test actually proves something). Full table is in the <b>Results</b> tab.', [{ t: 'Open results', v: 'cmd:results' }]);
        }

        finishStep(i, c);
        await sleep(250 * speed);
      }
      if (!alive()) return;
      B.phase = 'done'; main.status = 'Done'; status(''); drawPlan(); report(); side();
      register();
      bot('Opening <b>' + E(B.name) + '</b> for you in 3 seconds… <span class="bs-help">(your build report stays here — use “Back to Studio”)</span>', [{ t: 'Open now', v: 'cmd:open' }, { t: 'Stay here', v: 'cmd:stay' }]);
      B.autoOpen = setTimeout(function () { if (alive()) openBuilt(); }, 3000 * Math.max(speed, 0.5));
    } catch (e) { console.warn('studio run', e); status(''); }
  }

  /* ------------------------------------------------------------------ 7. register + auto-open the new item */
  var TARGET = { dashboard: 'dashboards', 'catalog item': 'catalog', report: 'reports', notification: 'notifications', flow: 'flow', role: 'roles', integration: 'integrations', app: 'failure' };
  function register() {
    var a = B.ans;
    try {
      if (B.type === 'catalog item' && typeof CATALOG !== 'undefined' && !CATALOG.some(function (c) { return c[1] === a[0]; }))
        CATALOG.push(['🆕', a[0], 'Built by Floppy · ' + a[2] + ' · creates a ' + a[1]]);
      if (B.type === 'notification' && typeof NOTIF !== 'undefined')
        NOTIF.push([a[1], a[2], a[3], 1]);
      if (B.type === 'integration' && typeof CONNECTORS !== 'undefined') {
        if (!CONN_STATE) CONN_STATE = CONNECTORS.map(function (c) { return c[4]; });
        var i = CONNECTORS.findIndex(function (c) { return c[1].toLowerCase() === String(a[0]).toLowerCase(); });
        if (i >= 0) CONN_STATE[i] = 1;
      }
    } catch (e) { console.warn('register', e); }
  }
  function openBuilt() {
    if (!B || B.phase !== 'done') return;
    clearTimeout(B.autoOpen); B.opened = true;
    var target = TARGET[B.type] || 'dashboards', name = B.name, a = B.ans;
    var find = B.type === 'catalog item' ? a[0] : B.type === 'notification' ? a[1] : B.type === 'integration' ? a[0] : null;
    go(target);
    setTimeout(function () {
      var hit = null;
      if (find) hit = QA('.canvas *').filter(function (el) { return el.children.length < 4 && (el.innerText || '').trim().indexOf(find) === 0; }).map(function (el) { return el.closest('.cat,tr,.conn,.card,div[class]') || el; })[0];
      if (hit) { hit.style.outline = '3px solid var(--teal)'; hit.style.outlineOffset = '3px'; hit.style.borderRadius = '12px'; hit.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      var bar = document.createElement('div');
      bar.className = 'bs-cp'; bar.id = 'bsBack';
      bar.style.cssText = 'position:sticky;top:0;z-index:5;background:var(--surface);margin-bottom:14px;border-style:solid;border-color:var(--teal)';
      bar.innerHTML = '✦ <b>Just built by Floppy:</b> ' + E(name) + ' (v' + B.ver + ')' + (hit ? ' — highlighted below' : ' — preview of where it lives') +
        '<span style="margin-left:auto"></span><button class="chip" title="Return to the build report, change set and agent performance">← Back to Studio</button>';
      bar.querySelector('button').onclick = function () { go('studio'); };
      var cv = Q('.canvas'); if (cv) cv.insertBefore(bar, cv.firstChild);
      say('Opened ' + name);
    }, 120);
  }
  function testCases(type, a) {
    if (type === 'app') return [['Change completed 1h ago, same CI', 'Detect · score ~96 · High', 'Detect · score ~96 · High'], ['Change completed 12h ago, related CI', 'Detect · score ~50 · Medium', 'Detect · score ~50 · Medium'], ['Change completed 30h ago (outside 24h)', 'No detection', 'No detection']];
    if (type === 'integration') return [['P1 incident created', 'Sent to ' + a[0], 'Sent to ' + a[0]], [a[0] + ' returns 500', 'Retried, then sent', 'Retried, then sent'], ['Invalid credentials', 'Logged + health widget red', 'Logged + health widget red']];
    if (type === 'role') return [['User in group', 'Can read ' + a[2], 'Can read ' + a[2]], ['User not in group', 'Denied', 'Denied'], ['Approve action', a[3] === 'Yes' ? 'Allowed' : 'Denied', a[3] === 'Yes' ? 'Allowed' : 'Denied']];
    if (type === 'catalog item') return [['Submit ' + a[0], a[1] + ' created', a[1] + ' created'], ['Needs approval', a[2], a[2]], ['User outside visibility', 'Item hidden', 'Item hidden']];
    if (type === 'notification') return [[a[1], 'Sent via ' + a[3], 'Sent via ' + a[3]], ['Unrelated event', 'Not sent', 'Not sent'], ['No recipients', 'Logged, not sent', 'Logged, not sent']];
    return [['3 TEST records in period', 'Counted 3', 'Counted 3'], ['1 TEST record outside period', 'Excluded', 'Excluded'], ['Grouping by ' + (a[1] || 'field'), '3 groups', '3 groups']];
  }

  /* ------------------------------------------------------------------ 6. report */
  function report() {
    var live = B.changes.filter(function (x) { return !x.gone; });
    var steps = howItWorks(B.type, B.ans);
    var c = card('<h5>✅ Deployed and live — ' + E(B.name) + ' <span class="r">v' + B.ver + ' · ' + fmtT(Date.now() - B.started) + ' · ' + money(B.cost) + '</span></h5>' +
      '<div style="font-weight:800;margin-top:6px">1. Architecture</div>' + diagram(flowNodes(B.type, B.ans)) +
      '<div style="font-weight:800;margin-top:6px">2. What\'s installed</div><table class="bs-tbl"><tr><th>Component</th><th>Name</th><th>Purpose</th></tr>' +
      live.map(function (x) { return '<tr><td>' + E(x.type) + '</td><td>' + E(x.name) + (B.locked === x.name ? ' 🔒' : '') + '</td><td>' + E(x.purpose) + '</td></tr>'; }).join('') + '</table>' +
      '<div style="font-weight:800;margin-top:10px">3. How it works</div><ol style="margin:4px 0 0 18px;padding:0">' + steps.map(function (s) { return '<li>' + E(s) + '</li>'; }).join('') + '</ol>' +
      '<div style="font-weight:800;margin-top:10px">What was validated</div><ul class="bs-steps">' +
      ['Built with 0 errors (1 self-fixed)', 'Logic checked against real data (status codes)', 'Code approved and locked', '3 test cases with different outcomes passed', 'Record numbers unique', 'Test data cleaned up'].map(function (v) { return '<li><span class="bs-ic ok">✓</span>' + v + '</li>'; }).join('') + '</ul>' +
      (B.deviation ? '<div class="bs-help"><b>Deviation from your request:</b> ' + E(B.deviation) + ' (you approved it at the scope check).</div>' : '') +
      '<div class="bs-help"><b>Not done:</b> no real records were changed; live notifications go out only once you switch it on in Notifications &amp; Email.</div>');
    bot('What next?', [{ t: '1. Review the change set', v: 'cmd:changes' }, { t: '2. See agent performance', v: 'cmd:agents' }, { t: '3. Re-run the tests', v: 'cmd:rerun' }, { t: '4. Build something else', v: 'cmd:new' }]);
    say('✓ ' + B.name + ' installed · v' + B.ver);
    return c;
  }
  function howItWorks(type, a) {
    switch (type) {
      case 'app': return ['A new incident is saved.', 'Floppy looks for changes completed in the last 24 hours on the same CI and related CIs.', 'Each change gets a score from 0 to 100 (recency, risk, past failures).', 'Above 20, a detection record is created with a plain-language reason and severity from the score.', 'The change owner is notified; it shows on the dashboard.'];
      case 'integration': return ['An incident matches the trigger.', 'Fields are mapped to ' + a[0] + '.', 'It is sent by ' + a[2] + ' using ' + a[3] + '.', 'Failures are retried up to 5 times.', 'The health widget shows the last sync.'];
      case 'catalog item': return ['A user opens the Service Catalog and picks ' + a[0] + ' (visible to: ' + a[3] + ').', 'They answer the questions (each has help text).', a[2] + ' routes it if needed.', 'A ' + a[1] + ' is created with the platform number.', 'The requester gets a confirmation.'];
      case 'role': return ['The role ' + a[1] + ' is created.', 'It grants access to ' + a[2] + '.', 'Members of the group get it automatically.', 'Every grant and removal is logged.'];
      case 'notification': return ['The event "' + a[1] + '" happens.', 'Recipients are worked out: ' + a[2] + '.', 'The template fills in the record details and link.', 'It is sent by ' + a[3] + '.'];
      case 'flow': return ['The flow starts when: ' + a[1] + '.', 'First: ' + a[2] + '.', 'Then: ' + a[3] + '.', 'If no one responds in 15 minutes it escalates.'];
      case 'report': return ['Records for ' + a[0] + ' are collected for ' + a[2].toLowerCase() + '.', 'They are grouped by ' + a[1] + '.', 'Delivered: ' + a[3] + '.'];
      default: return ['Records for ' + a[0] + ' are collected.', 'They are grouped by ' + a[1] + ' over ' + a[2] + '.', 'The widgets show counts, trend and a top-10 list.', 'It is placed in: ' + a[3] + '.'];
    }
  }

  /* ------------------------------------------------------------------ data questions (pattern 29/32) */
  async function dataQuestion(t) {
    var low = t.toLowerCase(), set = /change/.test(low) ? 'changes' : (/request/.test(low) ? 'requests' : (/problem/.test(low) ? 'problems' : (/task/.test(low) ? 'tasks' : 'incidents')));
    var mine = /\b(my|me|assigned to me)\b/.test(low), open = /\bopen\b/.test(low) && !/closed/.test(low);
    var code = 'list("' + set + '")' + (mine ? '\n  .where("assigned_to", "=", currentUser())' : '') + (open ? '\n  .where("state", "not in", ["resolved","closed"])' : '') + '\n  .orderBy("priority")   // read-only';
    var main = B.agents[0] || agent('Floppy', 'Main agent · plans, reviews, deploys');
    var v = await gate('data', '<h5>🔎 Run this read-only query?</h5><div style="font-size:12.5px"><b>Scope:</b> ' + set + ' · <b>Purpose:</b> answer "' + E(t) + '"</div><div class="bs-pre">' + E(code) + '</div>',
      [{ t: 'Approve', v: 'ok', primary: true }, { t: 'Reject', v: 'no' }]);
    status('');
    if (v !== 'ok') return bot('OK — I didn\'t run it.');
    tool(main, 0.0005);
    var rows = ((typeof SETS === 'object' && SETS[set]) || []).filter(function (r) {
      if (open && /^(resolved|closed)/i.test(r.st || '')) return false;
      if (mine) return /shaheen|^sa\b|s\. arif/i.test((r.who || '') + ' ' + (r.wc || ''));
      return true;
    });
    if (mine && !rows.length) {
      rows = ((SETS && SETS[set]) || []).filter(function (r) { return !/^(resolved|closed)/i.test(r.st || ''); });
      bot('No ' + set + ' are assigned to you directly. Here are the <b>' + rows.length + ' open ' + set + '</b> instead.');
    } else bot('Found <b>' + rows.length + ' ' + set + '</b>' + (rows[0] ? ' — top one: <b>' + E(rows[0].id) + '</b> "' + E(rows[0].sub || '') + '" (' + E(rows[0].st || '') + ').' : '.'));
    B.results = { title: cap(set) + ' — "' + t + '"', cols: ['ID', 'Subject', 'Priority', 'Assignee', 'SLA', 'Status'], rows: rows.map(function (r) { return [r.id, r.sub, (typeof PRI === 'object' && PRI[r.pri]) || r.pri, r.who, r.sla, r.st]; }) };
    tab = 'results'; side();
    bot('Next?', [{ t: '1. Include closed ones', v: 'cmd:results' }, { t: '2. Build a dashboard of this', v: 'type:dashboard' }]);
  }

  /* ------------------------------------------------------------------ right panel */
  function side() {
    var tabs = Q('#bsTabs'), pane = Q('#bsPane'); if (!tabs || !pane) return;
    var live = B.changes.filter(function (x) { return !x.gone; }).length;
    var T = [['plan', 'Plan'], ['agents', 'Agents', B.agents.length], ['changes', 'Change set', live], ['results', 'Results', B.results ? B.results.rows.length : 0]];
    tabs.innerHTML = T.map(function (t) { return '<button data-t="' + t[0] + '" class="' + (tab === t[0] ? 'on' : '') + '">' + t[1] + (t[2] ? '<span class="n">' + t[2] + '</span>' : '') + '</button>'; }).join('');
    QA('button', tabs).forEach(function (b) { b.onclick = function () { tab = b.dataset.t; side(); }; });
    pane.innerHTML = tab === 'plan' ? panePlan() : tab === 'agents' ? paneAgents() : tab === 'changes' ? paneChanges() : paneResults();
    var f = Q('#bsFilter'); if (f) { f.oninput = function () { B.filter = f.value; var pos = f.selectionStart; side(); var g = Q('#bsFilter'); g.focus(); g.setSelectionRange(pos, pos); }; }
    QA('[data-help]', pane).forEach(function (x) { x.onclick = showHelp; });
  }
  function panePlan() {
    if (!B.type) return '<div style="color:var(--muted);font-size:13px">Pick what to build — the spec, plan and progress show here.</div><div class="bs-help" style="margin-top:12px"><a data-help="1">How the builder works →</a></div>';
    var fl = FLOWS[B.type], pct = B.plan.length ? Math.round(100 * B.done / B.plan.length) : 0;
    return '<div class="bs-kv"><b>Type</b><span>' + cap(fl.noun) + '</span></div>' +
      fl.qs.map(function (q, i) { return '<div class="bs-kv"><b>' + E(q.k) + '</b><span>' + (B.ans[i] ? E(B.ans[i]) : '…') + '</span></div>'; }).join('') +
      '<div class="bs-kv"><b>Data</b><span>ITSM records</span></div>' +
      (B.plan.length ? '<div style="margin-top:14px;font-weight:800;font-size:13px">Progress · ' + B.done + '/' + B.plan.length + '</div><div class="bs-bar"><i style="width:' + pct + '%"></i></div>' +
        B.plan.map(function (p, i) { return '<div style="font-size:12.5px;padding:3px 0;color:' + (i < B.done ? 'var(--fg)' : 'var(--muted)') + '">' + (i < B.done ? '✓ ' : (i === B.done && B.phase === 'run' ? '◌ ' : '○ ')) + E(p.t) + '</div>'; }).join('') : '') +
      '<div class="bs-kv" style="margin-top:12px"><b>Cost so far</b><span>' + money(B.cost) + '</span></div>' +
      '<div class="bs-help">Nothing is built until you approve. Code always stops for Approve / Reject. <a data-help="1">Learn more →</a></div>';
  }
  function paneAgents() {
    if (!B.agents.length) return '<div style="color:var(--muted);font-size:13px">Agents appear here once a build starts — with live tools used, time, self-fixes and cost.</div>';
    var elapsed = B.started ? Date.now() - B.started : 0;
    var head = '<div class="bs-stats" style="margin:0 0 14px"><div><b>' + B.tools + '</b><span>tools used</span></div><div><b>' + fmtT(elapsed) + '</b><span>elapsed</span></div><div><b>' + B.fixes + '</b><span>self-fixes</span></div><div><b>' + money(B.cost) + '</b><span>cost</span></div></div>' +
      (B.waitMs ? '<div class="bs-help" style="margin:-6px 0 12px">Waited ' + fmtT(B.waitMs) + ' for your approvals (not counted as agent time).</div>' : '');
    return head + B.agents.map(function (a) {
      var run = /Running|Clarifying/.test(a.status), wait = /Waiting/.test(a.status);
      var ms = a.started ? (a.status === 'Done' ? a.ms : Date.now() - a.started) : 0;
      var avg = a.tools ? Math.round(a.log.filter(function (x) { return x > 0; }).reduce(function (s, x) { return s + x; }, 0) / Math.max(1, a.log.filter(function (x) { return x > 0; }).length)) : 0;
      var spark = a.log.slice(-40).map(function (x) { return '<i class="' + (x < 0 ? 'e' : '') + '" style="height:' + (x < 0 ? 100 : Math.max(10, Math.min(100, x / 11))) + '%"></i>'; }).join('');
      return '<div class="bs-agent"><h6><span class="bs-dot ' + (run ? 'run' : wait ? 'wait' : '') + '"></span>' + E(a.name) + '<span style="margin-left:auto;font-size:12px;color:var(--muted);font-weight:700">' + E(a.status) + '</span></h6>' +
        '<div style="font-size:12px;color:var(--muted);margin-top:2px">' + E(a.role) + '</div>' +
        '<div class="bs-stats"><div><b>' + a.tools + '</b><span>tools</span></div><div><b>' + fmtT(ms) + '</b><span>time</span></div><div><b>' + a.fixes + '</b><span>self-fixes</span></div><div><b>' + money(a.cost) + '</b><span>cost</span></div></div>' +
        (spark ? '<div class="bs-spark" title="Each bar is one tool call (height = duration, red = error that was then fixed)">' + spark + '</div><div style="font-size:11px;color:var(--muted);margin-top:4px">avg ' + avg + ' ms per tool · ' + a.steps + ' step' + (a.steps === 1 ? '' : 's') + ' done</div>' : '') + '</div>';
    }).join('') + '<div class="bs-help">Heavy multi-file work goes to a worker agent so the main chat stays clean; the main agent reviews its work before anything is installed.</div>';
  }
  function paneChanges() {
    var cp = B.reviewCp ? B.cps[B.reviewCp - 1] : null;
    var list = (cp ? cp.snap : B.changes);
    if (!list.length) return '<div style="color:var(--muted);font-size:13px">The change set fills in as the worker creates items. Every build is a named, versioned change set you can review or restore.</div>';
    var f = (B.filter || '').toLowerCase();
    var shown = list.filter(function (x) { return !f || (x.name + ' ' + x.type + ' ' + x.cat).toLowerCase().indexOf(f) >= 0; });
    var cats = {}; shown.forEach(function (x) { (cats[x.cat] = cats[x.cat] || []).push(x); });
    var desc = 'Floppy built a ' + FLOWS[B.type].noun + ' called "' + B.name + '": ' + howItWorks(B.type, B.ans).slice(0, 2).join(' ').toLowerCase();
    return '<div style="font-weight:800;font-size:14px">v' + B.ver + ' — ' + E(B.name) + '</div>' +
      '<div style="font-size:12px;color:var(--muted)">' + list.length + ' items' + (cp ? ' · viewing checkpoint ' + cp.n + ' <a style="cursor:pointer;color:var(--teal-d);font-weight:700" id="bsCur">show current</a>' : ' · current') + '</div>' +
      '<div class="bs-help" style="margin-top:8px">' + E(desc) + '</div>' +
      '<input class="bs-filter" id="bsFilter" placeholder="Filter items…" value="' + E(B.filter || '') + '" title="Filter by name, type or category">' +
      Object.keys(cats).map(function (k) {
        return '<div class="bs-grp"><span>' + E(k) + '</span><span>' + cats[k].length + '</span></div>' + cats[k].map(function (x) {
          return '<div class="bs-it"><span class="bs-badge ' + (x.state === 'Changed' ? 'chg' : '') + '">' + x.state + '</span>' + E(x.name) + (B.locked === x.name ? ' 🔒' : '') + '<span class="t">' + E(x.type) + '</span></div>';
        }).join('');
      }).join('') +
      '<div class="bs-help">🔒 = approved script, locked read-only. To change it, ask Floppy — a new version needs approval.</div>' +
      (function () { setTimeout(function () { var c = Q('#bsCur'); if (c) c.onclick = function () { B.reviewCp = null; side(); }; }, 0); return ''; })();
  }
  function paneResults() {
    var R = B.results;
    if (!R) return '<div style="color:var(--muted);font-size:13px">Wide results (test runs, data questions) open here instead of being squeezed into the chat.</div>';
    return '<div style="font-weight:800;font-size:14px;margin-bottom:6px">' + E(R.title) + '</div><div style="overflow:auto"><table class="bs-tbl"><tr>' + R.cols.map(function (c) { return '<th>' + E(c) + '</th>'; }).join('') + '</tr>' +
      R.rows.map(function (r) { return '<tr>' + r.map(function (v) { return '<td>' + (v === 'PASS' ? '<span class="bs-pass">PASS</span>' : v === 'FAIL' ? '<span class="bs-fail">FAIL</span>' : E(v == null ? '' : v)) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>';
  }

  if (typeof view !== 'undefined' && view === 'studio') render();
})();

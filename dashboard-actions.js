/* dashboard-actions.js — wires the dead controls in the ITSM Service Desk UI.
   Load AFTER the main inline script:  <script src="dashboard-actions.js"></script>
   Fixes: KPI cards (drill-down), "Last 7 days" range picker, dashboard Export,
   chart drill-downs (Incidents by priority, Change-failure detection),
   record "Resolve" button and record "⋯" menu. */
(function () {
  'use strict';
  var RANGES = [['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days']];
  var range = '7';
  var listFilter = null; // {label, test(row)}

  var CLOSED = /^(resolved|closed|cancel)/i;
  function hoursLeft(sla) {
    var m = /^(\d+):(\d+)\s*left/i.exec(sla || '');
    return m ? (+m[1]) + (+m[2]) / 60 : Infinity;
  }
  var KPI = {
    'Open Incidents': { label: 'Open incidents', test: function (r) { return !CLOSED.test(r.st); } },
    'SLA At Risk': { label: 'SLA at risk (breached or due within 2h)', test: function (r) { return !CLOSED.test(r.st) && (r.risk || hoursLeft(r.sla) <= 2); } },
    'Resolved Today': { label: 'Resolved today', test: function (r) { return CLOSED.test(r.st) && (!r.resolvedAt || Date.parse(r.resolvedAt) >= new Date().setHours(0, 0, 0, 0)); } },
    'Avg Resolution': { view: 'reports' }
  };
  var KPI_HELP = {
    'Open Incidents': 'Click to see all open incidents',
    'SLA At Risk': 'Click to see incidents that breach SLA within 2 hours',
    'Resolved Today': 'Click to see resolved incidents',
    'Avg Resolution': 'Click to open resolution-time reports'
  };

  function txt(el) { return (el && el.innerText || '').trim(); }
  function q(sel, root) { return (root || document).querySelector(sel); }
  function qa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function say(m) { try { toast(m); } catch (e) { console.log(m); } }

  /* ---------- styles ---------- */
  var css = document.createElement('style');
  css.textContent =
    '.kpi,.card.drill,.fx-row{cursor:pointer}' +
    '.kpi:hover,.card.drill:hover{box-shadow:0 0 0 2px var(--teal,#10a37f) inset}' +
    '.fx-row:hover{background:rgba(16,163,127,.08);border-radius:8px}' +
    '.fx-menu{position:fixed;z-index:9999;background:var(--surface);color:var(--fg);border:1px solid var(--border);' +
    'border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.15);padding:6px;min-width:180px;font-size:14px}' +
    '.fx-menu button{display:block;width:100%;text-align:left;background:none;border:0;padding:8px 12px;' +
    'border-radius:6px;cursor:pointer;color:inherit;font:inherit}' +
    '.fx-menu button:hover{background:rgba(16,163,127,.1)}.fx-menu button.on{font-weight:700}' +
    '.fx-menu .fx-help{padding:6px 12px;font-size:12px;opacity:.7}' +
    '.fx-filter{display:flex;gap:10px;align-items:center;margin:0 0 12px;padding:8px 12px;border-radius:8px;' +
    'background:rgba(16,163,127,.1);font-size:14px}.fx-filter a{cursor:pointer;font-weight:600}';
  document.head.appendChild(css);

  /* ---------- popup menu ---------- */
  function closeMenu() { var m = q('.fx-menu'); if (m) m.remove(); }
  function menu(anchor, items, help) {
    closeMenu();
    var m = document.createElement('div');
    m.className = 'fx-menu';
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.textContent = it.label;
      if (it.on) b.className = 'on';
      b.onclick = function (e) { e.stopPropagation(); closeMenu(); it.run(); };
      m.appendChild(b);
    });
    if (help) { var h = document.createElement('div'); h.className = 'fx-help'; h.textContent = help; m.appendChild(h); }
    document.body.appendChild(m);
    var r = anchor.getBoundingClientRect();
    m.style.top = (r.bottom + 6) + 'px';
    m.style.left = Math.max(8, Math.min(r.left, innerWidth - m.offsetWidth - 8)) + 'px';
  }
  document.addEventListener('click', function (e) { if (!e.target.closest('.fx-menu')) closeMenu(); });

  /* ---------- navigation helpers ---------- */
  function openRecord(set, id) { recSet = set; recId = id; go('record'); }
  function openFiltered(set, f) { listFilter = f; go(set); }

  function applyListFilter() {
    if (!listFilter || view !== 'incidents') { listFilter = view === 'incidents' ? listFilter : null; return; }
    var shown = 0;
    qa('tr[data-id]').forEach(function (tr) {
      var r = (SETS.incidents||INC).find(function (x) { return x.id === tr.dataset.id; });
      var ok = r && listFilter.test(r);
      tr.style.display = ok ? '' : 'none';
      if (ok) shown++;
    });
    var tbl = q('.canvas table');
    if (tbl && !q('.fx-filter')) {
      var bar = document.createElement('div');
      bar.className = 'fx-filter';
      bar.innerHTML = '<span>Filter: <b></b> · ' + shown + ' shown</span><a>Clear filter ✕</a>';
      bar.querySelector('b').textContent = listFilter.label;
      bar.querySelector('a').onclick = function () { listFilter = null; render(); };
      var wrap = tbl.closest('.card') || tbl.parentElement;
      wrap.parentElement.insertBefore(bar, wrap);
    }
  }

  /* ---------- dashboard decoration (runs after every render) ---------- */
  function decorate() {
    qa('.kpi').forEach(function (k) {
      var l = txt(q('.l', k));
      if (KPI_HELP[l]) k.title = KPI_HELP[l];
    });
    qa('.card').forEach(function (c) {
      var h = txt(q('h3', c));
      if (/^Incidents by priority/i.test(h)) { c.classList.add('drill'); c.title = 'Click to see these incidents'; }
      if (/Change-failure/i.test(h)) {
        qa('.c-h ~ div > div', c).forEach(function (row) {
          if (/INC\d+/.test(txt(row))) { row.classList.add('fx-row'); row.title = 'Click to open the incident · click the CHG number to open the change'; }
        });
      }
    });
    var rb = qa('button').find(function (b) { return /^Last \d+ days|^Today/.test(txt(b)); });
    if (rb) {
      var lab = RANGES.find(function (r) { return r[0] === range; })[1];
      rb.textContent = lab + ' ▾';
      rb.title = 'Choose the reporting period';
      var sub = qa('.canvas p, .canvas .sub').find(function (p) { return /overview/i.test(txt(p)); });
      if (sub && range !== '7') sub.textContent = sub.textContent.replace(/·.*$/, '· ' + lab);
      qa('.kpi .d').forEach(function (d) { d.textContent = d.textContent.replace(/vs (last week|previous period)/, range === '7' ? 'vs last week' : 'vs previous period'); });
    }
    var ex = qa('button').find(function (b) { return txt(b) === 'Export' && view === 'dashboard'; });
    if (ex) ex.title = 'Download this dashboard as a CSV file (opens in Excel/Sheets)';
    applyListFilter();
  }
  var _render = render;
  render = function () { var out = _render.apply(this, arguments); try { decorate(); } catch (e) { console.warn('decorate', e); } return out; };
  var _go = go;
  go = function (v) { if (v !== 'incidents') listFilter = null; var out = _go.apply(this, arguments); try { decorate(); } catch (e) { console.warn('decorate', e); } return out; };

  /* ---------- export ---------- */
  function csvCell(v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function exportDashboard() {
    var lines = [['Service Desk dashboard', RANGES.find(function (r) { return r[0] === range; })[1], new Date().toLocaleString()].map(csvCell).join(','), ''];
    lines.push('Metric,Value,Trend');
    qa('.kpi').forEach(function (k) { lines.push([txt(q('.l', k)), txt(q('.v', k)), txt(q('.d', k))].map(csvCell).join(',')); });
    lines.push('', 'ID,Subject,Priority,Assignee,SLA,Status,Caller,Service,Team,Category');
    (SETS.incidents||INC).forEach(function (r) { lines.push([r.id, r.sub, PRI[r.pri] || r.pri, r.who, r.sla, r.st, r.caller, r.svc, r.team, r.cat].map(csvCell).join(',')); });
    var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    var d = new Date();
    a.download = 'service-desk-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    say('Exported dashboard (' + (SETS.incidents||INC).length + ' incidents) to CSV');
  }

  /* ---------- record actions ---------- */
  function curRec() { return (SETS[recSet] || []).find(function (x) { return x.id === recId; }); }
  function isLive(r) { return r && r.live && window.ITSM && ITSM.live(); }
  // Live records change through the service desk; the screen updates only after it accepts the change.
  function liveDo(promise, okMsg) {
    return promise.then(function (row) { if (row) { recId = row.id; render(); say(okMsg(row)); } }, function (e) { say('Not saved: ' + ITSM.errText(e)); });
  }
  function setState(st, sc, msg) {
    var r = curRec(); if (!r) return say('Record not found');
    if (isLive(r)) {
      if (/^resolved/i.test(st)) return liveDo(ITSM.resolve(r), function (x) { return x.id + ' resolved'; });
      if (/^on hold/i.test(st)) return liveDo(ITSM.patch(r, { status: 'pending' }), function (x) { return x.id + ' is pending'; });
      return say('That step isn\u2019t available for live tickets yet');
    }
    r.st = st; r.sc = sc; if (/^resolved/i.test(st)) { r.sla = 'Met'; r.risk = 0; }
    render(); say(r.id + ' ' + msg);
  }

  /* ---------- one delegated click handler ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest('.fx-menu')) return; // menu items handle themselves
    var kpi = t.closest('.kpi');
    if (kpi && view === 'dashboard') {
      var k = KPI[txt(q('.l', kpi))]; if (!k) return;
      if (k.view) go(k.view); else openFiltered('incidents', k);
      return;
    }
    var btn = t.closest('button');
    var label = txt(btn);
    if (btn && view === 'dashboard' && /^(Today|Last \d+ days)/.test(label)) {
      e.stopPropagation();
      menu(btn, RANGES.map(function (r) {
        return { label: r[1], on: r[0] === range, run: function () { range = r[0]; window.ITSM_RANGE = range; render(); say('Showing ' + r[1].toLowerCase()); } };
      }), window.ITSM && ITSM.live() ? 'Changes the period for new and resolved counts and average resolution time' : 'Demo data: sign in to see live numbers');
      return;
    }
    if (btn && view === 'dashboard' && label === 'Export') { exportDashboard(); return; }
    if (btn && view === 'record' && btn.closest('.rec-top') && /^Resolve/.test(label)) { setState('Resolved', 'resolved', 'resolved'); return; }
    if (btn && view === 'record' && btn.closest('.rec-top') && /^Reopen/.test(label)) { setState('In Progress', 'inprog', 'reopened'); return; }
    if (btn && view === 'record' && btn.closest('.rec-top') && label === '⋯' && isLive(curRec())) {
      e.stopPropagation();
      var lr = curRec(), canWrite = ITSM.writable(lr._set) && !lr.readOnly, me = ITSM.myPerson();
      var items = [];
      if (canWrite) {
        if (me) items.push({ label: 'Assign to me', run: function () { liveDo(ITSM.patch(lr, { agent: me.id }), function (x) { return x.id + ' is assigned to you'; }); } });
        items.push({ label: 'Reassign team…', run: function () {
          var teams = ITSM.state.teams || [];
          if (!teams.length) return say('No teams found in the service desk');
          menu(btn, teams.slice(0, 12).map(function (t) { return { label: t.name, on: t.id === lr.teamId, run: function () { liveDo(ITSM.patch(lr, { team: t.id }), function (x) { return x.id + ' moved to ' + t.name; }); } }; }), 'Pick the team that should work on it');
        } });
        items.push({ label: 'Change urgency…', run: function () {
          menu(btn, [[1, 'Critical'], [2, 'High'], [3, 'Normal'], [4, 'Low']].map(function (u) { return { label: u[1], on: lr.urgency === u[0], run: function () { liveDo(ITSM.patch(lr, { urgency: u[0] }), function (x) { return x.id + ' is now P' + x.pri; }); } }; }), 'Priority is worked out from urgency and impact');
        } });
        if (!CLOSED.test(lr.st)) items.push({ label: 'Put on hold (pending)', run: function () { setState('On Hold', 'pending', 'put on hold'); } });
      }
      items.push({ label: 'Copy link to this ticket', run: function () { var u = location.origin + location.pathname + '#/' + recSet + '/' + encodeURIComponent(lr.id); if (navigator.clipboard) navigator.clipboard.writeText(u); say('Copied link to ' + lr.id); } });
      items.push({ label: 'Print', run: function () { window.print(); } });
      menu(btn, items, canWrite ? 'Changes are saved to the service desk' : 'This record is read-only here');
      return;
    }
    if (btn && view === 'record' && btn.closest('.rec-top') && label === '⋯') {
      e.stopPropagation();
      var r = curRec();
      menu(btn, [
        { label: 'Put on hold', run: function () { setState('On Hold', 'pending', 'put on hold'); } },
        { label: 'Reopen', run: function () { setState('In Progress', 'inprog', 'reopened'); } },
        { label: 'Cancel ticket', run: function () { setState('Cancelled', 'resolved', 'cancelled'); } },
        { label: 'Copy ticket number', run: function () { navigator.clipboard && navigator.clipboard.writeText(r ? r.id : ''); say('Copied ' + (r ? r.id : '')); } },
        { label: 'Print', run: function () { window.print(); } }
      ], 'Tip: you can also type "resolve ' + (r ? r.id : 'INC…') + '" in the search box');
      return;
    }
    if (view === 'dashboard') {
      var fr = t.closest('.fx-row');
      if (fr) {
        var chg = t === fr ? null : /CHG\d+/.exec(txt(t)), inc = /INC\d+/.exec(txt(fr));
        if (chg && CHG.some(function (x) { return x.id === chg[0]; })) return openRecord('changes', chg[0]);
        if (chg) return go('changes');
        if (inc && (SETS.incidents||INC).some(function (x) { return x.id === inc[0]; })) return openRecord('incidents', inc[0]);
        return go('failure');
      }
      var dc = t.closest('.card.drill');
      if (dc && !t.closest('a')) { openFiltered('incidents', { label: 'All priorities · last 14 days', test: function () { return true; } }); }
    }
  }, true);

  // Resolve button reads "Reopen" once a record is resolved
  var _decorate = decorate;
  decorate = function () {
    _decorate();
    if (view !== 'record') return;
    var r = curRec(), rb = qa('.rec-top button').find(function (b) { return /^(Resolve|Reopen)/.test(txt(b)); });
    if (r && rb) {
      var done = CLOSED.test(r.st);
      if (isLive(r)) { rb.hidden = done; rb.title = 'Resolve with a resolution note (saved to the service desk)'; }
      else { rb.textContent = done ? 'Reopen' : 'Resolve'; rb.title = done ? 'Move this ticket back to In Progress' : 'Mark this ticket resolved (SLA marked Met)'; }
    }
  };
  decorate();
})();

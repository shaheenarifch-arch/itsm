/* api.js — itsmPRO's connection to the real service desk (Node API at itsm-api.getservices.ai).
   Loads right after the main script. It owns:
   - sign-in (session cookie from POST /api/auth/login), sign-out, who you are (/api/me)
   - loading live records into the app's lists (incidents, requests, changes, CIs from /api;
     problems and assets from the read-only list service), replacing the demo data
   - every save: create, update (status, priority, team, assignee), comments and internal work notes
   - clear modes: Live (signed in), Demo (sample data, nothing saved), Offline (server unreachable)
   Exposes window.ITSM. Nothing here stores passwords; the session cookie is HttpOnly. */
(function () {
  'use strict';
  var BASE = window.ITSM_API_BASE != null ? window.ITSM_API_BASE
    : /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? '' : 'https://itsm-api.getservices.ai';
  var TIMEOUT = 15000;
  var ARR = { incidents: INC, requests: REQ, problems: PROB, changes: CHG, tasks: TASKS, assets: ASSETS, cmdb: CMDB };
  var DEMO = {}; Object.keys(ARR).forEach(function (k) { DEMO[k] = ARR[k].map(function (r) { return Object.assign({}, r); }); });
  var BACKED = { incidents: 1, requests: 1, changes: 1, cmdb: 1, problems: 1, assets: 1 }; // sets with real data
  var WRITABLE = { incidents: 1, requests: 1 };
  var S = { mode: 'loading', me: null, teams: [], people: [], loadedAt: 0, error: '' };
  var E = function (s) { return esc(s == null ? '' : s); };

  /* ---------- HTTP ---------- */
  function call(method, path, body) {
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, TIMEOUT);
    var opt = { method: method, credentials: 'include', signal: ctl.signal, headers: { accept: 'application/json' } };
    if (body !== undefined) { opt.headers['content-type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch(BASE + path, opt).then(function (r) {
      return r.text().then(function (txt) {
        var j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; }
        if (!r.ok) {
          var err = new Error((j && j.error && j.error.message) || ('The server answered ' + r.status));
          err.status = r.status; err.code = j && j.error && j.error.code; err.details = j && j.error && j.error.details;
          if (r.status === 401 && path !== '/api/auth/login' && S.mode === 'live') signedOut('Your session ended. Please sign in again.');
          throw err;
        }
        return j;
      });
    }, function (e) {
      var err = new Error(e && e.name === 'AbortError' ? 'The server took too long to answer. Nothing was saved; try again.' : 'Can’t reach the server. Check your connection; nothing was saved.');
      err.status = 0; throw err;
    }).finally(function () { clearTimeout(t); });
  }
  function listAll(path) {
    var out = [];
    function page(off) {
      return call('GET', path + (path.indexOf('?') > -1 ? '&' : '?') + 'limit=200&offset=' + off).then(function (j) {
        out = out.concat(j.items || []);
        return (j.items || []).length === 200 && out.length < 2000 ? page(off + 200) : out;
      });
    }
    return page(0);
  }

  /* ---------- mapping: API records -> the rows every view uses ---------- */
  var STATUS = {
    new: ['New', 'new'], assigned: ['Assigned', 'inprog'], escalated_tto: ['Escalated', 'inprog'], escalated_ttr: ['Escalated', 'inprog'],
    dispatched: ['Dispatched', 'inprog'], redispatched: ['Dispatched', 'inprog'], pending: ['Pending', 'pending'],
    waiting_for_approval: ['Awaiting approval', 'pending'], approved: ['Approved', 'inprog'], rejected: ['Rejected', 'resolved'],
    resolved: ['Resolved', 'resolved'], closed: ['Closed', 'resolved'], implemented: ['Implemented', 'resolved'],
    monitored: ['Monitored', 'inprog'], planned: ['Planned', 'pending'], production: ['Active', 'inprog'], implementation: ['Implementation', 'inprog'],
    stock: ['In Stock', 'resolved'], obsolete: ['Obsolete', 'resolved'], inactive: ['Inactive', 'resolved'], active: ['Active', 'inprog']
  };
  var TARGET_H = { 1: 4, 2: 8, 3: 24, 4: 72 }; // resolution targets by priority
  var COLORS = ['#e5484d', '#0ea574', '#3e7bfa', '#f08c3a', '#12a97e', '#8b5cf6', '#d9467b', '#0891b2'];
  function color(name) { if (!name || name === 'Unassigned') return '#8a96a6'; var h = 0; for (var i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0; return COLORS[h % COLORS.length]; }
  function st(code) { var s = STATUS[String(code || '').toLowerCase()]; return s || [code ? String(code).replace(/_/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); }) : '—', 'new']; }
  function hm(h) { var neg = h < 0; h = Math.abs(h); var d = Math.floor(h / 24), r = h - d * 24, H = Math.floor(r), M = Math.round((r - H) * 60); if (M === 60) { H++; M = 0; } var p = (H < 10 ? '0' : '') + H + ':' + (M < 10 ? '0' : '') + M; return (d ? d + 'd ' : '') + p; }
  function sla(x) {
    var pri = x.priority || 3, tgt = TARGET_H[pri] || 24, made = Date.parse(x.createdAt || '');
    if (!made) return { sla: '—', risk: false };
    if (/^(resolved|closed)$/i.test(x.status)) { var done = Date.parse(x.resolvedAt || x.closedAt || x.updatedAt || ''); return { sla: done && (done - made) / 36e5 <= tgt ? 'Met' : 'Missed', risk: false }; }
    var left = tgt - (Date.now() - made) / 36e5;
    return left < 0 ? { sla: 'Breached', risk: true } : { sla: hm(left) + ' left', risk: left <= 2 };
  }
  function ticketRow(set, x) {
    var s = st(x.status), who = x.agent && x.agent.name || 'Unassigned', l = sla(x);
    return {
      id: x.ref || ('#' + x.id), _id: x.id, _set: set, live: true,
      sub: x.title || '(no title)', pri: x.priority || 3, who: who, wc: color(who), sla: l.sla, risk: l.risk,
      st: s[0], sc: s[1], status: x.status, caller: x.caller && x.caller.name || '—', org: '—',
      svc: x.service && x.service.name || '—', team: x.team && x.team.name || 'Unassigned', teamId: x.team && x.team.id, agentId: x.agent && x.agent.id,
      cat: set === 'requests' ? (x.requestType === 'service_request' ? 'Service request' : 'Request') : (x.origin ? 'Reported by ' + x.origin : 'Incident'),
      createdAt: x.createdAt, updatedAt: x.updatedAt, resolvedAt: x.resolvedAt || x.closedAt, desc: x.description || '',
      urgency: x.urgency, impact: x.impact
    };
  }
  function changeRow(x) {
    var s = st(x.status), who = x.manager && x.manager.name || 'Unassigned';
    return { id: x.ref || ('#' + x.id), _id: x.id, _set: 'changes', live: true, sub: x.title || '(no title)', pri: 3, who: who, wc: color(who),
      sla: x.startAt ? new Date(x.startAt).toLocaleDateString() : '—', risk: false, st: s[0], sc: s[1], status: x.status,
      caller: x.requestor && x.requestor.name || '—', org: '—', svc: x.category || '—', team: '—', cat: (x.type || 'Change').replace(/Change$/, ' change').trim(),
      createdAt: x.createdAt, updatedAt: x.updatedAt, desc: x.description || '' };
  }
  function ciRow(x) {
    var s = st(x.status), org = x.organization && x.organization.name || '—', crit = { high: 1, medium: 2, low: 3 }[String(x.criticality || '').toLowerCase()] || 3;
    return { id: 'CI-' + x.id, _id: x.id, _set: 'cmdb', live: true, sub: x.name || '(no name)', pri: crit, who: org, wc: color(org), sla: s[0], risk: false,
      st: s[0], sc: s[1], caller: '—', org: org, svc: x.criticality ? x.criticality + ' criticality' : '—', team: org, cat: x.type || 'CI', desc: x.description || '' };
  }
  function phpRows(set, rows) { return (rows || []).map(function (r) { return Object.assign({ _set: set, live: true, readOnly: true }, r); }); }
  function fill(k, rows) { var a = ARR[k]; a.length = 0; Array.prototype.push.apply(a, rows); SETS[k] = a; }

  /* ---------- load ---------- */
  function loadAll() {
    var jobs = [
      listAll('/api/incidents').then(function (a) { fill('incidents', a.map(function (x) { return ticketRow('incidents', x); }).sort(byNew)); }),
      listAll('/api/requests').then(function (a) { fill('requests', a.map(function (x) { return ticketRow('requests', x); }).sort(byNew)); }),
      listAll('/api/changes').then(function (a) { fill('changes', a.map(changeRow).sort(byNew)); }),
      listAll('/api/cis').then(function (a) { fill('cmdb', a.map(ciRow)); }),
      listAll('/api/teams').then(function (a) { S.teams = a; }),
      listAll('/api/users').then(function (a) { S.people = a; }).catch(function () { S.people = []; }),
      reader('problems'), reader('assets')
    ];
    fill('tasks', []); // no task store yet: shown as "not connected" instead of fake rows
    return Promise.all(jobs).then(function () { S.loadedAt = Date.now(); });
  }
  function byNew(a, b) { return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')); }
  // Problems and assets come from the read-only list service on the same host (signed-in session required).
  function reader(set) {
    return fetch(BASE + '/?r=' + set + '&_=' + Date.now(), { credentials: 'include', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { fill(set, j && j.ok && Array.isArray(j.rows) ? phpRows(set, j.rows) : []); })
      .catch(function () { fill(set, []); });
  }

  /* ---------- modes ---------- */
  function useDemo(mode, why) {
    S.mode = mode; S.error = why || '';
    Object.keys(ARR).forEach(function (k) { fill(k, DEMO[k].map(function (r) { return Object.assign({}, r); })); });
    paintChrome(); safeRender();
  }
  function signedOut(why) { S.me = null; useDemo('signedout', why); showLogin(why); }
  function start() {
    paintChrome();
    call('GET', '/api/me').then(function (me) {
      S.me = me; S.mode = 'live'; paintChrome();
      return loadAll().then(function () { paintChrome(); safeRender(); hideLogin(); },
        function (e) { useDemo('offline', 'Signed in, but the records couldn’t load: ' + e.message); });
    }, function (e) {
      if (e.status === 401) { var pref = store('itsm.demo'); if (pref === '1') useDemo('demo'); else signedOut(); }
      else useDemo('offline', e.message);
    });
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
  function safeRender() { try { render(); } catch (e) { console.warn('render', e); } }

  /* ---------- sign-in screen ---------- */
  var css = document.createElement('style');
  css.textContent =
    '#itsmLogin{position:fixed;inset:0;z-index:90;background:rgba(9,18,30,.72);display:grid;place-items:center;padding:20px;backdrop-filter:blur(3px)}' +
    '#itsmLogin .box{width:100%;max-width:400px;background:var(--surface);color:var(--fg);border-radius:16px;box-shadow:var(--shadow-md);padding:26px}' +
    '#itsmLogin h2{margin:12px 0 4px;font-size:21px;letter-spacing:-.02em}#itsmLogin p{margin:0 0 16px;color:var(--muted);font-size:13.5px}' +
    '#itsmLogin label{display:block;font-size:12px;font-weight:700;color:var(--muted);margin:12px 0 5px;text-transform:uppercase;letter-spacing:.04em}' +
    '#itsmLogin input{width:100%;padding:11px 12px;border:1px solid var(--border-2);border-radius:10px;background:var(--surface);color:var(--fg)}' +
    '#itsmLogin input:focus{outline:2px solid var(--teal);outline-offset:-1px}#itsmLogin .btn.teal{width:100%;justify-content:center;margin-top:16px;padding:12px}' +
    '#itsmLogin .err{color:var(--crit);font-size:13px;font-weight:600;margin-top:10px;min-height:0}#itsmLogin .err:empty{display:none}' +
    '#itsmLogin .alt{display:flex;justify-content:space-between;gap:10px;margin-top:14px;font-size:12.5px}#itsmLogin .alt a{color:var(--teal-d);font-weight:600;cursor:pointer}' +
    '.itsm-strip{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 16px;padding:10px 14px;border-radius:10px;font-size:13px;font-weight:600}' +
    '.itsm-strip.demo{background:var(--p2-bg);color:var(--fg);border:1px solid #f3c08f}.itsm-strip.offline{background:var(--p1-bg);color:var(--fg);border:1px solid #f3a3a6}' +
    '.itsm-strip a{color:var(--teal-d);cursor:pointer;font-weight:700}.itsm-strip .x{margin-left:auto}' +
    '.itsm-modal-wrap{position:fixed;inset:0;z-index:85;background:rgba(9,18,30,.5);display:grid;place-items:center;padding:20px}' +
    '.itsm-modal{width:100%;max-width:460px;background:var(--surface);color:var(--fg);border-radius:14px;box-shadow:var(--shadow-md);padding:20px}' +
    '.itsm-modal h3{margin:0 0 6px;font-size:17px}.itsm-modal p{margin:0 0 12px;color:var(--muted);font-size:13px}' +
    '.itsm-modal textarea,.itsm-modal input,.itsm-modal select{width:100%;padding:10px 12px;border:1px solid var(--border-2);border-radius:9px;background:var(--surface);color:var(--fg);font:inherit}' +
    '.itsm-modal textarea{min-height:90px;resize:vertical}.itsm-modal .row{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}' +
    '.itsm-modal .err{color:var(--crit);font-size:13px;font-weight:600;margin-top:8px}.itsm-modal .err:empty{display:none}' +
    '.itsm-modal dl{display:grid;grid-template-columns:120px 1fr;gap:8px 12px;margin:8px 0 0;font-size:13.5px}.itsm-modal dt{color:var(--muted);font-weight:700}.itsm-modal dd{margin:0;font-weight:600;overflow-wrap:anywhere}';
  document.head.appendChild(css);

  var LOGO = '<svg width="44" height="44" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="10" fill="#12a97e"/><circle cx="13.5" cy="11.5" r="2.6" fill="#fff"/><path d="M13.5 17.5v12" stroke="#fff" stroke-width="3.8" stroke-linecap="round"/><path d="M20 22.5l4.2 4.2L32 16" fill="none" stroke="#0f1d2e" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function showLogin(why) {
    var w = document.getElementById('itsmLogin');
    if (!w) { w = document.createElement('div'); w.id = 'itsmLogin'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true'); w.setAttribute('aria-labelledby', 'itsmLoginH'); document.body.appendChild(w); }
    w.innerHTML = '<form class="box" id="itsmLoginF" autocomplete="on">' + LOGO +
      '<h2 id="itsmLoginH">Sign in to itsmPRO</h2><p>Use your service desk account. Your work is saved to the live system.</p>' +
      (why ? '<div class="err" style="margin:0 0 6px">' + E(why) + '</div>' : '') +
      '<label for="itsmU">Username or email</label><input id="itsmU" name="username" autocomplete="username" required>' +
      '<label for="itsmP">Password</label><input id="itsmP" name="password" type="password" autocomplete="current-password" required>' +
      '<div class="err" id="itsmLoginErr" aria-live="polite"></div>' +
      '<button class="btn teal" type="submit" id="itsmLoginB">Sign in</button>' +
      '<div class="alt"><a id="itsmDemo" title="Look around with sample data. Nothing you do is saved.">Explore with demo data →</a>' +
      '<a id="itsmForgot" title="Password help">Forgot password?</a></div></form>';
    w.hidden = false;
    setTimeout(function () { var u = document.getElementById('itsmU'); if (u) u.focus(); }, 50);
    document.getElementById('itsmLoginF').onsubmit = function (e) {
      e.preventDefault();
      var b = document.getElementById('itsmLoginB'), er = document.getElementById('itsmLoginErr');
      var login = document.getElementById('itsmU').value.trim(), pw = document.getElementById('itsmP').value;
      if (!login || !pw) { er.textContent = 'Enter your username and password.'; return; }
      b.disabled = true; b.textContent = 'Signing in…'; er.textContent = '';
      call('POST', '/api/auth/login', { login: login, password: pw }).then(function () {
        store('itsm.demo', null); document.getElementById('itsmP').value = ''; start();
      }, function (err) {
        b.disabled = false; b.textContent = 'Sign in';
        er.textContent = err.status === 401 ? 'Wrong username or password.' : err.status === 429 ? err.message : err.status === 0 ? err.message : 'Sign-in isn’t available right now (' + err.message + ').';
      });
    };
    document.getElementById('itsmDemo').onclick = function () { store('itsm.demo', '1'); hideLogin(); useDemo('demo'); };
    document.getElementById('itsmForgot').onclick = function () {
      document.getElementById('itsmLoginErr').textContent = 'Ask your itsmPRO administrator to reset it. Passwords are never shown or emailed by itsmPRO.';
    };
  }
  function hideLogin() { var w = document.getElementById('itsmLogin'); if (w) w.hidden = true; }
  function signOut() {
    var done = function () { store('itsm.demo', null); S.me = null; signedOut('You’re signed out.'); };
    if (S.mode === 'live') call('POST', '/api/auth/logout').then(done, done); else done();
  }

  /* ---------- small dialogs (no browser alerts) ---------- */
  function dialog(html, wire) {
    var w = document.createElement('div'); w.className = 'itsm-modal-wrap'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-modal', 'true');
    w.innerHTML = '<div class="itsm-modal">' + html + '</div>'; document.body.appendChild(w);
    var close = function () { w.remove(); document.removeEventListener('keydown', esc); };
    var esc = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc);
    w.addEventListener('click', function (e) { if (e.target === w) close(); });
    wire(w, close); return w;
  }
  // Ask for text (e.g. a resolution note). Resolves with the text, or null on cancel.
  function ask(title, help, placeholder, okLabel) {
    return new Promise(function (resolve) {
      dialog('<h3>' + E(title) + '</h3><p>' + help + '</p><textarea id="itsmAsk" placeholder="' + E(placeholder || '') + '"></textarea><div class="err" id="itsmAskErr"></div>' +
        '<div class="row"><button class="btn ghost" data-c>Cancel</button><button class="btn teal" data-ok>' + E(okLabel || 'Save') + '</button></div>', function (w, close) {
        var ta = w.querySelector('#itsmAsk'); setTimeout(function () { ta.focus(); }, 30);
        w.querySelector('[data-c]').onclick = function () { close(); resolve(null); };
        w.querySelector('[data-ok]').onclick = function () { var v = ta.value.trim(); if (!v) { w.querySelector('#itsmAskErr').textContent = 'Please write a short note first.'; return; } close(); resolve(v); };
      });
    });
  }

  /* ---------- writes ---------- */
  function need(set) {
    if (S.mode === 'live' && WRITABLE[set]) return null;
    if (S.mode === 'live') return 'This list is read-only for now.';
    if (S.mode === 'demo') return 'demo';
    if (S.mode === 'offline') return 'The server isn’t reachable, so nothing can be saved right now.';
    return 'Sign in to save changes.';
  }
  function replaceRow(set, x) {
    var row = set === 'changes' ? changeRow(x) : ticketRow(set, x), arr = ARR[set], i = arr.findIndex(function (r) { return r._id === row._id; });
    var old = i > -1 ? arr[i] : null;
    if (old) { ['desc', 'comments', 'workNotes', 'solution'].forEach(function (k) { if (row[k] == null && old[k] != null) row[k] = old[k]; }); arr[i] = row; } else arr.unshift(row);
    return row;
  }
  function create(set, body) {
    return call('POST', '/api/' + set, body).then(function (x) { return replaceRow(set, x); });
  }
  function patch(row, body) {
    return call('PATCH', '/api/' + row._set + '/' + row._id, body).then(function (x) { return replaceRow(row._set, x); });
  }
  function detail(row) {
    if (!row || !row.live || !row._id || row.readOnly || !WRITABLE[row._set] && row._set !== 'changes') return Promise.resolve(row);
    return call('GET', '/api/' + row._set + '/' + row._id).then(function (x) {
      var r = replaceRow(row._set, x); r.desc = x.description || ''; r.comments = x.comments || []; r.workNotes = x.workNotes || []; r.solution = x.solution || ''; r._detail = Date.now(); return r;
    });
  }
  function note(row, message, internal) {
    return call('POST', '/api/' + row._set + '/' + row._id + (internal ? '/worknotes' : '/comments'), { message: message }).then(function () { return detail(row); });
  }
  function myPerson() {
    if (!S.me) return null;
    var em = String(S.me.email || '').toLowerCase(), nm = String(S.me.name || '').toLowerCase();
    return S.people.find(function (p) { return em && String(p.email || '').toLowerCase() === em; }) || S.people.find(function (p) { return nm && String(p.name || '').toLowerCase() === nm; }) || null;
  }
  function teamByName(n) { n = String(n || '').toLowerCase(); return S.teams.find(function (t) { return String(t.name).toLowerCase() === n; }) || S.teams.find(function (t) { return String(t.name).toLowerCase().indexOf(n) === 0; }) || null; }
  // Resolve needs a resolution note in the service desk; ask for one first.
  function resolve(row) {
    return ask('Resolve ' + row.id, 'Write the resolution note. The caller sees it with the resolved ticket.', 'e.g. Restarted the mail relay; mail is flowing again.', 'Resolve').then(function (sol) {
      if (!sol) return null;
      return patch(row, { status: 'resolved', solution: sol });
    });
  }
  function errText(e) {
    if (e.code === 'transition_refused') return 'The service desk refused that step: ' + e.message.replace(/^.*?: /, '') + '. Some steps need a team and assignee first.';
    if (e.code === 'validation_failed' && e.details && e.details.length) return 'Please check: ' + e.details.map(function (d) { return d.field + ' ' + d.message; }).join('; ') + '.';
    return e.message;
  }

  /* ---------- top bar: data-source pill and banners ---------- */
  function paintChrome() {
    var b = document.getElementById('srcBadge'); if (!b) return;
    var m = S.mode, txt = m === 'live' ? '● Live' : m === 'demo' ? 'Demo data' : m === 'offline' ? 'Offline' : m === 'signedout' ? 'Signed out' : 'Connecting…';
    var col = m === 'live' ? 'var(--teal)' : m === 'offline' ? 'var(--crit)' : m === 'loading' ? 'var(--muted)' : 'var(--warn)';
    b.textContent = txt; b.style.color = col; b.style.borderColor = col;
    b.title = m === 'live' ? 'Connected to the live service desk' + (S.me ? ' as ' + (S.me.name || S.me.login) : '') + '. Everything you do is saved.'
      : m === 'demo' ? 'Sample data only. Nothing you do here is saved. Sign in to use the live system.'
        : m === 'offline' ? 'Can’t reach the server. ' + (S.error || '') : 'Sign in to see live records.';
    b.style.cursor = m === 'live' ? 'default' : 'pointer';
    b.onclick = m === 'live' ? null : function () { m === 'offline' ? start() : showLogin(); };
  }
  function strip() {
    if (S.mode === 'demo' || S.mode === 'signedout') return '<div class="itsm-strip demo" role="status">You’re looking at <b>demo data</b>. Nothing you do is saved. <a data-itsm="login">Sign in to the live system →</a></div>';
    if (S.mode === 'offline') return '<div class="itsm-strip offline" role="alert">⚠ Can’t reach the service desk server, so this is demo data and nothing is saved. ' + (S.error ? E(S.error) + ' ' : '') + '<a data-itsm="retry">Try again</a></div>';
    return '';
  }
  var _render = render;
  render = function () {
    var out = _render.apply(this, arguments);
    try {
      var c = document.getElementById('canvas'), h = strip();
      if (c && h) { c.insertAdjacentHTML('afterbegin', h); c.querySelectorAll('[data-itsm]').forEach(function (a) { a.onclick = function () { a.dataset.itsm === 'retry' ? start() : showLogin(); }; }); }
      if (c && view === 'record' && S.mode === 'live') { var r = cur(); if (r && r.live && !r._detail && !r._loading) { r._loading = 1; detail(r).then(function () { if (view === 'record') safeRender(); }, function () { r._loading = 0; }); } }
    } catch (e) { console.warn('itsm', e); }
    return out;
  };
  function cur() { return (SETS[recSet] || []).find(function (x) { return x.id === recId; }); }

  window.ITSM = {
    state: S, start: start, call: call, create: create, patch: patch, detail: detail, note: note, resolve: resolve, ask: ask, dialog: dialog,
    need: need, errText: errText, teamByName: teamByName, myPerson: myPerson, signOut: signOut, showLogin: showLogin,
    live: function () { return S.mode === 'live'; }, me: function () { return S.me; }, mode: function () { return S.mode; },
    backed: function (set) { return S.mode !== 'live' || !!BACKED[set]; }, writable: function (set) { return !!WRITABLE[set]; }
  };
  start();
})();

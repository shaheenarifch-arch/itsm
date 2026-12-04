/* floppy.js — Floppy, always on screen.
   A docked assistant panel on every page (toggle with the corner button).
   Understands plain commands on the sample data; any change shows Approve / Reject first.
   Loads after the main script and board.js. */
(function () {
  'use strict';
  var W = 380, KEY = 'itsm.floppy.open';
  var ICON = function (sz) { return '<svg width="' + sz + '" height="' + sz + '" viewBox="0 0 40 40" aria-hidden="true" style="flex-shrink:0;display:block"><rect width="40" height="40" rx="10" fill="#12a97e"/><circle cx="13.5" cy="11.5" r="2.6" fill="#fff"/><path d="M13.5 17.5v12" stroke="#fff" stroke-width="3.8" stroke-linecap="round"/><path d="M20 22.5l4.2 4.2L32 16" fill="none" stroke="#0f1d2e" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'; };
  var COLS = ['Backlog', 'To Do', 'In Progress', 'In Review', 'Done'];
  var TEAMS = ['Service Desk', 'Network', 'Messaging', 'Deskside', 'App Support', 'Procurement', 'Security'];
  var HELP_LINK = '<a href="#" data-fl-go="bhaddru">Open the full Floppy page →</a>';

  function E(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function store(v) { try { if (v === undefined) return localStorage.getItem(KEY); localStorage.setItem(KEY, v); } catch (e) { return null; } }

  var css = document.createElement('style');
  css.textContent =
    '#flFab{position:fixed;right:20px;bottom:20px;z-index:60;display:flex;align-items:center;gap:8px;padding:8px 16px 8px 8px;border-radius:30px;' +
    'background:var(--navy);color:#fff;font-weight:700;box-shadow:var(--shadow-md)}#flFab:hover{background:var(--navy-3)}#flFab .dot{width:8px;height:8px;border-radius:50%;background:#bff5e2;box-shadow:0 0 0 3px rgba(255,255,255,.25)}' +
    'body.fl-open #flFab{display:none}' +
    '#flPanel{position:fixed;top:0;right:0;bottom:0;width:' + W + 'px;max-width:100vw;z-index:55;background:var(--surface);border-left:1px solid var(--border);' +
    'display:flex;flex-direction:column;box-shadow:var(--shadow-md);transform:translateX(100%);transition:transform .2s ease}' +
    'body.fl-open #flPanel{transform:none}' +
    '@media (min-width:1100px){body.fl-open .main{margin-right:' + W + 'px}}' +
    '#flPanel .fl-h{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid var(--border)}' +
    '#flPanel .fl-h b{font-size:15px}#flPanel .fl-h .tag{margin-left:2px}#flPanel .fl-h .x{margin-left:auto;width:34px;height:34px;border-radius:9px;color:var(--muted)}#flPanel .fl-h .x:hover{background:var(--surface-2);color:var(--fg)}' +
    '#flPanel .fl-help{font-size:12px;color:var(--muted);padding:8px 16px;border-bottom:1px solid var(--border);background:var(--surface-2)}#flPanel .fl-help a{color:var(--teal-d)}' +
    '#flLog{flex:1;overflow-y:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px}' +
    '.fl-m{max-width:92%;padding:9px 12px;border-radius:12px;font-size:13.5px;line-height:1.45}.fl-m.bot{background:var(--surface-2);border:1px solid var(--border)}.fl-m.me{align-self:flex-end;background:var(--teal);color:#fff}' +
    '.fl-m a{color:var(--teal-d);font-weight:600;cursor:pointer}.fl-m ul{margin:6px 0 0;padding-left:18px}' +
    '.fl-card{border:1px solid var(--teal);border-radius:12px;padding:10px 12px;background:var(--teal-soft);font-size:13px}.fl-card .row{display:flex;gap:8px;margin-top:9px}' +
    '.fl-card .btn{padding:6px 12px;font-size:12.5px}.fl-done{opacity:.6}' +
    '#flChips{display:flex;flex-wrap:wrap;gap:6px;padding:8px 16px 0}#flChips button{font-size:12px;padding:5px 10px;border-radius:20px;border:1px solid var(--border-2);color:var(--fg-dim)}#flChips button:hover{border-color:var(--teal);color:var(--teal-d)}' +
    '#flForm{display:flex;gap:8px;padding:10px 16px 16px}#flIn{flex:1;min-width:0;padding:10px 12px;border:1px solid var(--border-2);border-radius:10px;background:var(--surface);color:var(--fg)}#flIn:focus{outline:2px solid var(--teal);outline-offset:-1px}';
  document.head.appendChild(css);

  var fab = document.createElement('button');
  fab.id = 'flFab'; fab.type = 'button'; fab.title = 'Open Floppy, your ITSM assistant';
  fab.innerHTML = ICON(26) + 'Floppy<span class="dot"></span>';
  var panel = document.createElement('aside');
  panel.id = 'flPanel'; panel.setAttribute('aria-label', 'Floppy assistant');
  panel.innerHTML =
    '<div class="fl-h">' + ICON(30) +
    '<b>Floppy</b><span class="tag">LIVE</span><button class="x" id="flX" type="button" aria-label="Hide Floppy" title="Hide Floppy (the corner button brings it back)">✕</button></div>' +
    '<div class="fl-help">Ask in plain words. Anything that changes data waits for your Approve. <span id="flSrc"></span> ' + HELP_LINK + '</div>' +
    '<div id="flLog" aria-live="polite"></div>' +
    '<div id="flChips"></div>' +
    '<form id="flForm"><label for="flIn" style="position:absolute;left:-9999px">Message Floppy</label><input id="flIn" autocomplete="off" placeholder="e.g. move ITSM-140 to In Review"><button class="btn teal" type="submit">Send</button></form>';
  document.body.appendChild(fab); document.body.appendChild(panel);

  var log = panel.querySelector('#flLog'), input = panel.querySelector('#flIn');
  function scroll() { log.scrollTop = log.scrollHeight; }
  function say(html, who) { var d = document.createElement('div'); d.className = 'fl-m ' + (who || 'bot'); d.innerHTML = html; log.appendChild(d); scroll(); wire(d); return d; }
  function wire(el) {
    el.querySelectorAll('[data-fl-go]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); go(a.dataset.flGo); }; });
    el.querySelectorAll('[data-fl-rec]').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); openRec(a.dataset.flRec); }; });
  }
  function confirmCard(text, apply) {
    var d = document.createElement('div'); d.className = 'fl-card';
    d.innerHTML = '<div>' + text + '</div><div class="row"><button class="btn teal" type="button">Approve</button><button class="btn ghost" type="button">Reject</button></div>';
    var b = d.querySelectorAll('button');
    b[0].onclick = function () {
      d.classList.add('fl-done'); d.querySelector('.row').innerHTML = '<b>✓ Approved</b>';
      var r = apply();
      // Live changes return a promise: report the real outcome from the service desk.
      if (r && typeof r.then === 'function') {
        d.querySelector('.row').innerHTML = '<b>Saving…</b>';
        r.then(function (msg) { d.querySelector('.row').innerHTML = '<b>✓ Saved</b>'; if (msg) say(msg); },
          function (e) { d.querySelector('.row').innerHTML = '<b>✕ Not saved</b>'; say('The service desk didn\u2019t accept that: ' + E(window.ITSM ? ITSM.errText(e) : e.message)); });
      } else if (r) say(r);
      runCheck();
    };
    b[1].onclick = function () { d.classList.add('fl-done'); d.querySelector('.row').innerHTML = '<b>✕ Rejected</b>'; say('OK, nothing changed. Tell me what to do differently.'); runCheck(); };
    log.appendChild(d); scroll(); runCheck();
  }

  /* ---------- runner: when Floppy is waiting on you (an unanswered Approve / Reject) and the panel
     is closed, its icon runs laps around the screen edge with a neon trail. Click it to open.
     Stops when answered, when the panel opens, when the tab is hidden, or with reduced motion. ---------- */
  var RUN_SPEED = 160, RUN_TRAIL = 14, RUN_M = 17, RUN_GAP = 7;
  var rcss = document.createElement('style');
  rcss.textContent = '#flRun{position:fixed;inset:0;z-index:58;pointer-events:none}#flRun .tr{position:absolute;left:0;top:0;border-radius:50%;background:#2dffc0;will-change:transform}' +
    '#flRun button{position:absolute;left:0;top:0;width:34px;height:34px;padding:0;pointer-events:auto;cursor:pointer;will-change:transform;filter:drop-shadow(0 0 6px #2dffc0) drop-shadow(0 0 14px #12a97e)}';
  document.head.appendChild(rcss);
  var run = document.createElement('div'); run.id = 'flRun'; run.hidden = true;
  var dots = [];
  for (var di = 0; di < RUN_TRAIL; di++) { var dd = document.createElement('div'); dd.className = 'tr'; run.appendChild(dd); dots.push(dd); }
  var runBtn = document.createElement('button'); runBtn.type = 'button';
  runBtn.setAttribute('aria-label', 'Floppy is waiting for your approval. Open Floppy'); runBtn.title = 'Floppy needs your answer. Click to open';
  runBtn.innerHTML = ICON(34); run.appendChild(runBtn); document.body.appendChild(run);
  runBtn.onclick = function () { setOpen(true); };
  var rs = 0, rLast = 0, rOn = false;
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  function rPos(t, w, h) {
    var Wd = w - 2 * RUN_M, Hd = h - 2 * RUN_M, P = 2 * (Wd + Hd); t = ((t % P) + P) % P;
    if (t < Wd) return [RUN_M + t, RUN_M]; t -= Wd; if (t < Hd) return [RUN_M + Wd, RUN_M + t]; t -= Hd;
    if (t < Wd) return [RUN_M + Wd - t, RUN_M + Hd]; t -= Wd; return [RUN_M, RUN_M + Hd - t];
  }
  function rFrame(ts) {
    if (!rOn) return;
    var dt = rLast ? Math.min((ts - rLast) / 1000, 0.1) : 0; rLast = ts; rs += dt * RUN_SPEED;
    var w = window.innerWidth, h = window.innerHeight, p = rPos(rs, w, h);
    runBtn.style.transform = 'translate(' + (p[0] - 17) + 'px,' + (p[1] - 17) + 'px)';
    for (var i = 0; i < RUN_TRAIL; i++) {
      var q = rPos(rs - (i + 1) * RUN_GAP, w, h), k = 1 - i / RUN_TRAIL, sz = Math.max(2, 8 * k), d = dots[i];
      d.style.width = d.style.height = sz + 'px'; d.style.opacity = (0.9 * k).toFixed(2);
      d.style.boxShadow = '0 0 ' + Math.round(10 * k) + 'px #2dffc0';
      d.style.transform = 'translate(' + (q[0] - sz / 2) + 'px,' + (q[1] - sz / 2) + 'px)';
    }
    requestAnimationFrame(rFrame);
  }
  function runCheck() {
    var waiting = log.querySelectorAll('.fl-card:not(.fl-done)').length > 0;
    var go = waiting && !document.body.classList.contains('fl-open') && !document.hidden && !reduce.matches;
    if (go === rOn) return;
    rOn = go; run.hidden = !go; rLast = 0;
    if (go) requestAnimationFrame(rFrame);
  }
  document.addEventListener('visibilitychange', runCheck);
  window.ITSM_FLOPPY = {
    ask: function (text, apply) { confirmCard(text, apply); },
    send: function (text) { setOpen(true); handle(text); },
    open: function (prefill) { setOpen(true); if (prefill != null) { input.value = prefill; setTimeout(function () { input.focus(); input.setSelectionRange(prefill.length, prefill.length); }, 220); } }
  };

  function setOpen(on) { document.body.classList.toggle('fl-open', on); store(on ? '1' : '0'); if (on) setTimeout(function () { input.focus(); }, 210); runCheck(); ring.paint(); }
  fab.onclick = function () { setOpen(true); };
  panel.querySelector('#flX').onclick = function () { setOpen(false); };
  wire(panel.querySelector('.fl-help'));

  /* ---------- progress ring: a rounded-rectangle line around the Floppy panel.
     Every prompt you send moves it 10% further round; at 10 prompts it completes the lap,
     glows once and starts again. Remembered across pages and reloads (itsm.floppy.ring). ---------- */
  var ring = (function () {
    var RKEY = 'itsm.floppy.ring', STEP = 0.1, INSET = 5, RAD = 16, NS = 'http://www.w3.org/2000/svg';
    var st = document.createElement('style');
    st.textContent = '#flRing{position:absolute;inset:0;pointer-events:none;z-index:2;overflow:visible}' +
      '#flRing .bg{fill:none;stroke:var(--border);stroke-width:2}' +
      '#flRing .pg{fill:none;stroke:#12a97e;stroke-width:3;stroke-linecap:round;filter:drop-shadow(0 0 4px rgba(45,255,192,.7));transition:stroke-dashoffset .6s ease}' +
      '#flRing .hd{fill:#12a97e;stroke:#fff;stroke-width:2;filter:drop-shadow(0 0 5px #2dffc0);transition:cx .6s ease,cy .6s ease}' +
      '#flRing.lap .pg{animation:flLap 1.1s ease}@keyframes flLap{0%,100%{filter:drop-shadow(0 0 4px rgba(45,255,192,.7))}40%{filter:drop-shadow(0 0 14px #2dffc0) drop-shadow(0 0 26px #12a97e);stroke-width:5}}' +
      '#flPanel .fl-prog{font-size:11px;color:var(--muted);margin-left:6px;white-space:nowrap}' +
      '@media (prefers-reduced-motion:reduce){#flRing .pg,#flRing .hd{transition:none}#flRing.lap .pg{animation:none}}';
    document.head.appendChild(st);
    panel.style.overflow = 'visible';
    var svg = document.createElementNS(NS, 'svg'); svg.id = 'flRing'; svg.setAttribute('aria-hidden', 'true');
    var bg = document.createElementNS(NS, 'rect'), pg = document.createElementNS(NS, 'rect'), hd = document.createElementNS(NS, 'circle');
    bg.setAttribute('class', 'bg'); pg.setAttribute('class', 'pg'); hd.setAttribute('class', 'hd'); hd.setAttribute('r', '5');
    svg.appendChild(bg); svg.appendChild(pg); svg.appendChild(hd); panel.appendChild(svg);
    var label = document.createElement('span'); label.className = 'fl-prog';
    label.title = 'Each prompt moves Floppy\u2019s line 10% round the panel. 10 prompts = one full lap, then it starts again.';
    panel.querySelector('.fl-h b').after(label);
    var n = 0; try { n = parseInt(localStorage.getItem(RKEY), 10) || 0; } catch (e) {}
    function save() { try { localStorage.setItem(RKEY, String(n)); } catch (e) {} }
    var W0 = 0, H0 = 0, P = 0;
    // The rounded rectangle starts at the top-left corner and runs clockwise.
    function point(t) {
      var w = W0 - 2 * INSET, h = H0 - 2 * INSET, d = t * P, r = RAD, sw = w - 2 * r, sh = h - 2 * r, q = Math.PI * r / 2;
      var segs = [[sw, function (x) { return [INSET + r + x, INSET]; }],
        [q, function (x) { var a = -Math.PI / 2 + x / r; return [INSET + w - r + r * Math.cos(a), INSET + r + r * Math.sin(a)]; }],
        [sh, function (x) { return [INSET + w, INSET + r + x]; }],
        [q, function (x) { var a = x / r; return [INSET + w - r + r * Math.cos(a), INSET + h - r + r * Math.sin(a)]; }],
        [sw, function (x) { return [INSET + w - r - x, INSET + h]; }],
        [q, function (x) { var a = Math.PI / 2 + x / r; return [INSET + r + r * Math.cos(a), INSET + h - r + r * Math.sin(a)]; }],
        [sh, function (x) { return [INSET, INSET + h - r - x]; }],
        [q, function (x) { var a = Math.PI + x / r; return [INSET + r + r * Math.cos(a), INSET + r + r * Math.sin(a)]; }]];
      for (var i = 0; i < segs.length; i++) { if (d <= segs[i][0] || i === segs.length - 1) return segs[i][1](Math.min(d, segs[i][0])); d -= segs[i][0]; }
    }
    function size() {
      W0 = panel.clientWidth; H0 = panel.clientHeight; if (!W0 || !H0) return false;
      var w = W0 - 2 * INSET, h = H0 - 2 * INSET;
      [bg, pg].forEach(function (r) { r.setAttribute('x', INSET); r.setAttribute('y', INSET); r.setAttribute('width', w); r.setAttribute('height', h); r.setAttribute('rx', RAD); });
      P = 2 * (w + h - 4 * RAD) + 2 * Math.PI * RAD;
      // pathLength makes the dash maths exact; the rect path itself starts at the top-left (after the corner).
      pg.setAttribute('pathLength', '1000'); pg.style.strokeDasharray = '1000';
      return true;
    }
    function paint() {
      if (!size()) return;
      var f = (n % 10) * STEP;
      pg.style.strokeDashoffset = String(1000 * (1 - f));
      pg.style.opacity = f ? '1' : '0';
      var p = point(f); hd.setAttribute('cx', p[0].toFixed(1)); hd.setAttribute('cy', p[1].toFixed(1));
      label.textContent = (n % 10) * 10 + '%';
    }
    function step() {
      n += 1; save();
      if (n % 10 === 0) {
        // Full lap: draw it round to 100%, glow, then start again from 0.
        size(); pg.style.opacity = '1'; pg.style.strokeDashoffset = '0';
        var p = point(0.9999); hd.setAttribute('cx', p[0].toFixed(1)); hd.setAttribute('cy', p[1].toFixed(1));
        label.textContent = '100%';
        svg.classList.remove('lap'); void svg.getBoundingClientRect(); svg.classList.add('lap');
        setTimeout(function () { svg.classList.remove('lap'); pg.style.transition = 'none'; paint(); void pg.getBoundingClientRect(); pg.style.transition = ''; }, 1200);
      } else paint();
    }
    window.addEventListener('resize', paint);
    return { step: step, paint: paint, count: function () { return n; } };
  })();

  function isLive(r) { return !!(r && r.live && window.ITSM && ITSM.live()); }
  function paintSrc() { var el = document.getElementById('flSrc'); if (el) el.textContent = window.ITSM && ITSM.live() ? 'Connected to the live service desk.' : 'Demo data: changes aren\u2019t saved.'; }
  setInterval(paintSrc, 2000); setTimeout(paintSrc, 300);

  /* ---------- data helpers (sample data from the main script) ---------- */
  function findRec(id) {
    id = id.toUpperCase();
    for (var k in SETS) { var r = SETS[k].find(function (x) { return x.id.toUpperCase() === id; }); if (r) return { set: k, r: r }; }
    return null;
  }
  function openRec(id) { var f = findRec(id); if (!f) return false; recSet = f.set; recId = f.r.id; go('record'); return true; }
  function recLink(r) { return '<a data-fl-rec="' + E(r.id) + '">' + E(r.id) + '</a>'; }
  function rerender() { try { render(); } catch (e) { } }
  function colIndex(s) {
    s = s.toLowerCase().replace(/[^a-z]/g, '');
    var alias = { backlog: 0, todo: 1, ready: 1, inprogress: 2, wip: 2, doing: 2, progress: 2, inreview: 3, review: 3, testing: 3, qa: 3, done: 4, complete: 4, completed: 4, closed: 4 };
    return alias.hasOwnProperty(s) ? alias[s] : -1;
  }
  function navMatch(s) {
    s = s.toLowerCase().replace(/^(the|my)\s+/, '').trim();
    var hit = NAV.find(function (n) { return n.id && (n.id === s || n.label.toLowerCase() === s); }) ||
      NAV.find(function (n) { return n.id && (n.label.toLowerCase().indexOf(s) === 0 || n.label.toLowerCase().indexOf(s) >= 0); });
    if (!hit && /sprint|kanban|board/.test(s)) hit = { id: 'board', label: 'Board (Kanban)' };
    return hit;
  }

  /* ---------- commands ---------- */
  var ID = '([A-Za-z]{1,4}-?[A-Za-z]*-?\\d{3,})';
  var RULES = [
    { re: /^(help|\?|what can you do\??)$/i, fn: helpMsg },
    // "create an incident: printer jammed in HR" / "log a request: new monitor for Ana"
    { re: /^(?:create|log|raise|open|new|report)\s+(?:an?\s+|new\s+)?(incident|ticket|request|user request)\s*(?:[:\-–—]|for|about|that)?\s*(.*)$/i, fn: function (m) {
      var set = /request/i.test(m[1]) ? 'requests' : 'incidents', noun = set === 'requests' ? 'request' : 'incident', title = (m[2] || '').trim();
      if (!title) { input.value = 'create ' + (noun === 'request' ? 'a request' : 'an incident') + ': '; input.focus(); return say('What\u2019s it about? Finish the sentence after the colon, e.g. <b>create an incident: printer jammed in HR</b>.'); }
      var urg = /\b(p1|critical|urgent|down|outage)\b/i.test(title) ? 1 : /\b(p2|high)\b/i.test(title) ? 2 : 3;
      title = title.charAt(0).toUpperCase() + title.slice(1);
      confirmCard('Create a new <b>' + noun + '</b>: “' + E(title) + '” · urgency <b>' + ['', 'Critical', 'High', 'Normal'][urg] + '</b>?', function () {
        if (window.ITSM && ITSM.live()) {
          var body = { title: title, description: title + '\n\nCreated with Floppy.', urgency: urg }; if (set === 'requests') body.requestType = 'service_request';
          return ITSM.create(set, body).then(function (row) { openRec(row.id); return 'Created ' + recLink(row) + ' and opened it.'; });
        }
        var id = (set === 'requests' ? 'REQ' : 'INC') + String(10426 + Math.floor(Math.random() * 500)).padStart(7, '0');
        SETS[set].unshift({ id: id, sub: title, pri: urg, who: 'Unassigned', wc: '#8a96a6', sla: 'New', risk: false, st: 'New', sc: 'new', caller: 'You', org: '—', svc: 'General', team: 'Service Desk', cat: 'Created with Floppy' });
        openRec(id); return 'Created ' + E(id) + ' (demo — not saved).';
      });
    } },
    { re: new RegExp('^move\\s+' + ID + '\\s+to\\s+(.+)$', 'i'), fn: function (m) {
      var key = m[1].toUpperCase(), to = colIndex(m[2]), B = window.ITSM_BOARD;
      if (!B) return say('The board isn\'t loaded yet. Open <a data-fl-go="board">the Sprint Board</a> and try again.');
      if (to < 0) return say('Which column? ' + COLS.map(function (c) { return '<b>' + c + '</b>'; }).join(', ') + '.');
      var f = B.find(key);
      if (!f) return say('I can\'t find <b>' + E(key) + '</b> in ' + E(B.sprint()) + '. Check the number on <a data-fl-go="board">the board</a>.');
      if (f.col === to) return say(E(key) + ' is already in <b>' + COLS[to] + '</b>.');
      confirmCard('Move <b>' + E(key) + '</b> “' + E(f.item[2]) + '” from <b>' + COLS[f.col] + '</b> to <b>' + COLS[to] + '</b>?', function () {
        B.move(key, to); go('board'); return 'Done. ' + E(key) + ' is now in <b>' + COLS[to] + '</b>.';
      });
    } },
    { re: new RegExp('^(?:reassign|route|send)\\s+' + ID + '\\s+to\\s+(?:the\\s+)?(.+?)(?:\\s+team)?$', 'i'), fn: function (m) {
      var f = findRec(m[1]); if (!f) return notFound(m[1]);
      var t = TEAMS.find(function (x) { return x.toLowerCase() === m[2].toLowerCase() || x.toLowerCase().indexOf(m[2].toLowerCase()) === 0; });
      if (!t && !isLive(f.r)) return say('Which team? ' + TEAMS.map(function (x) { return '<b>' + x + '</b>'; }).join(', ') + '.');
      if (isLive(f.r)) {
        var lt = ITSM.teamByName(m[2]);
        if (!lt) return say('I can\u2019t find a team called <b>' + E(m[2]) + '</b>. Teams: ' + ITSM.state.teams.map(function (x) { return '<b>' + E(x.name) + '</b>'; }).join(', ') + '.');
        if (f.r.teamId === lt.id) return say(recLink(f.r) + ' is already with <b>' + E(lt.name) + '</b>.');
        return confirmCard('Reassign ' + recLink(f.r) + ' from <b>' + E(f.r.team) + '</b> to <b>' + E(lt.name) + '</b>?', function () {
          return ITSM.patch(f.r, { team: lt.id }).then(function (row) { rerender(); return recLink(row) + ' is now with <b>' + E(lt.name) + '</b>.'; });
        });
      }
      if (f.r.team === t) return say(recLink(f.r) + ' is already with <b>' + t + '</b>.');
      confirmCard('Reassign ' + recLink(f.r) + ' from <b>' + E(f.r.team) + '</b> to <b>' + t + '</b>?', function () { f.r.team = t; rerender(); return recLink(f.r) + ' is now with <b>' + t + '</b>.'; });
    } },
    { re: new RegExp('^(?:set\\s+)?(?:priority\\s+(?:of\\s+)?)?' + ID + '\\s+(?:priority\\s+)?(?:to\\s+)?p([1-4])$', 'i'), fn: function (m) {
      var f = findRec(m[1]); if (!f) return notFound(m[1]); var p = +m[2];
      if (isLive(f.r)) return confirmCard('Set ' + recLink(f.r) + ' urgency to <b>' + ['', 'Critical', 'High', 'Normal', 'Low'][p] + '</b>? (Priority is worked out from urgency and impact.)', function () {
        return ITSM.patch(f.r, { urgency: p }).then(function (row) { rerender(); return recLink(row) + ' is now <b>P' + row.pri + '</b>.'; });
      });
      confirmCard('Set ' + recLink(f.r) + ' priority from <b>P' + f.r.pri + '</b> to <b>P' + p + '</b>?', function () { f.r.pri = p; rerender(); return recLink(f.r) + ' is now <b>P' + p + '</b>.'; });
    } },
    { re: new RegExp('^(resolve|close)\\s+' + ID + '$', 'i'), fn: function (m) {
      var f = findRec(m[2]); if (!f) return notFound(m[2]);
      if (isLive(f.r)) return confirmCard('Mark ' + recLink(f.r) + ' “' + E(f.r.sub) + '” as <b>Resolved</b>? I\u2019ll ask for the resolution note.', function () {
        return ITSM.resolve(f.r).then(function (row) { rerender(); return row ? recLink(row) + ' is resolved.' : 'OK, not resolved.'; });
      });
      confirmCard('Mark ' + recLink(f.r) + ' “' + E(f.r.sub) + '” as <b>Resolved</b>?', function () { f.r.st = 'Resolved'; f.r.sc = 'resolved'; rerender(); return recLink(f.r) + ' is resolved.'; });
    } },
    { re: new RegExp('^(?:open|show|view|find)?\\s*' + ID + '$', 'i'), fn: function (m) {
      var f = findRec(m[1]); if (!f) return notFound(m[1]);
      openRec(f.r.id); say('Opened ' + recLink(f.r) + ': ' + E(f.r.sub) + ' · P' + f.r.pri + ' · ' + E(f.r.st) + ' · ' + E(f.r.team) + '.');
    } },
    { re: /^(?:how many|count|list|show)\s+(?:open\s+)?(p[1-4]\s+)?(incidents|requests|problems|changes|tasks)/i, fn: function (m) {
      var set = m[2].toLowerCase(), p = m[1] ? +m[1].trim().slice(1) : 0;
      var rows = SETS[set].filter(function (r) { return r.sc !== 'resolved' && (!p || r.pri === p); });
      say('<b>' + rows.length + '</b> open ' + (p ? 'P' + p + ' ' : '') + set + (rows.length ? ':<ul>' + rows.slice(0, 8).map(function (r) { return '<li>' + recLink(r) + ' ' + E(r.sub) + ' · P' + r.pri + ' · ' + E(r.team) + '</li>'; }).join('') + '</ul>' : '.'));
    } },
    { re: /^(?:go to|open|show|take me to)\s+(.+)$/i, fn: function (m) {
      var n = navMatch(m[1]); if (!n) return say('I don\'t have a page called “' + E(m[1]) + '”. Try Incidents, Changes, Board or CMDB.');
      go(n.id); say('Opened <b>' + E(n.label) + '</b>.');
    } },
    { re: /^(build|create|make)\b/i, fn: function () { say('Building new apps, tables or dashboards happens in <a data-fl-go="studio">Builder Studio</a>. I\'ll ask 4 questions there and show a plan before building.'); } },
  ];
  function notFound(id) { say('I can\'t find <b>' + E(id) + '</b>. Record numbers look like INC0010421, CHG0002231 or ITSM-140.'); }
  function helpMsg() {
    say('Here\'s what I can do on any screen:<ul>' +
      '<li><b>create an incident: printer jammed in HR</b> · <b>log a request: new monitor</b></li>' +
      '<li><b>move ITSM-140 to In Review</b> (Sprint Board)</li>' +
      '<li><b>open INC0010421</b> or <b>go to Changes</b></li>' +
      '<li><b>reassign INC0010415 to Deskside</b></li>' +
      '<li><b>set INC0010418 to P1</b> · <b>resolve REQ0008812</b></li>' +
      '<li><b>how many P1 incidents</b> · <b>list open changes</b></li></ul>Changes wait for your Approve.');
  }
  function handle(text) {
    text = text.trim().replace(/[.!]+$/, ''); if (!text) return;
    say(E(text), 'me'); ring.step();
    for (var i = 0; i < RULES.length; i++) { var m = text.match(RULES[i].re); if (m) { RULES[i].fn(m); return; } }
    say('I didn\'t catch that. Type <b>help</b> to see what I can do here, or describe a new build in <a data-fl-go="studio">Builder Studio</a>.');
  }

  panel.querySelector('#flForm').onsubmit = function (e) { e.preventDefault(); var v = input.value; input.value = ''; handle(v); };
  var chips = ['how many P1 incidents', 'create an incident: ', 'list open requests', 'help'];
  var chipBox = panel.querySelector('#flChips');
  chipBox.innerHTML = chips.map(function (c) { return '<button type="button">' + E(c) + '</button>'; }).join('');
  chipBox.querySelectorAll('button').forEach(function (b) { b.onclick = function () { if (/: $/.test(b.textContent)) { input.value = b.textContent; input.focus(); } else handle(b.textContent); }; });

  say('Hi, I\'m <b>Floppy</b>. I\'m here on every screen. Tell me what to do, or tap a suggestion below.');
  var saved = store();
  // Floppy comes out and stays open until you close it with ✕ (remembered). On a phone it would cover
  // the whole app, so there it starts closed the first time; once you open it, it stays open.
  setOpen(saved === null ? window.innerWidth >= 700 : saved !== '0');
})();

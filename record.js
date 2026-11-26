/* record.js — every record form gets: fields in two balanced columns, a Work notes /
   Additional comments journal, and Related items lists. Loads after the main script. */
(function () {
  'use strict';
  var J = {};               // journal per record: key "set:id" → [{t:'work'|'comment'|'system', who, wc, at, text}]
  var JF = 'all';           // journal filter
  var RTAB = {};            // selected related tab per set
  var mode = 'work';        // composer mode

  function all(set) { return (typeof SETS === 'object' && SETS[set]) || []; }
  function pri(p) { return (typeof PRI === 'object' && PRI[p]) || p || '—'; }
  function ago(d) { var m = Math.round((Date.now() - d) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + ' days ago'; }
  function key() { return recSet + ':' + recId; }
  function cur() { return all(recSet).find(function (x) { return x.id === recId; }) || all(recSet)[0] || INC[0]; }
  function live(r) { return !!(r && r.live && window.ITSM && ITSM.live()); }
  function when(iso) { return Date.parse(iso || '') || Date.now(); }
  // Live records: the journal is the real public comments + internal work notes from the service desk.
  function liveJournal(r) {
    var out = [];
    (r.workNotes || []).forEach(function (c) { out.push({ t: 'work', who: c.author || 'Agent', at: when(c.date), text: c.message }); });
    (r.comments || []).forEach(function (c) { out.push({ t: 'comment', who: c.author || 'Agent', at: when(c.date), text: c.message }); });
    if (r.solution) out.push({ t: 'comment', who: 'Resolution', at: when(r.resolvedAt), text: r.solution });
    if (r.createdAt) out.push({ t: 'system', who: 'System', at: when(r.createdAt), text: 'Created' + (r.team && r.team !== 'Unassigned' ? ' and assigned to ' + r.team : '') + '.' });
    return out;
  }
  function seed(r) {
    if (live(r)) return liveJournal(r);
    var k = key(); if (J[k]) return J[k];
    var now = Date.now(), isCi = recSet === 'assets' || recSet === 'cmdb';
    J[k] = isCi ? [
      { t: 'system', who: 'System', at: now - 864e5 * 3, text: 'Record created by discovery.' },
      { t: 'work', who: r.who || 'Shaheen Arif', wc: r.wc, at: now - 36e5 * 5, text: 'Verified owner and location during audit.' }
    ] : [
      { t: 'system', who: 'System', at: now - 72e5, text: 'Created from Portal and assigned to ' + (r.team || 'Service Desk') + '.' },
      { t: 'work', who: 'Floppy', wc: '#12a97e', at: now - 18 * 6e4, text: 'Correlated with CHG0002231 (same CI, completed 2h ago). Score 82/100.' },
      { t: 'comment', who: r.who || 'Agent', wc: r.wc, at: now - 14 * 6e4, text: 'Identified a likely cause, working on it. Update within the hour.' }
    ];
    return J[k];
  }

  /* ---------- fields: balanced two columns ---------- */
  function fields(r) {
    var e = r.extra || {}, isCi = recSet === 'assets' || recSet === 'cmdb';
    var list = isCi ? [
      ['Class', r.cat], ['Owner', r.who, 'who'], ['Model', e.model], ['State', r.st],
      ['Serial / Key', e.serial], ['Linked service', r.svc], ['Warranty / Renewal', e.warranty], ['Location', e.loc]
    ] : [
      ['Number', r.id], ['Status', r.st], ['Caller', r.caller], ['Priority', pri(r.pri)],
      ['Organization', r.org], ['Assignment group', r.team], ['Service', r.svc], ['Assigned to', r.who, 'who'],
      ['Category', r.cat], [recSet === 'changes' ? 'CAB' : 'SLA', r.sla, 'sla']
    ];
    var html = list.map(function (f) {
      var v = f[1] == null || f[1] === '' ? '—' : f[1];
      var inner = f[2] === 'who' && v !== '—' ? avatar(v, r.wc) + ' ' + esc(v) : f[2] === 'sla' ? '<span class="sla ' + (r.risk ? 'risk' : 'ok') + '">' + esc(v) + '</span>' : esc(v);
      return '<div class="rf"><label>' + f[0] + '</label><div class="fv">' + inner + '</div></div>';
    }).join('');
    var desc = live(r) || r.desc != null ? (r.desc || (r._detail || r.readOnly ? 'No description.' : 'Loading…')) : isCi ? (r.sub + ' — ' + (r.cat || '') + (r.svc ? ', supports ' + r.svc : '') + '.') : (r.sub + '. Reported via the self-service portal; impact on ' + (r.org || 'the business') + '.');
    return '<div class="rf-grid">' + html + '<div class="rf full"><label>Description</label><div class="fv" style="font-weight:500;white-space:pre-wrap">' + esc(desc) + '</div></div>' +
      (r.solution ? '<div class="rf full"><label>Resolution</label><div class="fv" style="font-weight:500;white-space:pre-wrap">' + esc(r.solution) + '</div></div>' : '') + '</div>';
  }

  /* ---------- work notes / comments ---------- */
  function journal(r) {
    var items = seed(r).slice().sort(function (a, b) { return b.at - a.at; })
      .filter(function (j) { return JF === 'all' || j.t === JF; });
    var lbl = { work: 'Work note · internal', comment: 'Additional comment · visible to caller', system: 'System' };
    return '<div class="fieldset rs"><div class="fs-h" style="display:flex;align-items:center;gap:10px">Work notes &amp; activity' +
      '<span style="margin-left:auto;display:flex;gap:6px">' + [['all', 'All'], ['work', 'Work notes'], ['comment', 'Comments'], ['system', 'System']].map(function (f) {
        return '<button class="chip jf' + (JF === f[0] ? ' on' : '') + '" data-jf="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</span></div>' +
      '<div style="padding:14px 18px 6px"><div class="jtabs"><button data-jm="work" class="' + (mode === 'work' ? 'on' : '') + '" title="Only your team sees work notes">🔒 Work notes</button><button data-jm="comment" class="' + (mode === 'comment' ? 'on' : '') + '" title="The caller sees and gets emailed additional comments">💬 Additional comments</button></div>' +
      '<textarea id="jText" class="jtext" placeholder="' + (mode === 'work' ? 'Add a work note — internal, only your team sees it…' : 'Add a comment — the caller will see this and get an email…') + '"></textarea>' +
      '<div style="display:flex;align-items:center;gap:10px;margin-top:8px"><span class="jhint">' + (mode === 'work' ? '🔒 Internal' : '👁 Visible to ' + esc(r.caller || 'the caller')) + ' · Ctrl+Enter to post</span><button class="btn teal" id="jPost" style="margin-left:auto">Post ' + (mode === 'work' ? 'work note' : 'comment') + '</button></div></div>' +
      '<div class="activity">' + (items.length ? items.map(function (j) {
        return '<div class="act ' + (j.t === 'comment' ? 'cust' : '') + '">' + avatar(j.who === 'System' ? '—' : j.who, j.wc) + '<div style="min-width:0"><div class="who">' + esc(j.who) +
          ' <span class="tm">· ' + ago(j.at) + ' · ' + lbl[j.t] + '</span></div><div style="white-space:pre-wrap">' + esc(j.text) + '</div></div></div>';
      }).join('') : '<div style="color:var(--muted);padding:12px 0;font-size:13px">Nothing here yet.</div>') + '</div></div>';
  }

  /* ---------- related items ---------- */
  function rel(r) {
    var I = all('incidents'), C = all('changes'), P = all('problems'), T = all('tasks'), Q = all('requests'), CI = all('cmdb');
    var pick = function (arr, n, skip) { return arr.filter(function (x) { return x.id !== skip; }).slice(0, n); };
    var map = {
      incidents: [['Related changes', 'changes', pick(C, 2)], ['Problem', 'problems', pick(P, 1)], ['Child incidents', 'incidents', pick(I, 2, r.id)], ['Tasks', 'tasks', pick(T, 2)], ['Affected CIs', 'cmdb', pick(CI, 2)]],
      requests: [['Fulfilment tasks', 'tasks', pick(T, 2)], ['Related incidents', 'incidents', pick(I, 1)], ['Affected CIs', 'cmdb', pick(CI, 1)]],
      problems: [['Incidents', 'incidents', pick(I, 3)], ['Changes (fix)', 'changes', pick(C, 1)], ['Tasks', 'tasks', pick(T, 1)], ['Affected CIs', 'cmdb', pick(CI, 2)]],
      changes: [['Change tasks', 'tasks', pick(T, 2)], ['Incidents caused', 'incidents', pick(I, 1)], ['Problems fixed', 'problems', pick(P, 1)], ['Affected CIs', 'cmdb', pick(CI, 3)]],
      tasks: [['Parent', 'incidents', pick(I, 1)], ['Sibling tasks', 'tasks', pick(T, 2, r.id)], ['Affected CIs', 'cmdb', pick(CI, 1)]],
      assets: [['Open incidents', 'incidents', pick(I, 2)], ['Changes', 'changes', pick(C, 1)], ['Requests', 'requests', pick(Q, 1)]],
      cmdb: [['Open incidents', 'incidents', pick(I, 2)], ['Changes', 'changes', pick(C, 2)], ['Depends on', 'cmdb', pick(CI, 2, r.id)], ['Problems', 'problems', pick(P, 1)]]
    };
    if (live(r)) {
      var same = function (set, f) { return all(set).filter(function (x) { return x.id !== r.id && f(x); }).slice(0, 6); };
      map[recSet] = [
        ['Same caller', 'incidents', same('incidents', function (x) { return r.caller !== '—' && x.caller === r.caller; }).concat(same('requests', function (x) { return r.caller !== '—' && x.caller === r.caller; })).slice(0, 6)],
        ['Same team, open', recSet === 'requests' ? 'requests' : 'incidents', same(recSet === 'requests' ? 'requests' : 'incidents', function (x) { return r.team !== 'Unassigned' && x.team === r.team && !/^(resolved|closed)/i.test(x.st); })],
        ['Recent changes', 'changes', all('changes').slice(0, 5)]
      ];
    }
    var tabs = map[recSet] || map.incidents, sel = Math.min(RTAB[recSet] || 0, tabs.length - 1), t = tabs[sel];
    var cols = (META[t[1]] || META.incidents).cols;
    var relHelp = live(r) ? 'Click a row to open it. These lists are worked out from the caller, team and recent changes.' : null;
    return '<div class="fieldset rs"><div class="fs-h">Related items</div>' +
      '<div class="rtabs2">' + tabs.map(function (x, i) { return '<button data-rt="' + i + '" class="' + (i === sel ? 'on' : '') + '">' + x[0] + ' <span class="n">' + x[2].length + '</span></button>'; }).join('') + '</div>' +
      (t[2].length ? '<div class="tbl-wrap"><table><thead><tr>' + cols.map(function (c) { return '<th>' + c + '</th>'; }).join('') + '</tr></thead><tbody>' +
        t[2].map(function (x) { return '<tr data-rel="' + t[1] + '" data-rid="' + esc(x.id) + '" title="Open ' + esc(x.id) + '"><td><span class="idlink">' + esc(x.id) + '</span></td><td>' + esc(x.sub || '') + '</td><td>' + esc(String(t[1] === 'cmdb' || t[1] === 'assets' ? (x.cat || '') : pri(x.pri))) + '</td><td>' + esc(x.who || '') + '</td><td>' + esc(x.sla || '') + '</td><td><span class="stt ' + (x.sc || '') + '">' + esc(x.st || '') + '</span></td></tr>'; }).join('') +
        '</tbody></table></div>' : '<div style="padding:16px 18px;color:var(--muted);font-size:13px">No related ' + t[0].toLowerCase() + '.</div>') +
      '<div class="help" style="margin:12px 18px 16px">💡 ' + (relHelp || 'Click a row to open it. To link more, tell Floppy: <b>"link ' + esc(r.id) + ' to CHG0002231"</b>.') + '</div></div>';
  }

  /* ---------- styles ---------- */
  var css = document.createElement('style');
  css.textContent =
    '.rf-grid{display:grid;grid-template-columns:1fr 1fr;column-gap:56px;padding:4px 22px 10px}' +
    '@media (max-width:760px){.rf-grid{grid-template-columns:1fr}}' +
    '.rf{padding:12px 0;border-bottom:1px solid var(--border);display:grid;grid-template-columns:40% 1fr;gap:12px;align-items:center}' +
    '.rf label{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted)}' +
    '.rf .fv{font-weight:600;display:flex;align-items:center;gap:8px;min-width:0;overflow-wrap:anywhere}' +
    '.rf.full{grid-column:1/-1;grid-template-columns:20% 1fr;border-bottom:0}' +
    '@media (max-width:760px){.rf.full{grid-template-columns:40% 1fr}}' +
    '.rs{margin-top:18px}' +
    '.jtabs{display:flex;gap:4px;margin-bottom:8px}.jtabs button{background:none;border:1px solid var(--border);border-radius:8px;padding:6px 12px;font-weight:700;font-size:12.5px;color:var(--muted);cursor:pointer}' +
    '.jtabs button.on{border-color:var(--teal);color:var(--teal-d);background:var(--teal-soft)}' +
    '.jtext{width:100%;min-height:84px;border:1px solid var(--border-2,var(--border));border-radius:9px;padding:10px 12px;background:var(--surface-2);color:var(--fg);font:inherit;resize:vertical;outline:none}' +
    '.jtext:focus{border-color:var(--teal)}.jhint{font-size:12px;color:var(--muted)}' +
    '.chip.jf{padding:3px 10px;font-size:11.5px}.chip.jf.on{border-color:var(--teal);color:var(--teal-d)}' +
    '.rtabs2{display:flex;gap:2px;padding:0 12px;border-bottom:1px solid var(--border);overflow-x:auto}' +
    '.rtabs2 button{background:none;border:0;border-bottom:2px solid transparent;padding:11px 12px;font-weight:700;font-size:13px;color:var(--muted);cursor:pointer;white-space:nowrap}' +
    '.rtabs2 button.on{color:var(--teal-d);border-bottom-color:var(--teal)}.rtabs2 .n{font-size:10.5px;background:var(--surface-2);border-radius:8px;padding:1px 6px}' +
    'tr[data-rel]{cursor:pointer}tr[data-rel]:hover td{background:var(--surface-2)}';
  document.head.appendChild(css);

  /* ---------- the form ---------- */
  vRecord = function () {
    var r = cur(), m = META[recSet] || META.incidents, isCi = recSet === 'assets' || recSet === 'cmdb';
    return '<div class="banner" data-v="' + recSet + '">← Back to ' + m.title + '</div>' +
      '<div class="rec-top"><div class="meta"><h1>' + esc(r.sub) + '</h1><p class="sub"><span class="idlink">' + esc(r.id) + '</span> · ' + (isCi ? esc(r.cat || '') : r.createdAt ? 'opened ' + ago(when(r.createdAt)) + (r.cat ? ' · ' + esc(r.cat) : '') : 'opened 2h ago · origin Portal') + '</p></div>' +
      '<div class="r" style="margin-left:auto;display:flex;gap:9px;align-items:center">' + (isCi ? '' : '<span class="pill p' + r.pri + '" style="align-self:center">' + pri(r.pri) + '</span>') +
      '<span class="stt ' + (r.sc || '') + '" style="align-self:center">' + esc(r.st || '') + '</span><button class="btn ghost" aria-label="More actions" title="More actions">⋯</button>' + (isCi || r.readOnly || (r.live && recSet === 'changes') ? '' : '<button class="btn teal">Resolve</button>') + '</div></div>' +
      '<div class="fieldset"><div class="fs-h">' + (isCi ? 'Asset details' : 'Details') + '</div>' + fields(r) + '</div>' +
      journal(r) + rel(r) +
      '<div class="help" style="margin-top:14px">💡 Say to Floppy: <b>"reassign ' + r.id + ' to ' + (isCi ? 'procurement' : 'the network team') + '"</b> — it drafts the change for your approval.</div>';
  };

  function post() {
    var ta = document.getElementById('jText'); var text = (ta && ta.value || '').trim();
    if (!text) { if (ta) { ta.focus(); ta.style.borderColor = 'var(--crit)'; } return; }
    var r = cur(), btn = document.getElementById('jPost');
    if (live(r)) {
      if (!ITSM.writable(recSet) || r.readOnly) { toast('This record is read-only here'); return; }
      if (btn) { btn.disabled = true; btn.textContent = 'Posting…'; }
      ITSM.note(r, text, mode === 'work').then(function () {
        render(); toast(mode === 'work' ? 'Work note saved (internal)' : 'Comment saved — visible to the caller');
      }, function (e) {
        if (btn) { btn.disabled = false; btn.textContent = 'Post'; }
        toast('Not saved: ' + ITSM.errText(e));
      });
      return;
    }
    seed(r).push({ t: mode, who: (typeof meName === 'function' ? meName() : 'You'), wc: '#12a97e', at: Date.now(), text: text });
    render(); toast((mode === 'work' ? 'Work note added' : 'Comment added') + (window.ITSM && ITSM.mode() !== 'live' ? ' (demo — not saved)' : ''));
  }
  function wire() {
    if (view !== 'record') return;
    document.querySelectorAll('[data-jf]').forEach(function (b) { b.onclick = function () { JF = b.dataset.jf; render(); }; });
    document.querySelectorAll('[data-jm]').forEach(function (b) { b.onclick = function () { var keep = (document.getElementById('jText') || {}).value || ''; mode = b.dataset.jm; render(); var t = document.getElementById('jText'); if (t) { t.value = keep; t.focus(); } }; });
    var p = document.getElementById('jPost'); if (p) p.onclick = post;
    var t = document.getElementById('jText'); if (t) t.onkeydown = function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) post(); };
    document.querySelectorAll('[data-rt]').forEach(function (b) { b.onclick = function () { RTAB[recSet] = +b.dataset.rt; render(); }; });
    document.querySelectorAll('tr[data-rel]').forEach(function (tr) { tr.onclick = function () { recSet = tr.dataset.rel; recId = tr.dataset.rid; go('record'); window.scrollTo(0, 0); var c = document.querySelector('.canvas'); if (c) c.scrollTop = 0; }; });
  }
  // state changes (Resolve, Reopen, hold…) are logged in the journal
  var lastSt = {};
  var _render = render;
  render = function () {
    if (view === 'record') { try { var r = cur(), k = key(); if (live(r)) { lastSt[k] = r.st; } else seed(r); if (!live(r) && lastSt[k] && lastSt[k] !== r.st) J[k].push({ t: 'system', who: 'System', at: Date.now(), text: 'Status changed from ' + lastSt[k] + ' to ' + r.st + ' by Shaheen Arif.' }); lastSt[k] = r.st; } catch (e) { } }
    var o = _render.apply(this, arguments); try { wire(); } catch (e) { console.warn('record', e); } return o;
  };
  if (view === 'record') render();
})();

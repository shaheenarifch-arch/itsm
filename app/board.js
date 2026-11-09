/* board.js — makes the Sprint Board work: sprint picker, New story, story details,
   move between columns (drag & drop or "Move to"), sprint progress. Loads after the main script. */
(function () {
  'use strict';
  var COLS = BOARD.map(function (c) { return { n: c.n, c: c.c }; });
  var PEOPLE = { SA: ['Shaheen Arif', '#12a97e'], TC: ['Talha Choudary', '#3e7bfa'], RM: ['R. Mehta', '#f08c3a'], SM: ['S. Malik', '#8b5cf6'] };
  function cols(spec) { return COLS.map(function (c, i) { return { n: c.n, c: c.c, items: spec[i] || [] }; }); }
  var it = function (k, ty, t, pts, who) { return [k, ty, t, pts, who, PEOPLE[who][1]]; };
  var SPRINTS = {
    'Sprint 22': { dates: 'Oct 6 – Oct 17', state: 'Closed', board: cols([[], [], [], [], [it('ITSM-061', 'Story', 'Incident list view with sorting', 5, 'TC'), it('ITSM-064', 'Bug', 'Dark mode contrast on pills', 2, 'RM'), it('ITSM-070', 'Story', 'CMDB CI form', 8, 'SA')]]) },
    'Sprint 23': { dates: 'Oct 20 – Oct 31', state: 'Closed', board: cols([[], [], [], [], [it('ITSM-077', 'Story', 'Service Catalog grid', 5, 'SA'), it('ITSM-081', 'Enhancement', 'Global search opens modules', 3, 'TC'), it('ITSM-085', 'Bug', 'Modal scroll on mobile', 2, 'RM'), it('ITSM-088', 'Story', 'Users & Groups page', 5, 'SM')]]) },
    'Sprint 24': { dates: 'Nov 3 – Nov 14', state: 'Active', board: BOARD },
    'Sprint 25': { dates: 'Nov 17 – Nov 28', state: 'Planned', board: cols([[it('ITSM-160', 'Epic', 'Asset Management module', 21, 'SA'), it('ITSM-162', 'Story', 'Personas & impersonation', 8, 'TC')], [it('ITSM-158', 'Story', 'Floppy connects to real builder', 13, 'SA')], [], [], []]) }
  };
  var cur = 'Sprint 24', seq = 170;
  function board() { return SPRINTS[cur].board; }
  function find(key) { var b = board(); for (var i = 0; i < b.length; i++) for (var j = 0; j < b[i].items.length; j++) if (b[i].items[j][0] === key) return { col: i, idx: j, item: b[i].items[j] }; return null; }
  window.ITSM_BOARD = { find: function (k) { return find(k); }, move: function (k, t) { move(k, t); }, sprint: function () { return cur; } };
  function move(key, to) { var f = find(key); if (!f || f.col === to) return; board()[f.col].items.splice(f.idx, 1); board()[to].items.push(f.item); render(); toast(key + ' → ' + COLS[to].n); }

  var css = document.createElement('style');
  css.textContent = '.scard{cursor:grab}.scard:hover{box-shadow:0 0 0 2px var(--teal) inset}.col.drop{outline:2px dashed var(--teal);outline-offset:-4px}' +
    '.sp-bar{display:flex;gap:18px;align-items:center;flex-wrap:wrap;background:var(--surface);border:1px solid var(--border);border-radius:var(--r);padding:12px 16px;margin-bottom:14px;font-size:13px}' +
    '.sp-bar .bar{flex:1;min-width:160px;height:8px;background:var(--surface-2);border-radius:6px;overflow:hidden}.sp-bar .bar i{display:block;height:100%;background:var(--teal)}' +
    '.col-empty{font-size:12px;color:var(--muted);padding:10px;text-align:center;border:1px dashed var(--border);border-radius:10px}';
  document.head.appendChild(css);

  vBoard = function () {
    var S = SPRINTS[cur], b = board(), all = [].concat.apply([], b.map(function (c) { return c.items; }));
    var total = all.reduce(function (s, x) { return s + x[3]; }, 0), done = b[b.length - 1].items.reduce(function (s, x) { return s + x[3]; }, 0);
    var pct = total ? Math.round(100 * done / total) : 0;
    return '<div class="page-h"><div><h1>Sprint Board</h1><p class="sub">Jira-style Kanban · Epics → Stories → Enhancements → Bugs · ' + cur + ' (' + S.state.toLowerCase() + ')</p></div>' +
      '<div class="r"><select id="spPick" class="btn ghost" style="cursor:pointer" title="Switch sprint — past sprints are read-only history, the planned sprint can be filled from the backlog">' +
      Object.keys(SPRINTS).map(function (k) { return '<option ' + (k === cur ? 'selected' : '') + '>' + k + ' · ' + SPRINTS[k].state + '</option>'; }).join('') + '</select>' +
      '<button class="btn teal" id="spNew" title="Add a story, bug, enhancement or epic to this sprint">＋ New story</button></div></div>' +
      '<div class="sp-bar"><b>' + cur + '</b><span>' + S.dates + '</span><span>' + all.length + ' items · ' + done + '/' + total + ' pts done</span><div class="bar"><i style="width:' + pct + '%"></i></div><b>' + pct + '%</b></div>' +
      '<div class="board">' + b.map(function (col, ci) {
        return '<div class="col" data-col="' + ci + '"><div class="col-h"><span class="dotc" style="background:' + col.c + '"></span>' + col.n + '<span class="n">' + col.items.length + '</span></div>' +
          (col.items.length ? col.items.map(function (x) { return '<div class="scard" draggable="true" data-key="' + x[0] + '" title="Click for details · drag to move"><span class="s-type" style="color:' + BTYPE[x[1]] + '">' + x[1] + '</span><div class="s-title">' + esc(x[2]) + '</div><div class="s-foot"><span class="s-key">' + x[0] + '</span><span class="pts">' + x[3] + ' pts</span>' + avatar(x[4], x[5]) + '</div></div>'; }).join('') : '<div class="col-empty">Drop items here</div>') + '</div>';
      }).join('') + '</div>' +
      '<div class="help" style="margin-top:14px;max-width:760px">💡 Drag a card to another column, or click it to see details and move it. Or tell Floppy: <b>"move ITSM-140 to In Review"</b>.</div>';
  };

  function modal(html) {
    var m = document.getElementById('ticketModal');
    if (!m) { m = document.createElement('div'); m.id = 'ticketModal'; m.className = 'modal-wrap'; document.body.appendChild(m); }
    m.innerHTML = '<div class="modal">' + html + '</div>'; m.classList.add('open');
    var close = function () { m.classList.remove('open'); };
    m.onclick = function (e) { if (e.target === m) close(); };
    m.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = close; });
    return { m: m, close: close };
  }
  function newStory() {
    var x = modal('<div class="modal-h"><b>New item · ' + cur + '</b><button class="ic-btn" data-close style="border:none">✕</button></div><div class="modal-b">' +
      '<label class="mfield"><span>Title</span><input id="nsT" placeholder="What needs to be done?"></label>' +
      '<div style="display:flex;gap:12px;flex-wrap:wrap"><label class="mfield" style="flex:1;min-width:120px"><span>Type</span><select id="nsTy">' + Object.keys(BTYPE).map(function (t) { return '<option' + (t === 'Story' ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></label>' +
      '<label class="mfield" style="flex:1;min-width:90px"><span>Points</span><select id="nsP">' + [1, 2, 3, 5, 8, 13, 21].map(function (p) { return '<option' + (p === 3 ? ' selected' : '') + '>' + p + '</option>'; }).join('') + '</select></label>' +
      '<label class="mfield" style="flex:1;min-width:140px"><span>Assignee</span><select id="nsW">' + Object.keys(PEOPLE).map(function (k) { return '<option value="' + k + '">' + PEOPLE[k][0] + '</option>'; }).join('') + '</select></label></div>' +
      '<label class="mfield"><span>Column</span><select id="nsC">' + COLS.map(function (c, i) { return '<option value="' + i + '"' + (i === 1 ? ' selected' : '') + '>' + c.n + '</option>'; }).join('') + '</select></label>' +
      '<div class="help">Story points: 1–3 small, 5–8 medium, 13+ large (consider splitting).</div></div>' +
      '<div class="modal-f"><button class="btn ghost" data-close>Cancel</button><button class="btn teal" id="nsGo">Add to ' + cur + '</button></div>');
    var t = document.getElementById('nsT'); t.focus();
    document.getElementById('nsGo').onclick = function () {
      var title = (t.value || '').trim(); if (!title) { t.focus(); t.style.borderColor = 'var(--crit)'; return; }
      var who = document.getElementById('nsW').value, key = 'ITSM-' + (++seq);
      board()[+document.getElementById('nsC').value].items.push([key, document.getElementById('nsTy').value, title, +document.getElementById('nsP').value, who, PEOPLE[who][1]]);
      x.close(); render(); toast(key + ' added to ' + cur);
      setTimeout(function () { var c = document.querySelector('[data-key="' + key + '"]'); if (c) { c.style.outline = '3px solid var(--teal)'; c.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }, 60);
    };
    t.onkeydown = function (e) { if (e.key === 'Enter') document.getElementById('nsGo').click(); };
  }
  function details(key) {
    var f = find(key); if (!f) return; var s = f.item, who = PEOPLE[s[4]] ? PEOPLE[s[4]][0] : s[4];
    var x = modal('<div class="modal-h"><b>' + s[0] + ' · ' + esc(s[2]) + '</b><button class="ic-btn" data-close style="border:none">✕</button></div><div class="modal-b">' +
      '<div class="f-rows" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;font-size:13.5px">' +
      [['Type', s[1]], ['Points', s[3]], ['Assignee', who], ['Sprint', cur], ['Status', COLS[f.col].n]].map(function (r) { return '<div><div style="color:var(--muted);font-size:12px">' + r[0] + '</div><b>' + esc(String(r[1])) + '</b></div>'; }).join('') + '</div>' +
      '<label class="mfield" style="margin-top:14px"><span>Move to</span><select id="mvC">' + COLS.map(function (c, i) { return '<option value="' + i + '"' + (i === f.col ? ' selected' : '') + '>' + c.n + '</option>'; }).join('') + '</select></label></div>' +
      '<div class="modal-f"><button class="btn ghost" data-close>Close</button><button class="btn teal" id="mvGo">Save</button></div>');
    document.getElementById('mvGo').onclick = function () { x.close(); move(key, +document.getElementById('mvC').value); };
  }
  function wire() {
    if (view !== 'board') return;
    var p = document.getElementById('spPick'); if (p) p.onchange = function () { cur = p.value.split(' · ')[0]; render(); toast('Showing ' + cur); };
    var n = document.getElementById('spNew'); if (n) n.onclick = newStory;
    document.querySelectorAll('.scard[data-key]').forEach(function (c) {
      c.onclick = function () { details(c.dataset.key); };
      c.ondragstart = function (e) { e.dataTransfer.setData('text/plain', c.dataset.key); e.dataTransfer.effectAllowed = 'move'; };
    });
    document.querySelectorAll('.col[data-col]').forEach(function (col) {
      col.ondragover = function (e) { e.preventDefault(); col.classList.add('drop'); };
      col.ondragleave = function () { col.classList.remove('drop'); };
      col.ondrop = function (e) { e.preventDefault(); col.classList.remove('drop'); move(e.dataTransfer.getData('text/plain'), +col.dataset.col); };
    });
  }
  var _render = render;
  render = function () { var o = _render.apply(this, arguments); try { wire(); } catch (e) { console.warn('board', e); } return o; };
  if (view === 'board') render();
})();

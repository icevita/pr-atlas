'use strict';
/* PR Atlas live demo: draws the sample pull request's diff and plays the part of the GitHub tab for the panel
 * (jumps to files and lines, reports the file on screen, keeps the Viewed boxes), the way content.js does on github.com. */
(() => {
  const D = window.PA_DEMO;
  const $ = id => document.getElementById(id);
  const files = $('files'), pane = $('pr'), stage = $('stage'), side = $('side');
  let panel = $('panel'), wide = null, wideReady = null;
  const PANEL = 'ext/src/panel.html?tab=1';

  // ---------- the diff ----------
  function parse(diff) {
    const out = [];
    for (const part of diff.split(/^diff --git /m).slice(1)) {
      const lines = part.split('\n');
      const path = lines[0].split(' b/')[1];
      const f = { path, status: /^new file/m.test(part) ? 'added' : /^deleted file/m.test(part) ? 'deleted' : 'modified', rows: [], add: 0, del: 0 };
      let o = 0, n = 0, inHunk = false;
      for (const l of lines.slice(1)) {
        const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(l);
        if (h) { o = +h[1]; n = +h[2]; inHunk = true; f.rows.push({ k: 'h', s: l }); continue; }
        if (!inHunk || l === '') continue;
        const k = l[0], s = l.slice(1);
        if (k === '+') { f.rows.push({ k: 'a', o: '', n: n++, s }); f.add++; }
        else if (k === '-') { f.rows.push({ k: 'd', o: o++, n: '', s }); f.del++; }
        else if (k === ' ') f.rows.push({ k: 'c', o: o++, n: n++, s });
      }
      out.push(f);
    }
    return out;
  }
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const FILES = parse(D.diff), byPath = new Map();
  const viewed = new Set();

  function draw() {
    if (FILES.length === 17) { $('size').href = '?size=2000'; $('size').textContent = 'Try 2,000 files'; document.title = 'PR Atlas | Explore a 17-file sample PR'; }
    $('pr-title').textContent = D.title;
    $('pr-author').textContent = D.author;
    $('pr-branch').textContent = D.head;
    const add = FILES.reduce((a, f) => a + f.add, 0), del = FILES.reduce((a, f) => a + f.del, 0);
    $('pr-stats').textContent = FILES.length.toLocaleString('en-US') + ' files changed, +' + add + ' −' + del;
    for (const f of FILES) {
      const box = el('section', 'file'); box.dataset.path = f.path;
      const head = el('div', 'fh');
      const lab = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.setAttribute('aria-label', 'Viewed ' + f.path);
      cb.addEventListener('change', () => { setViewed(f.path, cb.checked); send({ type: 'viewed-page', path: f.path, viewed: cb.checked }); });
      lab.append(cb, document.createTextNode('Viewed'));
      const counts = el('span', 'st'); counts.append(el('span', 'ad', '+' + f.add), document.createTextNode(' '), el('span', 'dl', '−' + f.del));
      head.append(el('span', 'path', f.path), el('span', 'st', f.status === 'added' ? 'new' : ''), counts, lab);
      const body = el('div', 'diff');
      let toks = null;
      try { toks = Highlight.lines(f.rows.map(r => r.k === 'h' ? '' : r.s), f.path); } catch {}
      f.rows.forEach((r, i) => {
        const row = el('div', 'ln ' + r.k);
        if (r.k === 'h') { row.append(el('span', 'n'), el('span', 'n'), el('span', 'k'), el('span', '', r.s)); body.append(row); return; }
        const code = el('span');
        if (toks && r.s) code.append(Highlight.render(toks[i])); else code.textContent = r.s || ' ';
        row.append(el('span', 'n', r.o), el('span', 'n', r.n), el('span', 'k', r.k === 'a' ? '+' : r.k === 'd' ? '−' : ''), code);
        if (r.n !== '') row.dataset.r = r.n;
        if (r.o !== '') row.dataset.l = r.o;
        body.append(row);
      });
      box.append(head, body);
      files.append(box);
      byPath.set(f.path, { box, cb, label: lab });
    }
  }
  function setViewed(path, on) {
    const f = byPath.get(path); if (!f) return false;
    on ? viewed.add(path) : viewed.delete(path);
    f.cb.checked = on; f.label.classList.toggle('on', on);
    return true;
  }

  // ---------- jumps: the file, then the lines, lit up like a linked line on GitHub ----------
  function jump(path, line, end) {
    const f = byPath.get(path); if (!f) return 'missing';
    files.querySelectorAll('.ln.hl').forEach(r => r.classList.remove('hl'));
    let target = f.box;
    if (line) {
      const side = line[0] === 'L' ? 'l' : 'r', a = +line.slice(1), b = +(end || a);
      const rows = [...f.box.querySelectorAll('.ln[data-' + side + ']')].filter(r => +r.dataset[side] >= a && +r.dataset[side] <= b);
      rows.forEach(r => r.classList.add('hl'));
      if (rows[0]) target = rows[0];
    }
    jumping = Date.now();
    scrollToEl(target, target === f.box ? 8 : 120);
    current = null; // report where the jump lands once it settles
    onScroll();
    return 'ok';
  }
  // in the narrow layout the page itself scrolls, not the diff pane
  const narrow = () => matchMedia('(max-width:820px)').matches;
  function paneScrollTo(top) {
    if (narrow()) window.scrollTo({ top: pane.offsetTop + top, behavior: 'smooth' });
    else pane.scrollTo({ top, behavior: 'smooth' });
  }
  // put an element `gap` px below the top of whatever scrolls (the diff pane, or the page when narrow)
  function scrollToEl(node, gap) {
    const r = node.getBoundingClientRect();
    if (narrow()) window.scrollTo({ top: window.scrollY + r.top - gap - 20, behavior: 'smooth' });
    else pane.scrollTo({ top: pane.scrollTop + r.top - pane.getBoundingClientRect().top - gap, behavior: 'smooth' });
  }

  // ---------- following: which file fills the screen ----------
  let current = null, jumping = 0, followTimer = 0;
  function onScreen() {
    const line = narrow() ? 140 : pane.getBoundingClientRect().top + 120;
    let lo = 0, hi = FILES.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (byPath.get(FILES[mid].path).box.getBoundingClientRect().bottom > line) hi = mid;
      else lo = mid + 1;
    }
    return FILES[lo].path;
  }
  function onScroll() {
    clearTimeout(followTimer);
    // our own jump is still scrolling: report only where it lands, like content.js on GitHub
    const settle = Math.max(120, jumping + 900 - Date.now());
    followTimer = setTimeout(() => {
      const p = onScreen();
      if (p === current) return;
      current = p;
      send({ type: 'viewing', path: p, frag: null, user: true });
    }, settle);
  }

  // ---------- messages from the panel (what chrome.tabs.sendMessage would deliver to content.js) ----------
  function answerTab(msg) {
    switch (msg?.type) {
      case 'meta': return { title: D.title, body: D.body };
      case 'viewing-get': return { type: 'viewing', path: current || onScreen(), frag: null, user: false };
      case 'jump': return jump(msg.path, msg.line, msg.end);
      case 'viewed-get': return Object.fromEntries((msg.paths || []).filter(p => byPath.has(p)).map(p => [p, viewed.has(p)]));
      case 'viewed-set': { const done = [], missing = []; for (const it of msg.items || []) (setViewed(it.path, !!it.on) ? done : missing).push(it.path); return { done, missing }; }
      case 'warm': return true;
      case 'team-comments': return { comments: [], author: null };
      case 'command': if (msg.name === 'collapse') { closeWide(); return true; } return false;
    }
    return undefined;
  }
  async function answer(method, msg) {
    if (method === 'tab') return answerTab(msg);
    if (method === 'expand') return openWide();
    return undefined;
  }
  addEventListener('message', async e => {
    const d = e.data;
    if (d && d.pa === 'wide-ready' && wide && e.source === wide.contentWindow) { wideReady?.(); return; }
    if (!d || d.paDemo !== 'ask') return;
    const value = await answer(d.method, d.msg);
    e.source?.postMessage({ paDemo: 'reply', id: d.id, value }, '*');
  });
  function send(msg) {
    for (const f of [panel, wide]) if (f) f.contentWindow?.postMessage({ paDemo: 'event', msg }, '*');
  }

  // ---------- full screen: the same panel, wide, over the demo ----------
  function openWide() {
    if (wide) return Promise.resolve({ ok: true });
    wide = el('iframe', 'wide-frame'); wide.title = 'PR Atlas full screen'; wide.setAttribute('allow', 'clipboard-write');
    wide.src = 'ext/src/panel.html?wide=1&tab=1';
    stage.append(wide);
    return new Promise(resolve => {
      const t = setTimeout(() => { wideReady = null; resolve({ ok: false, error: 'frame' }); }, 6000);
      wideReady = () => { clearTimeout(t); wideReady = null; stage.classList.add('wide'); wide.focus(); resolve({ ok: true }); };
    });
  }
  function closeWide() {
    if (!wide) return;
    wide.remove(); wide = null; stage.classList.remove('wide');
    reloadPanel();
  }
  function reloadPanel() {
    const fresh = el('iframe'); fresh.id = 'panel'; fresh.title = 'PR Atlas panel'; fresh.setAttribute('allow', 'clipboard-write');
    fresh.src = PANEL;
    panel.replaceWith(fresh); panel = fresh;
    fresh.addEventListener('load', () => setTimeout(() => fresh.focus(), 300), { once: true });
  }

  $('reset').addEventListener('click', () => {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('pa-demo:')) sessionStorage.removeItem(k);
    for (const p of [...viewed]) setViewed(p, false);
    closeWide(); reloadPanel(); paneScrollTo(0);
  });

  // every visit starts from the overview
  for (const k of Object.keys(sessionStorage)) if (k.startsWith('pa-demo:')) sessionStorage.removeItem(k);
  draw();
  pane.addEventListener('scroll', onScroll, { passive: true });
  addEventListener('scroll', () => { if (narrow()) onScroll(); }, { passive: true });
  reloadPanel();
})();

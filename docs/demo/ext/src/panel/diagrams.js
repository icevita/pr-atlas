// The stage beside the guide: the map of the current idea (graph.js, layout.js) and Claude's data-flow
// and sequence diagrams.
import { A, ROLE_LABEL, S, WIDE, aiName, ui } from './state.js';
import { clip, h, kbd, svgIcon } from './dom.js';
import { findNode } from './richtext.js';
import { runDiagram } from './claude.js';
import { openInDiff, selectQuiet, setMode } from './nav.js';
import { ideaColor } from './views.js';
function mapData() {
  const v = S.view;
  const visible = id => { const n = v.nodes.get(id); return n && (S.showTests || n.kind !== 'test'); };
  // the map shows the idea being read (or the first one)
  const cur = v.chapterOf.get(S.selected), base = cur && !cur.skim ? [cur] : v.chapters.filter(c => !c.skim).slice(0, 1);
  const chapters = base.map(c => ({ ...c, members: c.members.filter(visible) })).filter(c => c.members.length);
  const nodesForLayout = new Map([...v.nodes.values()].filter(n => visible(n.id)).map(n => [n.id, n]));
  const edges = v.edges.filter(e => nodesForLayout.has(e.from) && nodesForLayout.has(e.to));
  const lay = Layout.compute(chapters, nodesForLayout, edges, { maxCols: 2, W: 158, H: 50 });
  const nodes = [];
  for (const [id, p] of lay.positions) {
    const n = v.nodes.get(id);
    const chp = v.chapterOf.get(id), step = chp ? chp.members.indexOf(id) + 1 : null;
    nodes.push({ id, x: p.x, y: p.y, w: lay.W, h: lay.H, title: n.name, sub: n.dir || '/', role: n.role, badge: step ? String(step) : null,
      status: n.status, churn: { add: n.add, del: n.del }, tooltip: n.path + '\n' + (n.summary || ''), color: chp && chp.idea ? ideaColor(chp) : null });
  }
  const frames = lay.frames.map(f => { const orig = v.chapters.find(c => c.id === f.chapter.id);
    return { x: f.x, y: f.y, w: f.w, h: f.h, title: (f.chapter.idea ? (v.ideas.indexOf(orig) + 1) + '. ' : '') + f.chapter.title, cls: f.chapter.core === false ? 'muted' : '', color: f.chapter.idea ? ideaColor(orig) : null }; });
  return { nodes, edges: edges.map(e => ({ ...e, label: e.why })), frames };
}
export function renderStage(fit) {
  ui.mapHost.hidden = S.mode !== 'map'; ui.flowHost.hidden = S.mode !== 'flow'; ui.seqHost.hidden = S.mode !== 'seq';
  ui.overlay.dataset.mode = S.mode;
  ui.zoom.hidden = S.mode === 'seq';
  ui.filters.hidden = ui.legend.hidden = S.mode !== 'map';
  if (!S.view) return;
  if (WIDE) {
    ui.stageBar.replaceChildren(h('div', { class: 'pa-seg pa-wtabs' }, ...[['map', 'Map'], ['flow', 'Data flow'], ['seq', 'Sequence']].map(([m, l]) => h('button', { class: S.mode === m ? 'on' : '', onclick: () => setMode(m) }, l))));
  } else if (S.mode !== 'guide') {
    const ch = S.view.chapterOf.get(S.selected);
    ui.stageBar.replaceChildren(h('button', { class: 'pa-back', title: 'Back (Esc)', onclick: () => setMode('guide') }, svgIcon('back'), 'Back'),
      h('span', { class: 'pa-stage-t' }, S.mode === 'map' ? (ch && ch.idea ? 'Map · ' + ch.title : 'Map') : S.mode === 'flow' ? 'Data flow' : 'Sequence'));
  }
  if (S.mode === 'map') {
    ui.graph.render(mapData());
    if (S.selected) ui.graph.select(S.selected, false);
    if (fit || !ui._fitted) { requestAnimationFrame(() => fitStart()); ui._fitted = true; }
    ui.filters.replaceChildren(h('button', { class: 'pa-chip-toggle' + (S.showTests ? ' on' : ''), onclick: () => { S.showTests = !S.showTests; renderStage(); } }, h('i'), 'Tests'));
    ui.legend.replaceChildren(...['entry', 'ui', 'logic', 'data', 'types', 'util', 'test'].map(r => h('span', { class: 'pa-leg role-' + r }, h('i'), ROLE_LABEL[r])),
      h('span', { class: 'pa-leg-edge new' }, h('i'), 'new link'), h('span', { class: 'pa-leg-edge' }, h('i'), 'existing'));
  } else if (S.mode === 'flow') renderDiagram('flow');
  else renderDiagram('seq');
}
export function renderDiagram(kind) {
  const host = kind === 'flow' ? ui.flowHost : ui.seqHost;
  const store = S.cache?.[kind] || {};
  const sel = S.view.nodes.get(S.selected);
  const scope = ui['scope_' + kind] || 'pr';
  const focusPath = scope === 'file' && sel ? sel.path : null;
  const data = store[focusPath || '_pr'];
  const job = [...S.jobs.values()].find(j => j.kind === kind && (j.focus || null) === focusPath);
  const label = kind === 'flow' ? 'data flow' : 'sequence diagram';
  const bar = h('div', { class: 'pa-dbar' },
    h('div', { class: 'pa-seg' },
      h('button', { class: scope === 'pr' ? 'on' : '', onclick: () => { ui['scope_' + kind] = 'pr'; renderDiagram(kind); } }, 'Whole PR'),
      h('button', { class: scope === 'file' ? 'on' : '', disabled: !sel, onclick: () => { ui['scope_' + kind] = 'file'; renderDiagram(kind); } }, 'Around ' + (sel ? sel.name : 'selected file'))),
    data && !job ? h('button', { class: 'pa-btn ghost', onclick: () => runDiagram(kind, focusPath) }, 'Regenerate') : '');
  if (!data) {
    host.replaceChildren(bar, h('div', { class: 'pa-dempty' },
      h('div', { class: 'pa-dempty-art ' + kind }),
      h('h3', {}, kind === 'flow' ? 'How data moves through this PR' : 'Who calls whom, step by step'),
      h('p', {}, kind === 'flow' ? aiName() + ' reads the code and draws inputs, transformations, storage and outputs. Every box links back to the code.' :
        aiName() + ' traces the main scenario this PR changes as a sequence of calls between components.'),
      job ? h('div', { class: 'pa-inline-job big' }, h('span', { class: 'pa-dot' }), job.progress || 'Starting ' + aiName() + '…') :
        h('button', { class: 'pa-btn primary', onclick: () => runDiagram(kind, focusPath) }, svgIcon('spark'), 'Generate ' + label, kbd(kind === 'flow' ? 'D' : 'S'))));
    return;
  }
  const canvas = h('div', { class: 'pa-dcanvas' });
  const info = h('div', { class: 'pa-dinfo' }, h('b', {}, data.title || ''), data.summary ? h('p', {}, data.summary) : '');
  host.replaceChildren(bar, canvas, info);
  if (kind === 'flow') drawFlow(canvas, data); else drawSequence(canvas, data);
}
function drawFlow(canvas, data) {
  const view = new GraphView.View(canvas, {
    onSelect: id => { const n = data.nodes.find(x => x.id === id); view.select(id, false); if (n?.path) { const t = findNode(n.path); if (t) selectQuiet(t.id); } },
    onOpen: id => { const n = data.nodes.find(x => x.id === id); const t = n?.path && findNode(n.path); if (t) openInDiff(t.id, n.line ? 'R' + n.line : null); }
  });
  ui.flowGraph = view;
  const nodes = new Map(data.nodes.map(n => [n.id, { id: n.id, kind: n.type }]));
  const groups = new Map();
  for (const n of data.nodes) { const g = n.group || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(n.id); }
  const lay = Layout.compute([{ id: 'all', title: '', members: data.nodes.map(n => n.id) }], nodes, data.edges.map(e => ({ from: e.from, to: e.to })), { W: 158, H: 50 });
  const typeRole = { input: 'entry', source: 'entry', process: 'logic', transform: 'logic', store: 'data', database: 'data', output: 'ui', external: 'util', event: 'types' };
  view.render({
    nodes: data.nodes.filter(n => lay.positions.has(n.id)).map(n => { const p = lay.positions.get(n.id); return { id: n.id, x: p.x, y: p.y - 30, w: lay.W, h: lay.H, title: n.label, sub: n.path ? A.base(n.path) + (n.line ? ':' + n.line : '') : (n.type || ''), role: typeRole[n.type] || 'logic', shape: n.type === 'store' || n.type === 'database' ? 'store' : null, tooltip: (n.label || '') + (n.detail ? '\n' + n.detail : '') + (n.path ? '\n' + n.path : '') }; }),
    edges: data.edges.map((e, i) => ({ id: 'd' + i, from: e.from, to: e.to, short: e.data, label: e.data + (e.detail ? ' — ' + e.detail : ''), isNew: !!e.new, kind: 'data' })),
    frames: []
  });
  // show all labels in flow view
  view.edges.forEach(e => e._g.classList.add('labelled'));
  requestAnimationFrame(() => { view.fit(false, null, 0.55); showAllLabels(view); });
}
function showAllLabels(view) {
  view.gLabels.replaceChildren();
  const NS = 'http://www.w3.org/2000/svg';
  for (const e of view.edges) {
    if (!e.short) continue;
    const len = e._path.getTotalLength(), p = e._path.getPointAtLength(len * 0.5);
    const g = document.createElementNS(NS, 'g'); g.setAttribute('class', 'pa-elabel soft');
    const t = document.createElementNS(NS, 'text'); t.setAttribute('x', p.x); t.setAttribute('y', p.y + 4); t.textContent = e.short.length > 30 ? e.short.slice(0, 29) + '…' : e.short;
    g.append(t); view.gLabels.append(g);
    const bb = t.getBBox(); const r = document.createElementNS(NS, 'rect');
    r.setAttribute('x', bb.x - 6); r.setAttribute('y', bb.y - 3); r.setAttribute('width', bb.width + 12); r.setAttribute('height', bb.height + 6); r.setAttribute('rx', 6);
    g.insertBefore(r, t);
  }
  view._labels = () => {};
}
function drawSequence(canvas, data) {
  const el = GraphView.el;
  const parts = data.participants || [];
  const msgs = data.messages || [];
  const avail = (canvas.clientWidth || 900) - 40;
  const colW = Math.max(avail < 500 ? 104 : 130, Math.min(190, Math.floor(avail / Math.max(1, parts.length)))), top = 20, headH = 46, rowH = 46;
  const idx = new Map(parts.map((p, i) => [p.id, i]));
  const width = Math.max(600, parts.length * colW + 40), height = top + headH + 30 + msgs.length * rowH + 60;
  const svg = el('svg', { class: 'pa-seqsvg', width, height, viewBox: `0 0 ${width} ${height}` });
  const defs = el('defs', {}, svg);
  const mk = el('marker', { id: 'pa-sq', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
  el('path', { d: 'M0,1 L9,5 L0,9 z', class: 'arrow hot' }, mk);
  const cx = i => 20 + i * colW + colW / 2;
  parts.forEach((p, i) => {
    el('line', { x1: cx(i), y1: top + headH, x2: cx(i), y2: height - 20, class: 'pa-life' }, svg);
    const g = el('g', { class: 'pa-part' + (p.path ? ' link' : ''), transform: `translate(${cx(i) - colW / 2 + 10},${top})` }, svg);
    el('rect', { width: colW - 20, height: headH, rx: 10 }, g);
    const t = el('text', { x: (colW - 20) / 2, y: p.path ? 20 : 28, class: 'title' }, g); t.textContent = clip(p.label, Math.floor((colW - 28) / 7.4));
    if (p.path) { const s = el('text', { x: (colW - 20) / 2, y: 36, class: 'sub' }, g); s.textContent = clip(A.base(p.path), Math.floor((colW - 28) / 6)); }
    if (p.path) g.addEventListener('click', () => { const n = findNode(p.path); if (n) selectQuiet(n.id); });
    if (p.path) g.addEventListener('dblclick', () => { const n = findNode(p.path); if (n) openInDiff(n.id); });
  });
  msgs.forEach((m, i) => {
    const y = top + headH + 34 + i * rowH;
    const a = idx.get(m.from), b = idx.get(m.to);
    if (a == null) return;
    const g = el('g', { class: 'pa-msg k-' + (m.kind || 'call') + (m.path ? ' link' : '') }, svg);
    const num = el('text', { x: 8, y: y + 4, class: 'num' }, g); num.textContent = String(i + 1);
    if (m.kind === 'note' || b == null) {
      el('rect', { x: cx(a) - 80, y: y - 14, width: 160, height: 26, rx: 6, class: 'note' }, g);
      const t = el('text', { x: cx(a), y: y + 4, class: 'lbl c' }, g); t.textContent = clip(m.label, 28);
    } else if (a === b) {
      el('path', { d: `M${cx(a)},${y - 8} h40 v18 h-38`, class: 'ln', 'marker-end': 'url(#pa-sq)' }, g);
      const t = el('text', { x: cx(a) + 48, y: y + 4, class: 'lbl' }, g); t.textContent = clip(m.label, 30);
    } else {
      el('line', { x1: cx(a), y1: y, x2: cx(b) + (b > a ? -3 : 3), y2: y, class: 'ln', 'marker-end': 'url(#pa-sq)' }, g);
      const t = el('text', { x: (cx(a) + cx(b)) / 2, y: y - 7, class: 'lbl c' }, g); t.textContent = clip(m.label, Math.max(18, Math.floor(Math.abs(cx(b) - cx(a)) / 6.4)));
    }
    const tt = el('title', {}, g); tt.textContent = m.label + (m.detail ? '\n' + m.detail : '') + (m.path ? '\n' + m.path + (m.line ? ':' + m.line : '') : '');
    if (m.path) {
      g.addEventListener('click', () => { const n = findNode(m.path); if (n) selectQuiet(n.id); });
      g.addEventListener('dblclick', () => { const n = findNode(m.path); if (n) openInDiff(n.id, m.line ? 'R' + m.line : null); });
    }
  });
  canvas.append(svg);
}
// first view: frame the idea on the map at a readable zoom, with the current file in view (F shows everything)
function fitStart() {
  if (!S.view) return;
  ui.graph.fit(false, null, 0.55);
  if (S.selected) ui.graph.reveal(S.selected, true);
}
export function activeGraph() { return S.mode === 'map' ? ui.graph : S.mode === 'flow' ? ui.flowGraph : null; }

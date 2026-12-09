'use strict';
/*
 * The review guide as the UI walks it: Claude's IDEAS (what the PR does), each walked file by file in
 * flow order, followed by SKIM groups (mechanical or low-risk changes reviewed as one step each).
 * Until Claude answers, a quick outline is built from the static analysis instead.
 * Pure functions, shared by the side panel and the GitHub page (next / previous file without the panel).
 */
var Guide = (() => {
  const A = typeof Analyzer !== 'undefined' ? Analyzer : require('./analyzer.js');
  const isIdeas = atlas => !!(atlas && Array.isArray(atlas.ideas) && atlas.ideas.length);
  const norm = p => String(p || '').replace(/^\.?\//, '');
  const symbolLabel = s => /^[A-Z]/.test(s) && !s.includes('.') ? s : s + '()';
  const shortLabel = e => e.symbols && e.symbols.length ? e.symbols.slice(0, 2).map(symbolLabel).join(', ') + (e.symbols.length > 2 ? '…' : '') : e.kind;

  // ---------- code spots: exact line ranges, kept inside the diff's changed hunks ----------
  const sideOf = n => n.status === 'deleted' ? 'L' : 'R';
  function hunkRanges(n) {
    const del = n.status === 'deleted', out = [];
    for (const hk of n.file?.hunks || []) {
      const nums = hk.lines.filter(l => del ? l.k !== '+' : l.k !== '-').map(l => del ? l.o : l.n);
      const changed = hk.lines.filter(l => l.k === (del ? '-' : '+')).map(l => del ? l.o : l.n);
      if (nums.length) out.push({ a: nums[0], b: nums[nums.length - 1], changed });
    }
    return out;
  }
  function firstBlock(r) {
    const c = r.changed.length ? r.changed : [r.a];
    let e = c[0]; for (let i = 1; i < c.length && c[i] === e + 1; i++) e = c[i];
    return { line: c[0], end: Math.min(e, c[0] + 40) };
  }
  // a line range Claude named, clamped into the hunk it overlaps (or moved to the nearest hunk's first change)
  function snapSpot(n, a, b) {
    b = Math.max(a, b || a);
    const rs = hunkRanges(n); if (!rs.length) return { line: a, end: b };
    const hit = rs.find(r => r.a <= b && a <= r.b);
    if (hit) return { line: Math.max(a, hit.a), end: Math.min(b, hit.b) };
    let best = rs[0], bd = Infinity;
    for (const r of rs) { const d = Math.min(Math.abs(r.a - a), Math.abs(r.b - a)); if (d < bd) { bd = d; best = r; } }
    return firstBlock(best);
  }
  function defaultSpot(n) {
    if (n.spots && n.spots.length) return n.spots[0];
    const rs = hunkRanges(n); return rs.length ? firstBlock(rs[0]) : null;
  }

  // short names that tell files apart: 'main.dart' alone, or 'counter/…/main.dart' when other files share the name
  function labels(paths) {
    const out = new Map(), byName = new Map();
    for (const p of paths) { const k = p.split('/').pop(); byName.set(k, [...(byName.get(k) || []), p]); }
    for (const [name, ps] of byName) {
      if (ps.length === 1) { out.set(ps[0], name); continue; }
      const segs = ps.map(p => p.split('/'));
      ps.forEach((p, i) => {
        const s = segs[i];
        let k = 2;
        while (k < s.length && segs.some((o, j) => j !== i && o.slice(-k).join('/') === s.slice(-k).join('/'))) k++;
        out.set(p, k >= s.length ? p : k === 2 ? s.slice(-2).join('/') : s[s.length - k] + '/…/' + name);
      });
    }
    return out;
  }

  // model: Analyzer.analyze() output; atlas: Claude's validated guide, or null for the quick outline
  function build(model, atlas) {
    atlas = isIdeas(atlas) ? atlas : null;
    const nodes = new Map(), byPath = new Map(), label = labels(model.files.map(f => f.path));
    for (const f of model.files) {
      const n = { id: f.id, path: f.path, name: f.name, label: label.get(f.path) || f.name, dir: f.dir, role: f.role, kind: f.kind, status: f.status, add: f.add, del: f.del, file: f, changed: true,
        summary: f.summary, staticSummary: f.summary, gist: '', risks: [], spots: [], check: '', claude: false };
      nodes.set(n.id, n); byPath.set(f.path, n);
    }
    let edges = model.edges.map(e => ({ ...e, short: shortLabel(e) }));
    const groups = new Map(), chapters = [];
    let summary = null, rawGroups;
    if (atlas) {
      summary = atlas.summary || null;
      atlas.ideas.forEach((idea, i) => {
        const main = [], also = [];
        for (const af of idea.files || []) {
          const n = byPath.get(norm(af.path)); if (!n || main.includes(n.id)) continue;
          main.push(n.id); n.claude = true;
          if (af.summary) n.summary = af.summary;
          n.gist = af.gist ? String(af.gist) : '';
          n.check = af.check || '';
          if (A.ROLE_LABEL[af.role] && !['test', 'config', 'docs', 'generated'].includes(n.kind)) n.role = af.role;
          n.spots = (af.spots || []).filter(sp => Number.isFinite(+sp.line)).map(sp => ({ ...snapSpot(n, +sp.line, +sp.end || +sp.line), note: String(sp.note || '') }))
            .filter((sp, k, arr) => arr.findIndex(o => o.line === sp.line) === k);
        }
        for (const x of idea.also || []) {
          const n = byPath.get(norm(typeof x === 'string' ? x : x?.path));
          if (n && !main.includes(n.id) && !also.includes(n.id)) { also.push(n.id); n.quick = true; n.claude = true; if (x && x.summary) n.alsoNote = x.summary; }
        }
        if (main.length + also.length) chapters.push({ id: idea.id || 'i' + i, idea: true, title: idea.title || 'Idea ' + (i + 1), what: idea.what || '', why: idea.why || '', before: idea.before && idea.after ? String(idea.before) : '', after: idea.before && idea.after ? String(idea.after) : '', points: (Array.isArray(idea.points) ? idea.points : []).filter(x => typeof x === 'string' && x.trim()).slice(0, 5), core: idea.core !== false, members: [...main, ...also], main: main.length });
      });
      for (const r of atlas.risks || []) { const n = byPath.get(norm(r.path)); if (n) n.risks.push({ line: +r.line || null, note: String(r.note || ''), high: r.severity === 'high' }); }
      const pairs = new Map(edges.map(e => [e.from + '>' + e.to, e]));
      for (const ae of atlas.edges || []) {
        const a = byPath.get(norm(ae.from)), b = byPath.get(norm(ae.to));
        if (!a || !b || a === b) continue;
        const key = a.id + '>' + b.id, prev = pairs.get(key);
        pairs.set(key, { id: prev ? prev.id : 'ce' + pairs.size, from: a.id, to: b.id, kind: ae.kind || prev?.kind || 'calls', why: ae.why || prev?.why || '', short: ae.label || prev?.short || '', isNew: ae.new != null ? !!ae.new : (prev ? !!prev.isNew : true), source: 'claude', lines: prev?.lines || [], symbols: prev?.symbols || [], uses: prev?.uses || [] });
      }
      edges = [...pairs.values()];
      rawGroups = (atlas.skim || []).map(g => ({ title: g.title, note: g.note || '', paths: (g.paths || []).map(norm) }));
      const placed = new Set([...chapters.flatMap(c => c.members), ...rawGroups.flatMap(g => g.paths.map(p => byPath.get(p)?.id))]);
      const rest = model.files.filter(f => !placed.has(f.id)).map(f => f.path);
      if (rest.length) rawGroups.push({ title: 'Other changes', note: 'Not part of a main idea. Usually safe to skim.', paths: rest });
    } else {
      // quick outline: flows from the import/call graph, minus mechanical groups and config/docs
      const grouped = new Set((model.groups || []).flatMap(g => g.ids));
      for (const c of model.chapters) {
        if (c.supporting) continue;
        const members = c.members.filter(id => !grouped.has(id));
        if (members.length) chapters.push({ id: c.id, idea: true, title: c.title, what: '', why: '', core: !c.standalone && !c.tests && !c.helpers, members, main: members.length });
      }
      rawGroups = (model.groups || []).map(g => ({ title: g.title, note: g.note, paths: g.paths }));
      const support = model.chapters.filter(c => c.supporting).flatMap(c => c.members).filter(id => !grouped.has(id));
      if (support.length) rawGroups.push({ title: 'Config, docs & assets', note: 'Supporting files. Skim them last.', paths: support.map(id => nodes.get(id).path) });
    }
    rawGroups.forEach((g, i) => {
      const members = [...new Set(g.paths.map(p => byPath.get(p)?.id).filter(Boolean))];
      if (!members.length) return;
      const ns = members.map(id => nodes.get(id));
      const grp = { id: 'grp' + i, group: true, name: g.title, title: g.title, note: g.note, members, add: ns.reduce((a, n) => a + n.add, 0), del: ns.reduce((a, n) => a + n.del, 0) };
      groups.set(grp.id, grp);
      ns.forEach(n => { n.groupId = grp.id; });
    });
    if (groups.size) chapters.push({ id: '_skim', skim: true, title: 'Skim', members: [...groups.keys()] });
    const order = chapters.flatMap(c => c.members);
    const chapterOf = new Map(); chapters.forEach(c => c.members.forEach(id => chapterOf.set(id, c)));
    // ideas that build on each other: a file of one idea calls or uses code from a file of another
    for (const c of chapters) if (c.idea) c.buildsOn = [];
    for (const e of edges) {
      if (e.kind === 'tests' || e.kind === 'imports') continue;
      const from = chapterOf.get(e.from), to = chapterOf.get(e.to);
      if (!from || !to || from === to || !from.idea || !to.idea) continue;
      let dep = from.buildsOn.find(d => d.id === to.id);
      if (!dep) { dep = { id: to.id, symbols: [] }; from.buildsOn.push(dep); }
      for (const sym of e.symbols || []) if (dep.symbols.length < 2 && !dep.symbols.includes(sym)) dep.symbols.push(sym);
    }
    return { nodes, byPath, edges, chapters, ideas: chapters.filter(c => c.idea), groups, order, stepOf: new Map(order.map((id, i) => [id, i])), chapterOf, summary, source: atlas ? 'claude' : 'static', files: model.files.length };
  }

  // where a symbol used in a call is defined in the target file (its changed definition if it has one)
  function defLine(n, sym) {
    const defs = n?.file?.defs || [], parts = String(sym || '').split('.'), names = parts.length > 1 ? [parts[parts.length - 1], parts[0]] : parts;
    for (const name of names) {
      const ds = defs.filter(d => d.name === name);
      const d = ds.find(x => x.changed) || ds[0];
      if (d) return d.line;
    }
    return null;
  }
  // how one file connects to the rest of the guide: who calls it (and from which line), what it calls (from which line, to which line)
  function flowOf(view, id, max = 3) {
    const placed = x => view.stepOf.has(x) || view.nodes.get(x)?.groupId;
    const into = [], out = [];
    for (const e of view.edges) {
      if (e.kind === 'tests' || e.kind === 'imports') continue;
      if (e.to === id && placed(e.from)) {
        const u = (e.uses || [])[0];
        into.push({ id: e.from, line: u ? u.line : (e.lines || [])[0] || null, sym: u ? u.sym : (e.symbols || [])[0] || '', label: e.short || '' });
      }
      if (e.from === id && placed(e.to)) {
        const uses = (e.uses || []).length ? e.uses : (e.symbols || []).length ? e.symbols.map((sym, i) => ({ sym, line: (e.lines || [])[i] || null })) : [{ sym: '', line: (e.lines || [])[0] || null }];
        for (const u of uses) out.push({ id: e.to, line: u.line, sym: u.sym, label: u.sym ? symbolLabel(u.sym) : (e.short || ''), to: u.sym ? defLine(view.nodes.get(e.to), u.sym) : null });
      }
    }
    const byLine = (a, b) => (a.line || 1e9) - (b.line || 1e9);
    return { into: into.sort(byLine).slice(0, max), out: out.sort(byLine).slice(0, max) };
  }

  return { isIdeas, build, labels, sideOf, snapSpot, defaultSpot, symbolLabel, defLine, flowOf };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Guide;

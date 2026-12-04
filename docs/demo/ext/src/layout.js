'use strict';
/*
 * Layered top-to-bottom layout for the map and the data-flow diagram, one block per chapter, blocks stacked.
 * Callers sit above callees; tests sit under the file they verify; standalone and supporting chapters are compact grids.
 */
var Layout = (() => {
  let W = 200, H = 58;
  const GY = 18, PAD = 26, HEAD = 34, BLOCK_GAP = 34;

  function layered(ids, edges, orderIndex) {
    const SLOT = W + 22, STEP = H + 54;
    const set = new Set(ids);
    const out = new Map(ids.map(id => [id, []])), inn = new Map(ids.map(id => [id, []]));
    for (const e of edges) if (set.has(e.from) && set.has(e.to) && e.from !== e.to) { out.get(e.from).push(e.to); inn.get(e.to).push(e.from); }
    // break cycles: DFS in reading order, drop back edges
    const state = new Map(), dag = new Map(ids.map(id => [id, []]));
    const sorted = [...ids].sort((a, b) => orderIndex(a) - orderIndex(b));
    const dfs = id => {
      state.set(id, 1);
      for (const t of out.get(id).sort((a, b) => orderIndex(a) - orderIndex(b))) {
        if (state.get(t) === 1) continue;
        dag.get(id).push(t);
        if (!state.has(t)) dfs(t);
      }
      state.set(id, 2);
    };
    for (const id of sorted) if (!state.has(id)) dfs(id);
    // longest path layering
    const layer = new Map();
    const indeg = new Map(ids.map(id => [id, 0]));
    for (const [, ts] of dag) for (const t of ts) indeg.set(t, indeg.get(t) + 1);
    const queue = sorted.filter(id => !indeg.get(id));
    for (const id of queue) layer.set(id, 0);
    while (queue.length) {
      const id = queue.shift();
      for (const t of dag.get(id)) {
        layer.set(t, Math.max(layer.get(t) || 0, layer.get(id) + 1));
        indeg.set(t, indeg.get(t) - 1);
        if (!indeg.get(t)) queue.push(t);
      }
    }
    // pull sinks right next to their callers (avoid long edges to the far right)
    const layers = [];
    for (const id of sorted) { const l = layer.get(id) || 0; (layers[l] = layers[l] || []).push(id); }
    for (let i = 0; i < layers.length; i++) layers[i] = layers[i] || [];
    // barycenter ordering
    const pos = new Map();
    const reindex = () => layers.forEach(L => L.forEach((id, i) => pos.set(id, i)));
    reindex();
    const neigh = (id, dir) => (dir < 0 ? inn : out).get(id).filter(n => pos.has(n));
    for (let it = 0; it < 6; it++) {
      const dir = it % 2 ? 1 : -1;
      const range = dir < 0 ? layers.map((_, i) => i) : layers.map((_, i) => layers.length - 1 - i);
      for (const li of range) {
        const L = layers[li];
        const bc = new Map(L.map(id => {
          const ns = neigh(id, dir);
          return [id, ns.length ? ns.reduce((a, n) => a + pos.get(n), 0) / ns.length : pos.get(id)];
        }));
        L.sort((a, b) => bc.get(a) - bc.get(b) || orderIndex(a) - orderIndex(b));
        L.forEach((id, i) => pos.set(id, i));
      }
    }
    // position across the layer: near the barycenter of its predecessors, keeping order, no overlap
    const y = new Map();
    layers[0]?.forEach((id, i) => y.set(id, i * SLOT));
    for (let li = 1; li < layers.length; li++) {
      const L = layers[li];
      const want = L.map(id => { const ps = inn.get(id).filter(p => y.has(p)); return ps.length ? ps.reduce((a, p) => a + y.get(p), 0) / ps.length : null; });
      let cursor = -Infinity;
      L.forEach((id, i) => {
        const w = want[i] ?? (cursor === -Infinity ? 0 : cursor);
        const v = Math.max(w, cursor);
        y.set(id, v); cursor = v + SLOT;
      });
    }
    const minY = Math.min(...[...y.values()]);
    const res = new Map();
    layers.forEach((L, li) => L.forEach(id => res.set(id, { x: y.get(id) - minY, y: li * STEP })));
    return res;
  }

  function grid(ids, cols) {
    const res = new Map();
    ids.forEach((id, i) => res.set(id, { x: (i % cols) * (W + 24), y: Math.floor(i / cols) * (H + GY) }));
    return res;
  }

  /**
   * chapters: [{id,title,members:[ids], tests?:bool, supporting?:bool, standalone?:bool}]
   * nodes: Map id -> {id, kind}
   * edges: [{from,to,kind}]
   */
  function compute(chapters, nodes, edges, opts = {}) {
    W = opts.W || 200; H = opts.H || 58;
    const orderIdx = new Map();
    chapters.forEach(ch => ch.members.forEach(id => { if (!orderIdx.has(id)) orderIdx.set(id, orderIdx.size); }));
    const oi = id => orderIdx.has(id) ? orderIdx.get(id) : 1e6;
    const positions = new Map(), frames = [];
    let top = 0;
    const maxCols = opts.maxCols || 5;
    for (const ch of chapters) {
      const members = ch.members.filter(id => nodes.has(id));
      if (!members.length) continue;
      let local;
      if (ch.supporting || ch.standalone || ch.tests) {
        local = grid(members, Math.min(maxCols, Math.max(2, Math.ceil(Math.sqrt(members.length * 2)))));
      } else {
        const tests = members.filter(id => nodes.get(id).kind === 'test');
        const main = members.filter(id => nodes.get(id).kind !== 'test');
        local = layered(main, edges.filter(e => e.kind !== 'tests'), oi);
        // tests: row under the block, aligned with their subject when possible
        if (tests.length) {
          const bottom = Math.max(...[...local.values()].map(p => p.y)) + H + GY * 2.2;
          const used = [];
          for (const t of tests) {
            const subj = edges.find(e => e.from === t && local.has(e.to));
            let x = subj ? local.get(subj.to).x : 0;
            while (used.some(u => Math.abs(u - x) < W + 12)) x += W + 16;
            used.push(x);
            local.set(t, { x, y: bottom });
          }
        }
      }
      const xs = [...local.values()];
      const w = Math.max(...xs.map(p => p.x)) + W, h = Math.max(...xs.map(p => p.y)) + H;
      for (const [id, p] of local) positions.set(id, { x: p.x + PAD, y: p.y + top + HEAD + PAD * 0.4 });
      frames.push({ chapter: ch, x: 0, y: top, w: w + PAD * 2, h: h + HEAD + PAD * 1.2 });
      top += h + HEAD + PAD * 1.2 + BLOCK_GAP;
    }
    const width = Math.max(0, ...frames.map(f => f.w));
    for (const f of frames) f.w = Math.max(f.w, Math.min(width, 520));
    return { positions, frames, width, height: top, W, H };
  }

  return { compute };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Layout;

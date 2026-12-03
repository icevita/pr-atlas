'use strict';
/* SVG map renderer with pan / zoom / selection. Used for the file map and Claude data-flow diagrams. */
var GraphView = (() => {
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, v);
    if (parent) parent.appendChild(e);
    return e;
  };
  const clip = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;

  class View {
    constructor(host, opts = {}) {
      this.opts = opts;
      this.svg = el('svg', { class: 'pa-svg', tabindex: '-1' });
      host.appendChild(this.svg);
      const defs = el('defs', {}, this.svg);
      for (const [id, cls] of [['pa-arrow', 'arrow'], ['pa-arrow-hot', 'arrow hot'], ['pa-arrow-new', 'arrow new']]) {
        const m = el('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
        el('path', { d: 'M0,1 L9,5 L0,9 z', class: cls }, m);
      }
      this.vp = el('g', { class: 'pa-vp' }, this.svg);
      this.gFrames = el('g', {}, this.vp);
      this.gEdges = el('g', {}, this.vp);
      this.gNodes = el('g', {}, this.vp);
      this.gLabels = el('g', { class: 'pa-labels' }, this.vp);
      this.k = 1; this.tx = 0; this.ty = 0;
      this.nodes = new Map(); this.edges = []; this.selected = null;
      this._bind();
    }

    _bind() {
      const svg = this.svg;
      let drag = null;
      svg.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty, moved: false, target: e.target };
        svg.setPointerCapture(e.pointerId);
      });
      svg.addEventListener('pointermove', e => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (!drag.moved && Math.hypot(dx, dy) < 4) return;
        drag.moved = true; svg.classList.add('panning');
        this.tx = drag.tx + dx; this.ty = drag.ty + dy; this._apply();
      });
      const end = e => {
        if (!drag) return;
        const d = drag; drag = null; svg.classList.remove('panning');
        try { svg.releasePointerCapture(e.pointerId); } catch {}
        if (d.moved) return;
        const g = d.target.closest && d.target.closest('[data-id]');
        if (g) this.opts.onSelect && this.opts.onSelect(g.dataset.id, { source: 'click' });
      };
      svg.addEventListener('pointerup', end);
      svg.addEventListener('pointercancel', () => { drag = null; svg.classList.remove('panning'); });
      svg.addEventListener('dblclick', e => {
        const g = e.target.closest && e.target.closest('[data-id]');
        if (g && this.opts.onOpen) this.opts.onOpen(g.dataset.id);
      });
      svg.addEventListener('wheel', e => {
        e.preventDefault();
        const r = svg.getBoundingClientRect();
        const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY));
        if (e.ctrlKey || e.metaKey || mouseWheel) {
          const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0018));
          this.zoomAt(e.clientX - r.left, e.clientY - r.top, factor);
        } else {
          this.tx -= e.deltaX; this.ty -= e.deltaY; this._apply();
        }
      }, { passive: false });
      svg.addEventListener('mouseover', e => {
        const g = e.target.closest && e.target.closest('[data-id]');
        this._hover(g ? g.dataset.id : null);
      });
      svg.addEventListener('mouseleave', () => this._hover(null));
    }

    _apply() { this.vp.setAttribute('transform', `translate(${this.tx},${this.ty}) scale(${this.k})`); }

    zoomAt(x, y, factor) {
      const k = Math.min(2.5, Math.max(0.15, this.k * factor));
      const f = k / this.k;
      this.tx = x - (x - this.tx) * f; this.ty = y - (y - this.ty) * f; this.k = k; this._apply();
    }
    zoomBy(factor) { const r = this.svg.getBoundingClientRect(); this.zoomAt(r.width / 2, r.height / 2, factor); }

    animateTo(k, tx, ty, ms = 320) {
      const from = { k: this.k, tx: this.tx, ty: this.ty }, t0 = performance.now();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) ms = 0;
      cancelAnimationFrame(this._raf);
      const step = now => {
        const t = ms ? Math.min(1, (now - t0) / ms) : 1, e = 1 - Math.pow(1 - t, 3);
        this.k = from.k + (k - from.k) * e; this.tx = from.tx + (tx - from.tx) * e; this.ty = from.ty + (ty - from.ty) * e;
        this._apply();
        if (t < 1) this._raf = requestAnimationFrame(step);
      };
      this._raf = requestAnimationFrame(step);
    }

    fit(animate = true, ids = null, minK = 0.2) {
      const r = this.svg.getBoundingClientRect();
      if (!r.width || !this.bounds) return;
      let b = this.bounds;
      if (ids && ids.length) {
        const ps = ids.map(id => this.nodes.get(id)).filter(Boolean);
        if (ps.length) b = { x: Math.min(...ps.map(p => p.x)), y: Math.min(...ps.map(p => p.y)), x2: Math.max(...ps.map(p => p.x + p.w)), y2: Math.max(...ps.map(p => p.y + p.h)) };
      }
      const pad = 48, w = b.x2 - b.x, h = b.y2 - b.y;
      const k = Math.min(1.15, Math.max(minK, Math.min((r.width - pad * 2) / w, (r.height - pad * 2) / h)));
      const tx = w * k > r.width - pad * 2 ? pad - b.x * k : (r.width - w * k) / 2 - b.x * k;
      const ty = h * k > r.height - pad * 2 ? pad - b.y * k : (r.height - h * k) / 2 - b.y * k;
      animate ? this.animateTo(k, tx, ty) : (this.k = k, this.tx = tx, this.ty = ty, this._apply());
    }

    reveal(id, keepZoom = false) {
      const n = this.nodes.get(id); if (!n) return;
      const r = this.svg.getBoundingClientRect();
      const sx = n.x * this.k + this.tx, sy = n.y * this.k + this.ty;
      const margin = keepZoom ? 24 : 80;
      const k = keepZoom ? this.k : Math.max(this.k, 0.55);
      if (k === this.k && sx > margin && sy > margin && sx + n.w * k < r.width - margin && sy + n.h * k < r.height - margin) return;
      this.animateTo(k, r.width / 2 - (n.x + n.w / 2) * k, r.height / 2 - (n.y + n.h / 2) * k);
    }

    /**
     * data: {nodes:[{id,x,y,w,h,title,sub,role,badge,status,churn:{add,del}, shape}], edges:[{id,from,to,label,kind,isNew}], frames:[{x,y,w,h,title,sub}]}
     */
    render(data) {
      this.gFrames.replaceChildren(); this.gEdges.replaceChildren(); this.gNodes.replaceChildren(); this.gLabels.replaceChildren();
      this.nodes = new Map(data.nodes.map(n => [n.id, n]));
      this.edges = data.edges.filter(e => this.nodes.has(e.from) && this.nodes.has(e.to));
      for (const f of data.frames || []) {
        const g = el('g', { class: 'pa-frame' + (f.cls ? ' ' + f.cls : '') + (f.color ? ' colored' : ''), style: f.color ? '--fc:' + f.color : null }, this.gFrames);
        el('rect', { x: f.x, y: f.y, width: f.w, height: f.h, rx: 14 }, g);
        const t = el('text', { x: f.x + 16, y: f.y + 22, class: 'pa-frame-title' }, g); t.textContent = f.title;
        if (f.sub) { const s = el('text', { x: f.x + 16 + Math.min(360, f.title.length * 7.4) + 10, y: f.y + 22, class: 'pa-frame-sub' }, g); s.textContent = f.sub; }
      }
      for (const e of this.edges) {
        const a = this.nodes.get(e.from), b = this.nodes.get(e.to);
        const d = this._path(a, b);
        const g = el('g', { class: 'pa-edge k-' + (e.kind || 'link') + (e.isNew ? ' new' : ''), 'data-edge': e.id }, this.gEdges);
        el('path', { d, class: 'hit' }, g);
        e._path = el('path', { d, class: 'line', 'marker-end': e.isNew ? 'url(#pa-arrow-new)' : 'url(#pa-arrow)' }, g);
        e._g = g;
        if (e.label) { const t = el('title', {}, g); t.textContent = e.label; }
      }
      for (const n of data.nodes) {
        const g = el('g', { class: 'pa-node role-' + (n.role || 'other') + (n.shape ? ' shape-' + n.shape : '') + (n.color ? ' colored' : ''), 'data-id': n.id, transform: `translate(${n.x},${n.y})`, style: n.color ? '--nc:' + n.color : null }, this.gNodes);
        n._g = g;
        el('rect', { class: 'card', width: n.w, height: n.h, rx: n.shape === 'store' ? 6 : 10 }, g);
        el('rect', { class: 'stripe', width: 4, height: n.h - 16, x: 0, y: 8, rx: 2 }, g);
        const tx = n.badge ? 40 : 16;
        if (n.badge) {
          el('circle', { class: 'badge', cx: 21, cy: n.h / 2, r: 11 }, g);
          const bt = el('text', { class: 'badge-t', x: 21, y: n.h / 2 + 4 }, g); bt.textContent = n.badge;
        }
        const t = el('text', { class: 'title', x: tx, y: n.sub ? Math.round(n.h * 0.43) : n.h / 2 + 5 }, g); t.textContent = clip(n.title, Math.floor((n.w - tx - 12) / 7.3));
        if (n.sub) { const s = el('text', { class: 'sub', x: tx, y: Math.round(n.h * 0.75) }, g); s.textContent = clip(n.sub, Math.floor((n.w - tx - 50) / 6.2)); }
        if (n.churn) {
          const total = n.churn.add + n.churn.del, bw = 34, ax = n.w - bw - 10;
          const addW = total ? Math.max(n.churn.add ? 2 : 0, Math.round(bw * n.churn.add / total)) : 0;
          const by = Math.round(n.h * 0.66);
          el('rect', { class: 'ch-add', x: ax, y: by, width: addW, height: 4, rx: 2 }, g);
          el('rect', { class: 'ch-del', x: ax + addW, y: by, width: bw - addW, height: 4, rx: 2 }, g);
          const ct = el('text', { class: 'ch-t', x: n.w - 10, y: Math.round(n.h * 0.52) }, g); ct.textContent = total > 999 ? (total / 1000).toFixed(1) + 'k' : String(total);
        }
        if (n.status === 'added' || n.status === 'deleted' || n.status === 'renamed') {
          el('circle', { class: 'st st-' + n.status, cx: n.w - 6, cy: 6, r: 4 }, g);
        }
        const tt = el('title', {}, g); tt.textContent = n.tooltip || n.title;
      }
      const xs = data.nodes.map(n => [n.x, n.x + n.w]).flat(), ys = data.nodes.map(n => [n.y, n.y + n.h]).flat();
      for (const f of data.frames || []) { xs.push(f.x, f.x + f.w); ys.push(f.y, f.y + f.h); }
      this.bounds = xs.length ? { x: Math.min(...xs), y: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) } : { x: 0, y: 0, x2: 100, y2: 100 };
      if (this.selected && this.nodes.has(this.selected)) this.select(this.selected, false); else this.selected = null;
    }

    // edges run top to bottom between layers; nodes side by side are linked from the side
    _path(a, b) {
      const mx = a.x + a.w / 2, nx = b.x + b.w / 2;
      if (b.y > a.y + a.h * 0.6) { const sy = a.y + a.h, ey = b.y, c = Math.max(24, (ey - sy) / 2); return `M${mx},${sy} C${mx},${sy + c} ${nx},${ey - c} ${nx},${ey - 2}`; }
      if (b.y + b.h * 0.6 < a.y) { const sy = a.y, ey = b.y + b.h, c = Math.max(24, (sy - ey) / 2); return `M${mx},${sy} C${mx},${sy - c} ${nx},${ey + c} ${nx},${ey + 2}`; }
      const ax = a.x + a.w, ay = a.y + a.h / 2, bx = b.x, by = b.y + b.h / 2;
      if (b.x > a.x + a.w * 0.6) { const c = Math.max(40, (bx - ax) * 0.5); return `M${ax},${ay} C${ax + c},${ay} ${bx - c},${by} ${bx - 2},${by}`; }
      if (b.x + b.w * 0.6 < a.x) { // backwards: leave from the bottom, loop under
        const sx = a.x + a.w / 2, sy = a.y + a.h, ex = b.x + b.w / 2, ey = b.y + b.h, low = Math.max(sy, ey) + 40;
        return `M${sx},${sy} C${sx},${low} ${ex},${low} ${ex},${ey + 2}`;
      }
      if (b.y > a.y) { const sx = a.x + a.w / 2, sy = a.y + a.h, ex = b.x + b.w / 2, ey = b.y; const c = Math.max(20, (ey - sy) / 2); return `M${sx},${sy} C${sx},${sy + c} ${ex},${ey - c} ${ex},${ey - 2}`; }
      const sx = a.x + a.w / 2, sy = a.y, ex = b.x + b.w / 2, ey = b.y + b.h; const c = Math.max(20, (sy - ey) / 2);
      return `M${sx},${sy} C${sx},${sy - c} ${ex},${ey + c} ${ex},${ey + 2}`;
    }

    _labels(id) {
      this.gLabels.replaceChildren();
      if (!id) return;
      const shown = this.edges.filter(e => (e.from === id || e.to === id) && e.short);
      for (const e of shown.slice(0, 14)) {
        const len = e._path.getTotalLength(), p = e._path.getPointAtLength(len * 0.5);
        if ([...this.nodes.values()].some(n => p.x > n.x - 8 && p.x < n.x + n.w + 8 && p.y > n.y - 6 && p.y < n.y + n.h + 6)) continue;
        const g = el('g', { class: 'pa-elabel' + (e.isNew ? ' new' : '') }, this.gLabels);
        const t = el('text', { x: p.x, y: p.y + 4 }, g); t.textContent = clip(e.short, 17);
        const bb = t.getBBox();
        const r = el('rect', { x: bb.x - 6, y: bb.y - 3, width: bb.width + 12, height: bb.height + 6, rx: 6 });
        g.insertBefore(r, t);
      }
    }

    _hover(id) {
      if (this._hovered === id) return;
      this._hovered = id;
      this.svg.classList.toggle('hovering', !!id && id !== this.selected);
      for (const n of this.nodes.values()) n._g.classList.toggle('hov', n.id === id);
      for (const e of this.edges) e._g.classList.toggle('hov', !!id && (e.from === id || e.to === id));
      this._labels(id || this.selected);
    }

    select(id, reveal = true) {
      this.selected = id;
      const near = new Set([id]);
      for (const e of this.edges) if (e.from === id || e.to === id) { near.add(e.from); near.add(e.to); }
      this.svg.classList.toggle('focus', !!id);
      for (const n of this.nodes.values()) {
        n._g.classList.toggle('sel', n.id === id);
        n._g.classList.toggle('near', near.has(n.id) && n.id !== id);
      }
      for (const e of this.edges) {
        const on = e.from === id || e.to === id;
        e._g.classList.toggle('on', on);
        e._g.classList.toggle('out', on && e.from === id);
        e._path.setAttribute('marker-end', on ? 'url(#pa-arrow-hot)' : e.isNew ? 'url(#pa-arrow-new)' : 'url(#pa-arrow)');
      }
      this._labels(id);
      if (reveal && id) this.reveal(id);
    }

    nearestInDirection(id, dir) {
      const a = this.nodes.get(id); if (!a) return null;
      const ax = a.x + a.w / 2, ay = a.y + a.h / 2;
      let best = null, bestScore = Infinity;
      for (const b of this.nodes.values()) {
        if (b.id === id) continue;
        const dx = b.x + b.w / 2 - ax, dy = b.y + b.h / 2 - ay;
        const main = { left: -dx, right: dx, up: -dy, down: dy }[dir];
        const cross = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
        if (main <= 4) continue;
        const score = main + cross * 2.2;
        if (score < bestScore) { bestScore = score; best = b.id; }
      }
      return best;
    }
  }
  return { View, el };
})();

'use strict';
/* The GitHub pull request page itself: title, jumping to files and lines in the diff, GitHub's own "Viewed" boxes. */
var Page = (() => {
  function meta() {
    const title = document.querySelector('.js-issue-title, [data-testid="issue-title"], bdi.markdown-title, h1 .markdown-title')?.textContent?.trim()
      || document.title.replace(/\s*·\s*Pull Request.*$/, '').replace(/\s+by\s+\S+\s*$/, '').trim();
    const body = document.querySelector('.comment-body, [data-testid="markdown-body"]')?.innerText?.slice(0, 4000) || '';
    return { title, body };
  }

  // the file of the last jump, held as "on screen" until the user scrolls by hand: a short file sits above a
  // longer one, which would otherwise win the vote and pull the panel to the next file
  let target = null;
  const onReviewPage = pr => { const p = location.pathname; return p === new URL(pr.root).pathname + '/files' || p === new URL(pr.root).pathname + '/changes'; };
  let ticket = 0;

  /** Scroll GitHub's diff to a file, or to a line range ('R12' new side / 'L12' old side, end = last line).
   *  Speed matters here: jumps are instant (no smooth scrolling), the page is polled every 40 ms,
   *  and GitHub's own anchor is used right away when the file isn't rendered yet. */
  async function jump(pr, path, line, end) {
    const id = await GitHub.fragment(path);
    const range = line && end && +end > +line.slice(1) ? '-' + line[0] + end : '';
    if (!onReviewPage(pr)) { location.assign(pr.root + '/files#' + id + (line || '') + range); return 'navigating'; }
    const my = ++ticket, t0 = performance.now();
    const side = line && line[0] === 'L' ? 'left' : 'right';
    const pause = ms => new Promise(r => setTimeout(r, ms));
    const go = (el, block) => { target = { id, path, at: performance.now() }; el.scrollIntoView({ block, behavior: 'instant' }); settle(el, block, my); };
    let clicked = false, expanded = false, hashed = false, nearFile = false;
    clearHighlight();
    for (;;) {
      if (my !== ticket) return 'superseded';
      const ms = performance.now() - t0;
      if (ms > 6000) return 'missing';
      const file = findFile(id, path);
      if (file && !line) {
        go(file, 'start');
        if (location.hash !== '#' + id) history.replaceState(history.state, '', '#' + id);
        flash(file.querySelector('.file-header, [class*="DiffFileHeader"], [class*="file-header"]') || file);
        return 'file';
      }
      if (file && line) {
        const n = +line.slice(1), last = end ? Math.max(n, +end) : n;
        const cell = findCell(file, id, side, n);
        if (cell && cell.getClientRects().length) {
          const rows = rangeRows(file, id, side, n, last, cell);
          const top = rows[0] || cell.closest('tr, [role="row"]') || cell;
          go(top, rows.length > 8 ? 'start' : 'center');
          if (location.hash !== '#' + id + line + range) history.replaceState(history.state, '', '#' + id + line + range);
          highlight(rows.length ? rows : [top]);
          return 'line';
        }
        // the line isn't rendered yet (long or virtualized diff): show the file now, keep looking for the line
        if (!nearFile) { nearFile = true; go(file, 'start'); }
        if (!expanded) {
          const b = [...file.querySelectorAll('button')].find(b => /^(load diff|expand file|show diff|load file diff|show file)$/i.test(labelOf(b))) // newer view: "Expand file" (aria-labelledby)
            || file.querySelector('button.js-details-target[aria-expanded="false"], button[aria-expanded="false"][aria-label*="diff contents" i], button[aria-expanded="false"][aria-label^="expand" i]'); // e.g. collapsed after "Viewed"
          if (b) { expanded = true; b.click(); }
        }
        // let GitHub resolve its own anchor (it highlights the range natively), then look again
        if (ms > 900 && !hashed) { hashed = true; location.hash = id + line + range; }
        if (ms > 3000) return 'file';
      }
      if (!file && !clicked) {
        const a = document.querySelector('a[href*="#' + id + '"]') || document.getElementById(path)?.querySelector('a[href]');
        if (a) { a.click(); clicked = true; } else if (ms > 80) { location.hash = id + (line || '') + range; clicked = true; hashed = true; }
      }
      await pause(ms < 1500 ? 40 : 120);
    }
  }

  // GitHub may collapse a file we just marked viewed, or finish loading one above, right after a jump:
  // keep the target where it landed for a moment, unless the user scrolls on their own
  let userMoved = 0;
  ['wheel', 'touchmove', 'keydown', 'mousedown'].forEach(t => addEventListener(t, e => { if (e.isTrusted) userMoved = performance.now(); }, { passive: true, capture: true }));
  let aim = 0;
  function settle(el, block, my) {
    const t0 = performance.now(), want = el.getBoundingClientRect().top, tok = ++aim;
    [90, 220, 450, 800].forEach(ms => setTimeout(() => {
      if (tok !== aim || my !== ticket || userMoved > t0 || !el.isConnected) return;
      if (Math.abs(el.getBoundingClientRect().top - want) > 24) el.scrollIntoView({ block, behavior: 'instant' });
    }, ms));
  }

  function held() {
    if (!target || userMoved > target.at) return null;
    const f = findFile(target.id, target.path); if (!f) return null;
    const r = f.getBoundingClientRect();
    return r.height && r.bottom > 80 && r.top < innerHeight - 40 ? f : null;
  }

  const BY_PATH = ['data-tagsearch-path', 'data-file-path'];
  function findFile(id, path) {
    const p = CSS.escape(path);
    return document.getElementById(id) || BY_PATH.reduce((f, a) => f || document.querySelector('[' + a + '="' + p + '"]'), null) ||
      document.querySelector('[data-path="' + p + '"]')?.closest('.file, [id^="diff-"]');
  }
  // the same lookup for many files at once: each attribute is indexed in one pass, and only if an id misses
  function fileFinder() {
    const maps = {};
    const lookup = (attr, path, box = el => el) => {
      let m = maps[attr];
      if (!m) { m = maps[attr] = new Map(); for (const el of document.querySelectorAll('[' + attr + ']')) { const p = el.getAttribute(attr); if (!m.has(p)) m.set(p, el); } }
      const el = m.get(path); return el ? box(el) : null;
    };
    return async path => document.getElementById(await GitHub.fragment(path)) || lookup(BY_PATH[0], path) || lookup(BY_PATH[1], path) ||
      lookup('data-path', path, el => el.closest('.file, [id^="diff-"]'));
  }
  // one line-number cell on the requested side, in classic, unified, split and the newer React diff views
  function findCell(file, id, side, n) {
    const S = side === 'left' ? 'L' : 'R';
    const direct = document.getElementById(id + S + n) || file.querySelector('[data-line-anchor="' + id + S + n + '"]') ||
      file.querySelector('[data-diff-side="' + side + '"][data-line-number="' + n + '"]') || file.querySelector('[data-side="' + side + '"][data-line-number="' + n + '"]');
    if (direct) return direct;
    const cands = [...file.querySelectorAll('[data-line-number="' + n + '"]')];
    for (const c of cands) if ((c.id || '').endsWith(S + n)) return c;
    for (const c of cands) {
      const row = c.closest('tr, [role="row"]'); if (!row) continue;
      const cells = [...row.children], pos = cells.indexOf(c.closest('td, [role="gridcell"]') || c);
      if (pos < 0) continue;
      const isRight = cells.length <= 3 ? pos === 1 : pos >= cells.length / 2;
      if ((side === 'right') === isRight) return c;
    }
    return null;
  }
  function rangeRows(file, id, side, from, to, first) {
    const rows = [];
    for (let k = from; k <= Math.min(to, from + 120); k++) {
      const c = k === from ? first : findCell(file, id, side, k);
      const r = c && (c.closest('tr, [role="row"]') || c); if (r && !rows.includes(r)) rows.push(r);
    }
    return rows;
  }

  // persistent highlight of the selected lines until the next jump
  let lit = [];
  function highlight(rows) {
    if (!document.getElementById('pa-hl-style')) {
      const st = document.createElement('style'); st.id = 'pa-hl-style';
      st.textContent = '.pa-hl, .pa-hl > td { background: var(--diffBlob-selectedLineHighlight-bgColor, var(--bgColor-attention-muted, #fff8c5)) !important; }' +
        '.pa-hl > td:first-child, .pa-hl > :first-child { box-shadow: inset 3px 0 0 var(--fgColor-attention, #d4a72c) !important; }';
      document.head.append(st);
    }
    lit = rows; rows.forEach(r => r.classList.add('pa-hl'));
  }
  function clearHighlight() { lit.forEach(r => r.classList.remove('pa-hl')); lit = []; }

  function flash(node) {
    if (!node || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    node.animate?.([{ boxShadow: 'inset 0 0 0 2px #8957e5', backgroundColor: 'rgba(137,87,229,.14)' }, { boxShadow: 'inset 0 0 0 2px transparent', backgroundColor: 'transparent' }], { duration: 1800, easing: 'ease-out' });
  }

  // ---------------- GitHub's own "Viewed" checkbox ----------------
  const VIEWED_TEXT = /^(?:not\s+)?viewed$|^mark(?: file)? as (?:not )?viewed$|^unmark(?: file)? as viewed$/i;
  const labelOf = el => ((el.getAttribute('aria-label') || '').trim() || (el.textContent || '').trim() ||
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim()).replace(/\s+/g, ' ');
  const isViewedControl = el => !!el && (el.matches('input.js-reviewed-checkbox, input[name="viewed"][type="checkbox"]') || (el.matches('button, [role="checkbox"], [role="switch"], input[type="checkbox"]') && VIEWED_TEXT.test(labelOf(el))));
  function fileBox(el) {
    return el.closest('.file, copilot-diff-entry, [data-details-container-group="file"], [data-tagsearch-path], [data-file-path]') || el.closest('[id^="diff-"]');
  }
  function viewedControl(file) {
    if (!file) return null;
    const c = file.querySelector('input.js-reviewed-checkbox, input[name="viewed"][type="checkbox"]');
    if (c) return c;
    for (const el of file.querySelectorAll('button, [role="checkbox"], [role="switch"], input[type="checkbox"]')) if (isViewedControl(el)) return el;
    return null;
  }
  // true / false, or null when the control doesn't say clearly (then the panel asks GitHub's API instead)
  function viewedOn(c) {
    if (c.tagName === 'INPUT') return c.checked;
    const a = c.getAttribute('aria-checked') ?? c.getAttribute('aria-pressed');
    if (a === 'true' || a === 'false') return a === 'true';
    const t = labelOf(c).toLowerCase();
    if (/^not viewed$|^mark(?: file)? as viewed$/.test(t)) return false;
    if (/^unmark(?: file)? as viewed$|^mark(?: file)? as not viewed$/.test(t)) return true;
    return null;
  }
  const controlOf = f => viewedControl(f && (fileBox(f) || f));
  async function viewedGet(paths) {
    const out = {}, find = fileFinder();
    for (const p of paths) { const c = controlOf(await find(p)), on = c ? viewedOn(c) : null; if (on !== null) out[p] = on; }
    return out;
  }
  async function viewedSet(items) {
    const done = [], missing = [], find = fileFinder();
    for (const { path, on } of items) {
      const c = controlOf(await find(path)), cur = c ? viewedOn(c) : null;
      if (cur === null) { missing.push(path); continue; }
      if (cur !== on) c.click();
      done.push(path);
    }
    return { done, missing };
  }
  // the user ticks Viewed on the page: tell the panel (programmatic clicks from PR Atlas are not trusted events)
  function watchViewed(cb) {
    const report = c => {
      const box = fileBox(c); if (!box) return;
      const path = box.getAttribute('data-tagsearch-path') || box.getAttribute('data-file-path') || box.querySelector('[data-path]')?.getAttribute('data-path') || null;
      const frag = (box.id && /^diff-[0-9a-f]{64}$/.test(box.id)) ? box.id : (box.querySelector('[id^="diff-"]')?.id || null);
      cb({ path, frag, viewed: viewedOn(c) });
    };
    document.addEventListener('change', e => { if (e.isTrusted && isViewedControl(e.target)) report(e.target); }, true);
    document.addEventListener('click', e => {
      if (!e.isTrusted) return;
      const c = e.target.closest && e.target.closest('button, [role="checkbox"], [role="switch"]');
      if (c && isViewedControl(c)) setTimeout(() => report(c), 350);
    }, true);
  }

  // ---------------- warming: make GitHub load the next files before you click them ----------------
  async function warm(paths) {
    let missing = false;
    const find = fileFinder();
    for (const p of paths) {
      const f = await find(p);
      if (!f) { missing = true; continue; }
      const box = fileBox(f) || f, r = box.getBoundingClientRect();
      if (r.bottom < 0) continue; // above the screen: loading it now would push the page down
      box.querySelectorAll('include-fragment[loading="lazy"]').forEach(x => x.setAttribute('loading', 'eager'));
      const b = [...box.querySelectorAll('button')].find(b => /^(load diff|load file diff)$/i.test(labelOf(b)));
      if (b && r.top > innerHeight) b.click();
    }
    // big PRs render files in batches as you scroll: fetch the next batches now
    if (missing) document.querySelectorAll('#files include-fragment[loading="lazy"], .js-diff-progressive-container include-fragment[loading="lazy"], include-fragment.diff-progressive-loader[loading="lazy"]').forEach(x => x.setAttribute('loading', 'eager'));
    return { missing };
  }

  const moved = () => userMoved > 0; // the user has scrolled or clicked the page themselves

  return { meta, jump, held, moved, viewedGet, viewedSet, watchViewed, warm };
})();

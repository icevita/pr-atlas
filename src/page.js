'use strict';
/* The pull request page itself (GitHub, or a GitLab merge request): title, jumping to files and lines in the diff,
 * the site's own "Viewed" boxes. */
var Page = (() => {
  function meta() {
    const title = document.querySelector('.js-issue-title, [data-testid="issue-title"], bdi.markdown-title, h1 .markdown-title, h1[data-testid="title-content"], .merge-request h1.title')?.textContent?.trim()
      || document.title.replace(/\s*·\s*Pull Request.*$/, '').replace(/\s+by\s+\S+\s*$/, '').replace(/\s*\([!#]\d+\)\s*·.*$/, '').trim();
    const body = document.querySelector('.comment-body, [data-testid="markdown-body"], [data-testid="description-content"], .detail-page-description .md')?.innerText?.slice(0, 4000) || '';
    return { title, body };
  }

  // the file of the last jump, held as "on screen" until the user scrolls by hand: a short file sits above a
  // longer one, which would otherwise win the vote and pull the panel to the next file
  let target = null;
  const onReviewPage = pr => GitHub.isFilesPage(pr, location.pathname);
  let ticket = 0;

  /** Scroll GitHub's diff to a file, or to a line range ('R12' new side / 'L12' old side, end = last line).
   *  Speed matters here: jumps are instant (no smooth scrolling), the page is polled every 40 ms,
   *  and GitHub's own anchor is used right away when the file isn't rendered yet. */
  async function jump(pr, path, line, end) {
    const id = await GitHub.fragment(path, pr), gl = pr.kind === 'gitlab';
    // GitLab's line anchors are not built from the line number alone: there we only ever put the file in the address
    const range = !gl && line && end && +end > +line.slice(1) ? '-' + line[0] + end : '', lineHash = gl ? '' : (line || '');
    if (!onReviewPage(pr)) { location.assign(GitHub.filesUrl(pr) + '#' + id + lineHash + range); return 'navigating'; }
    const my = ++ticket, t0 = performance.now();
    const side = line && line[0] === 'L' ? 'left' : 'right';
    const pause = ms => new Promise(r => setTimeout(r, ms));
    const go = (el, block) => { target = { id, path, at: performance.now() }; into(el, block); settle(el, block, my); };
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
        flash(file.querySelector('.file-header, [class*="DiffFileHeader"], [class*="file-header"], .rd-diff-file-header, .file-title') || file);
        return 'file';
      }
      if (file && line) {
        const n = +line.slice(1), last = end ? Math.max(n, +end) : n;
        const cell = findCell(file, id, side, n);
        if (cell && cell.getClientRects().length) {
          const rows = rangeRows(file, id, side, n, last, cell);
          const top = rows[0] || cell.closest('tr, [role="row"]') || cell;
          go(top, rows.length > 8 ? 'start' : 'center');
          if (location.hash !== '#' + id + lineHash + range) history.replaceState(history.state, '', '#' + id + lineHash + range);
          highlight(rows.length ? rows : [top]);
          return 'line';
        }
        // the line isn't rendered yet (long or virtualized diff): show the file now, keep looking for the line
        if (!nearFile) { nearFile = true; go(file, 'start'); }
        if (!expanded) {
          const b = [...file.querySelectorAll('button')].find(b => b.getClientRects().length && /^(load diff|expand file|show diff|load file diff|show file|show file contents|show changes)$/i.test(labelOf(b))) // newer view: "Expand file" (aria-labelledby); GitLab: "Show file contents"
            || file.querySelector('button.js-details-target[aria-expanded="false"], button[aria-expanded="false"][aria-label*="diff contents" i], button[aria-expanded="false"][aria-label^="expand" i]'); // e.g. collapsed after "Viewed"
          if (b) { expanded = true; b.click(); }
        }
        // let GitHub resolve its own anchor (it highlights the range natively), then look again
        if (ms > 900 && !hashed && !gl) { hashed = true; location.hash = id + line + range; }
        if (ms > 3000) return 'file';
      }
      if (!file && !clicked) {
        const a = document.querySelector('a[href*="#' + id + '"]') || document.getElementById(path)?.querySelector('a[href]');
        if (a) { a.click(); clicked = true; } else if (ms > 80) { location.hash = id + lineHash + range; clicked = true; hashed = true; }
      }
      await pause(ms < 1500 ? 40 : 120);
    }
  }

  // GitHub may collapse a file we just marked viewed, or finish loading one above, right after a jump:
  // keep the target where it landed for a moment, unless the user scrolls on their own
  let userMoved = 0;
  ['wheel', 'touchmove', 'keydown', 'mousedown'].forEach(t => addEventListener(t, e => { if (e.isTrusted) userMoved = performance.now(); }, { passive: true, capture: true }));
  let aim = 0;
  // scroll el into view; at 'start', keep it clear of sticky bars (GitLab's file header and top bar would cover the first rows)
  function into(el, block) {
    el.scrollIntoView({ block, behavior: 'instant' });
    if (block !== 'start') return;
    let box = el.parentElement; // GitLab scrolls an inner panel, not the window
    while (box && box !== document.body && !(box.scrollHeight > box.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const scroller = box && box !== document.body ? box : window;
    for (let i = 0; i < 4; i++) { // sticky bars can stack and re-stick after each nudge
      const r = el.getBoundingClientRect();
      let hit = document.elementFromPoint(r.left + Math.min(40, r.width / 2), Math.max(0, r.top) + 1), cover = 0;
      for (; hit && hit !== document.body && !el.contains(hit) && !hit.contains(el); hit = hit.parentElement) {
        const pos = getComputedStyle(hit).position;
        if (pos === 'sticky' || pos === 'fixed') { cover = hit.getBoundingClientRect().bottom - r.top; break; }
      }
      if (!(cover > 0 && cover < innerHeight / 2)) return;
      scroller.scrollBy({ top: -(cover + 8), behavior: 'instant' });
    }
  }

  function settle(el, block, my) {
    const t0 = performance.now(), want = el.getBoundingClientRect().top, tok = ++aim;
    [90, 220, 450, 800].forEach(ms => setTimeout(() => {
      if (tok !== aim || my !== ticket || userMoved > t0 || !el.isConnected) return;
      if (Math.abs(el.getBoundingClientRect().top - want) > 24) into(el, block);
    }, ms));
  }

  function held() {
    if (!target || userMoved > target.at) return null;
    const f = findFile(target.id, target.path); if (!f) return null;
    const r = f.getBoundingClientRect();
    return r.height && r.bottom > 80 && r.top < innerHeight - 40 ? f : null;
  }

  const BY_PATH = ['data-tagsearch-path', 'data-file-path'];
  const BOX = '.file, [id^="diff-"], .diff-file, diff-file';
  // GitLab's newer diffs view: <diff-file data-file-data='{"new_path":…,"old_path":…}'>
  const glPaths = el => { try { const d = JSON.parse(el.getAttribute('data-file-data') || '{}'); return [d.new_path, d.old_path].filter(Boolean); } catch { return []; } };
  const glFile = path => [...document.querySelectorAll('diff-file[data-file-data]')].find(el => glPaths(el).includes(path)) || null;
  function findFile(id, path) {
    const p = CSS.escape(path);
    return document.getElementById(id) || BY_PATH.reduce((f, a) => f || document.querySelector('[' + a + '="' + p + '"]'), null) ||
      document.querySelector('[data-path="' + p + '"]')?.closest(BOX) || glFile(path);
  }
  /** The changed file a box on the page shows (GitHub or GitLab), or null. */
  function pathOf(el) {
    if (!el || !el.getAttribute) return null;
    return el.getAttribute('data-tagsearch-path') || el.getAttribute('data-file-path') || (el.tagName === 'DIFF-FILE' ? glPaths(el)[0] : null) ||
      (el.classList?.contains('diff-file') ? el.getAttribute('data-path') || el.querySelector('[data-path]')?.getAttribute('data-path') : null) || null;
  }
  // the same lookup for many files at once: each attribute is indexed in one pass, and only if an id misses
  function fileFinder() {
    const maps = {};
    const lookup = (attr, path, box = el => el) => {
      let m = maps[attr];
      if (!m) { m = maps[attr] = new Map(); for (const el of document.querySelectorAll('[' + attr + ']')) { const p = el.getAttribute(attr); if (!m.has(p)) m.set(p, el); } }
      const el = m.get(path); return el ? box(el) : null;
    };
    let gl = null;
    const glLookup = path => {
      if (!gl) { gl = new Map(); for (const el of document.querySelectorAll('diff-file[data-file-data]')) for (const p of glPaths(el)) if (!gl.has(p)) gl.set(p, el); }
      return gl.get(path) || null;
    };
    return async path => document.getElementById(await GitHub.fragment(path)) || lookup(BY_PATH[0], path) || lookup(BY_PATH[1], path) ||
      lookup('data-path', path, el => el.closest(BOX)) || glLookup(path);
  }
  // one line-number cell on the requested side, in classic, unified, split and the newer React diff views
  function findCell(file, id, side, n) {
    const S = side === 'left' ? 'L' : 'R';
    const direct = document.getElementById(id + S + n) || file.querySelector('[data-line-anchor="' + id + S + n + '"]') ||
      file.querySelector('[data-diff-side="' + side + '"][data-line-number="' + n + '"]') || file.querySelector('[data-side="' + side + '"][data-line-number="' + n + '"]') ||
      // GitLab: the newer view (td[data-position] > a[data-line-number]) and the classic one (.old_line / .new_line)
      file.querySelector('[data-position="' + (side === 'left' ? 'old' : 'new') + '"] [data-line-number="' + n + '"]') ||
      file.querySelector('.' + (side === 'left' ? 'old_line' : 'new_line') + ' [data-linenumber="' + n + '"], .' + (side === 'left' ? 'old_line' : 'new_line') + '[data-linenumber="' + n + '"]');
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

  // ---------------- the site's own "Viewed" checkbox (GitHub; GitLab keeps it in the browser) ----------------
  const VIEWED_TEXT = /^(?:not\s+)?viewed$|^mark(?: file)? as (?:not )?viewed$|^unmark(?: file)? as viewed$/i;
  const labelOf = el => ((el.getAttribute('aria-label') || '').trim() || (el.textContent || '').trim() ||
    (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim()).replace(/\s+/g, ' ');
  const VIEWED_INPUT = 'input.js-reviewed-checkbox, input[name="viewed"][type="checkbox"], input[data-viewed-checkbox], [data-testid="fileReviewCheckbox"] input[type="checkbox"]';
  const isViewedControl = el => !!el && (el.matches(VIEWED_INPUT) || (el.matches('button, [role="checkbox"], [role="switch"], input[type="checkbox"]') && VIEWED_TEXT.test(labelOf(el))));
  function fileBox(el) {
    return el.closest('.file, copilot-diff-entry, [data-details-container-group="file"], [data-tagsearch-path], [data-file-path], diff-file, .diff-file') || el.closest('[id^="diff-"]');
  }
  function viewedControl(file) {
    if (!file) return null;
    const c = file.querySelector(VIEWED_INPUT);
    if (c) return c;
    for (const el of file.querySelectorAll('button, [role="checkbox"], [role="switch"], input[type="checkbox"]')) if (isViewedControl(el)) return el;
    return null;
  }
  // true / false, or null when the control doesn't say clearly (then the panel asks GitHub's API instead)
  function viewedOn(c) {
    if (c.disabled) return null; // e.g. GitLab when you are not signed in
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
      const path = pathOf(box) || box.querySelector('[data-path]')?.getAttribute('data-path') || null;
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

  // ---------- team guides: PR comments that carry a PR Atlas guide (Share with team, PR Atlas for Teams) ----------
  // Read here, on the site's own origin with the user's login, so private repositories work without any token.
  // Only comments with guide data are returned; the panel decides which to trust (team.js).
  const GUIDE = '<!-- pr-atlas-data:v1';
  async function getJSON(url, headers = {}) {
    const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json', ...headers } });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  function ghAuthor() {
    // the PR's author, from the data GitHub embeds in the page (newer PR pages) or the header (classic)
    for (const sc of document.querySelectorAll('script[type="application/json"]')) {
      const t = sc.textContent || '', i = t.indexOf('"pullRequest":');
      if (i < 0) continue;
      const m = /"author":\{[^{}]*?"login":"([^"]+)"/.exec(t.slice(i, i + 20000));
      if (m) return m[1];
    }
    return document.querySelector('.gh-header-meta .author, .js-discussion .timeline-comment-header .author')?.textContent?.trim() || null;
  }
  async function teamComments(pr) {
    if (pr.kind === 'gitlab') {
      const api = location.origin + '/api/v4/projects/' + encodeURIComponent(pr.project), out = [];
      for (let page = 1; page <= 5; page++) {
        const batch = await getJSON(api + '/merge_requests/' + pr.number + '/notes?per_page=100&sort=desc&order_by=updated_at&page=' + page);
        for (const n of batch || []) if (!n.system && (n.body || '').includes(GUIDE)) out.push({ id: n.id, login: n.author?.username, uid: n.author?.id, body: n.body, at: n.updated_at, url: pr.root + '#note_' + n.id });
        if (!batch || batch.length < 100) break;
      }
      const levels = new Map(); // the author's role in the project (token bots are members too); the panel decides
      for (const c of out) {
        if (!c.uid) continue;
        if (!levels.has(c.uid)) { let l = 0; try { l = (await getJSON(api + '/members/all/' + c.uid)).access_level || 0; } catch {} levels.set(c.uid, l); }
        c.level = levels.get(c.uid);
      }
      return { comments: out, author: null };
    }
    // GitHub's own conversation data (what its PR page loads); oldest first, then newest first, for long threads
    const base = '/' + pr.owner + '/' + pr.repo + '/pull/' + pr.number + '/page_data/conversation_comments', seen = new Map();
    for (const q of ['', '?direction=desc']) {
      const j = await getJSON(base + q, { 'x-requested-with': 'XMLHttpRequest' });
      for (const i of j.items || []) if (i && typeof i.body === 'string' && i.body.includes(GUIDE) && !seen.has(i.id))
        seen.set(i.id, { id: i.id, login: i.author?.login, assoc: i.authorAssociation, bot: i.author?.userType === 'bot', body: i.body, url: i.url });
    }
    return { comments: [...seen.values()], author: ghAuthor() };
  }

  // ---------- the PR's latest commit, so an open panel notices new pushes without downloading the diff ----------
  // GitLab: its API with the user's login. GitHub: the merge box data its PR page polls (headRefOid).
  async function head(pr) {
    if (pr.kind === 'gitlab') {
      const mr = await getJSON(location.origin + '/api/v4/projects/' + encodeURIComponent(pr.project) + '/merge_requests/' + pr.number);
      return { sha: mr.sha || mr.diff_refs?.head_sha || null };
    }
    const r = await fetch('/' + pr.owner + '/' + pr.repo + '/pull/' + pr.number + '/page_data/merge_box',
      { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest' } });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    const m = /"headRefOid":"([0-9a-f]{40})"/.exec(await r.text());
    return { sha: m ? m[1] : null };
  }

  return { meta, jump, held, moved, viewedGet, viewedSet, watchViewed, warm, pathOf, teamComments, head };
})();

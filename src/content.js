'use strict';
/* PR Atlas on github.com and GitLab. Reports which file you are reading, jumps to files and lines for the side panel, syncs GitHub's
 * "Viewed" boxes, hosts the full-screen view, and steps through the guide on the keyboard shortcuts when the panel is closed. */
(() => {
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  if (window.__prAtlas?.alive()) return;
  // a copy orphaned by an extension reload or update may have left its UI behind (pr-atlas-root: the in-page UI before 3.9)
  const left = document.querySelectorAll('pr-atlas-root, #pa-toast, iframe[src*="panel.html?wide=1"]');
  left.forEach(e => e.remove());
  if ([...left].some(e => e.tagName === 'IFRAME')) document.documentElement.style.overflow = '';
  window.__prAtlas = { alive };

  let toastTimer = 0;
  function toast(text, ms = 5000) {
    let el = document.getElementById('pa-toast');
    if (!el) {
      el = document.createElement('div'); el.id = 'pa-toast'; el.setAttribute('role', 'status');
      el.style.cssText = 'all:initial;position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:2147483647;max-width:min(560px,90vw);padding:10px 16px;border-radius:10px;' +
        'background:#1f2328;color:#fff;font:500 13px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.28)';
      document.documentElement.append(el);
    }
    el.textContent = text; el.style.display = 'block';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.style.display = 'none'; }, ms);
  }

  // ---------- full screen: the side panel's UI, drawn wide in an iframe over the page ----------
  let frame = null, frameReady = null;
  function openWide(tabId) {
    if (!GitHub.currentPR()) return Promise.resolve({ ok: false, error: 'not-pr' });
    if (frame) return frameReady || Promise.resolve({ ok: true });
    frame = document.createElement('iframe');
    frame.src = chrome.runtime.getURL('src/panel.html') + '?wide=1&tab=' + tabId;
    frame.setAttribute('allow', 'clipboard-write');
    frame.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;border:0;z-index:2147483646;background:transparent;color-scheme:normal;';
    document.documentElement.append(frame);
    document.documentElement.style.overflow = 'hidden';
    frame.focus();
    // answer only once the view is really on screen, so the side panel never closes for nothing
    const me = frame, origin = chrome.runtime.getURL('').replace(/\/$/, '');
    return (frameReady = new Promise(resolve => {
      const done = ok => { window.removeEventListener('message', on); clearTimeout(timer); if (!ok && frame === me) closeWide(); frameReady = null; resolve(ok ? { ok: true } : { ok: false, error: 'frame' }); };
      const on = e => { if (e.origin === origin && e.data?.pa === 'wide-ready') done(true); };
      const timer = setTimeout(() => done(false), 5000);
      window.addEventListener('message', on);
    }));
  }
  function closeWide() {
    if (!frame) return false;
    frame.remove(); frame = null;
    document.documentElement.style.overflow = '';
    return true;
  }

  // ---------- following the page: the file filling the screen is reported to the side panel ----------
  // Reported on scroll, and answered on request so a panel that opens (or finishes its guide) knows at once.
  function watchViewing() {
    let timer = 0, last = '', anchors = null;
    const HEX = /^diff-[0-9a-f]{64}$/;
    const keyOf = el => {
      const p = Page.pathOf(el);
      return p ? 'p:' + p : HEX.test(el.id) ? 'f:' + el.id : '';
    };
    // every element that names a file, in page order (file boxes on the classic page; on the newer page
    // possibly only each file's header). Rebuilt after GitHub changes the page.
    let observer = null;
    const fileAnchors = () => {
      if (anchors) return anchors;
      if (!observer) (observer = new MutationObserver(() => { anchors = null; })).observe(document.documentElement, { childList: true, subtree: true });
      anchors = [];
      for (const el of document.querySelectorAll('[data-tagsearch-path], [data-file-path], [id^="diff-"], diff-file, .diff-file[data-path]')) {
        const k = keyOf(el);
        if (k && !el.closest('nav, [role="tree"], [role="navigation"], file-tree, .file-navigation')) anchors.push([el, k]);
      }
      return anchors;
    };
    const fileAt = y => {
      const x = Math.round(Math.min(window.innerWidth - 40, Math.max(window.innerWidth * 0.62, 360)));
      for (let el = document.elementFromPoint(x, y); el && el !== document.body; el = el.parentElement) { const k = keyOf(el); if (k) return k; }
      // the point is in code that doesn't name its file: the file is the last one that starts above it
      let hit = '';
      for (const [el, k] of fileAnchors()) {
        const r = el.getBoundingClientRect(); if (!r.height) continue;
        if (r.top > y) break;
        hit = k;
      }
      return hit;
    };
    const onFilesPage = () => { const pr = !frame && alive() && GitHub.currentPR(); return !!pr && GitHub.isFilesPage(pr, location.pathname); };
    const current = () => {
      // the file filling most of the screen wins (a jump centres its lines, so the previous file's tail may sit on top)
      const held = Page.held(); // the file PR Atlas just jumped to, until you scroll yourself
      if (held) { const k = keyOf(held) || keyOf(held.querySelector('[data-tagsearch-path], [data-file-path], diff-file, .diff-file[data-path]') || held); if (k) return k; }
      const H = window.innerHeight, votes = new Map();
      [[0.5, 3], [0.3, 2], [0.72, 2], [0.15, 1]].forEach(([f, w]) => { const k = fileAt(Math.max(130, Math.round(H * f))); if (k) votes.set(k, (votes.get(k) || 0) + w); });
      let hit = '', best = 0; for (const [k, w] of votes) if (w > best) { best = w; hit = k; }
      return hit;
    };
    const msgOf = hit => ({ type: 'viewing', path: hit.startsWith('p:') ? hit.slice(2) : null, frag: hit.startsWith('f:') ? hit.slice(2) : null, user: Page.moved() || !!Page.held() });
    const check = () => {
      timer = 0;
      if (!onFilesPage()) return;
      const hit = current(), msg = hit && msgOf(hit), k = hit + '|' + msg?.user;
      if (!hit || k === last) return;
      last = k;
      chrome.runtime.sendMessage(msg).catch(() => {});
    };
    const soon = () => { if (!timer) timer = setTimeout(check, 180); };
    window.addEventListener('scroll', soon, { passive: true, capture: true });
    window.addEventListener('resize', soon);
    window.addEventListener('hashchange', soon);
    setTimeout(check, 1200);
    return { now: () => { if (!onFilesPage()) return null; const hit = current(), msg = hit && msgOf(hit); if (hit) last = hit + '|' + msg.user; return msg || null; } };
  }

  // ---------- ⌥⇧J / ⌥⇧K with the side panel closed: step through the guide right here ----------
  // Same order and saved position as the panel. The analyzer is injected on first use only.
  let analyzed = null, queue = Promise.resolve();
  async function stepPage(d) {
    const pr = GitHub.currentPR(); if (!pr) return;
    if (typeof Guide === 'undefined' && !(await chrome.runtime.sendMessage({ type: 'inject-analyzer' }))) return;
    if (analyzed?.key !== pr.key) analyzed = { key: pr.key, model: Analyzer.analyze({ diff: await GitHub.fetchDiff(pr) }) };
    const m = analyzed.model, sk = 'pa:sel:' + pr.key;
    const got = await chrome.storage.local.get(['pa:' + pr.key, sk, 'pa:visited:' + pr.key]);
    const atlas = got['pa:' + pr.key]?.atlas, v = Guide.build(m, Guide.isIdeas(atlas) ? atlas : null);
    const rv = got['pa:visited:' + pr.key]?.rv || {}, fp = new Map(m.files.map(f => [f.path, f.fp]));
    const done = n => rv[n.path] === fp.get(n.path);
    const item = id => v.nodes.get(id) || v.groups.get(id);
    const reviewed = it => it.group ? it.members.every(id => done(v.nodes.get(id))) : done(it);
    const saved = item(v.byPath.get(got[sk])?.id || got[sk]), cur = saved && (saved.groupId || saved.id);
    const id = v.stepOf.has(cur) ? v.order[Math.min(v.order.length - 1, Math.max(0, v.stepOf.get(cur) + d))] : v.order.find(x => !reviewed(item(x))) || v.order[0];
    const it = id && item(id); if (!it) return;
    chrome.storage.local.set({ [sk]: it.group ? it.id : it.path }).catch(() => {});
    // a skim group opens at its first unreviewed file, a file at its first code spot
    const n = it.group ? v.nodes.get(it.members.find(x => !done(v.nodes.get(x))) || it.members[0]) : it;
    const sp = it.group ? null : Guide.defaultSpot(n);
    const res = await Page.jump(pr, n.path, sp ? Guide.sideOf(n) + sp.line : null, sp?.end || null);
    if (res === 'missing') toast('Could not find ' + n.name + ' in the diff. It may be collapsed or too large to load.');
  }
  const step = d => { queue = queue.then(() => stepPage(d)).catch(e => toast('PR Atlas: ' + (e.message || e))); };

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    const pr = GitHub.currentPR();
    switch (msg?.type) {
      case 'pa-ping': reply(alive() ? 'pong' : null); return;
      case 'meta': reply(Page.meta()); return;
      case 'viewing-get': reply(viewing.now()); return;
      case 'jump': if (!pr) { reply('no-pr'); return; } Page.jump(pr, msg.path, msg.line, msg.end).then(reply); return true;
      case 'viewed-get': Page.viewedGet(msg.paths || []).then(reply, () => reply(null)); return true;
      case 'viewed-set': Page.viewedSet(msg.items || []).then(reply, () => reply(null)); return true;
      case 'warm': Page.warm(msg.paths || []).then(reply, () => reply(null)); return true;
      case 'head': if (!pr) { reply({ error: 'no-pr' }); return; } Page.head(pr).then(reply, e => reply({ error: e.message || String(e), status: e.status || 0 })); return true;
      case 'team-comments': if (!pr) { reply({ error: 'no-pr' }); return; } Page.teamComments(pr).then(reply, e => reply({ error: e.message || String(e), status: e.status || 0 })); return true;
      case 'command':
        if (msg.name === 'expand') { openWide(msg.tabId).then(reply); return true; }
        if (msg.name === 'collapse') { if (closeWide() && msg.hint) toast('Click the PR Atlas icon to bring the side panel back'); reply(true); return; }
        if (pr && (msg.name === 'next' || msg.name === 'prev')) step(msg.name === 'next' ? 1 : -1);
    }
  });
  const viewing = watchViewing();
  Page.watchViewed(m => { if (alive() && GitHub.currentPR()) chrome.runtime.sendMessage({ type: 'viewed-page', ...m }).catch(() => {}); });
})();

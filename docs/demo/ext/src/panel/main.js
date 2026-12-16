// PR Atlas panel entry point (panel.html): builds the page, loads the PR (diff download, analysis in a worker),
// keyboard shortcuts, messages from the page script, boot.
import { S, TAB, WIDE, aiFull, atlasJob, isIdeasAtlas, isReviewed, item, site, ui } from './state.js';
import { closeModal, h, logo, modalOpen, svgIcon, toast } from './dom.js';
import { flushSaves, keepDiff, loadCache, takeHandoff, touchPR } from './store.js';
import { currentPR, tabHead, tabMeta, watchTab } from './tab.js';
import { checkCommits, setHead, watchCommits } from './fresh.js';
import { onPageViewed, syncViewed } from './viewed.js';
import { checkClaude, helperOk, hostCall, maybeAutoRun, recheckTeam, runAtlas, tickJobTimes } from './claude.js';
import { askViewing, collapse, continueReview, expandFull, followPage, nextIdea, openInDiff, reviewAndNext, select, setMode, showOverview, sideOf, step, stepBy } from './nav.js';
import { renderAll, renderPanel } from './views.js';
import { activeGraph } from './diagrams.js';
import { openAsk, openHelp, openSearch, openSettings } from './modals.js';
import { afterUpdate, checkForUpdate } from './update.js';
function scaffold() {
  ui.wrap = h('div', { class: 'pa-wrap compact' + (WIDE ? ' wide' : '') });
  ui.overlay = h('div', { class: 'pa-overlay', role: 'main', 'aria-label': 'PR Atlas' });
  ui.wrap.append(ui.overlay);
  document.body.append(ui.wrap);

  ui.title = h('div', { class: 'pa-title' });
  const iconBtn = (icon, label, fn) => h('button', { class: 'pa-icon', title: label, 'aria-label': label, onclick: fn }, svgIcon(icon));
  ui.top = h('header', { class: 'pa-top slim' },
    h('div', { class: 'pa-top-row' },
      h('div', { class: 'pa-brand', title: 'PR Atlas' }, logo(20)),
      ui.title,
      h('div', { class: 'pa-top-actions' },
        iconBtn('search', 'Find a file  ( / )', () => openSearch()),
        (ui.expandBtn = iconBtn(WIDE ? 'collapse' : 'expand', WIDE ? 'Back to the side panel (Esc)' : 'Full screen', () => expandFull())),
        (ui.settingsBtn = iconBtn('settings', 'AI connection & settings', () => openSettings())),
        iconBtn('help', 'Keyboard shortcuts  ( ? )', () => openHelp()))));
  ui.route = h('aside', { class: 'pa-route' });
  ui.stage = h('section', { class: 'pa-stage' });
  ui.foot = h('aside', { class: 'pa-drawer' });
  ui.jobs = h('div', { class: 'pa-jobs' });
  ui.overlay.append(ui.top, ui.jobs, h('div', { class: 'pa-body' }, ui.route, ui.stage, ui.foot));

  ui.mapHost = h('div', { class: 'pa-map' });
  ui.flowHost = h('div', { class: 'pa-flow', hidden: true });
  ui.seqHost = h('div', { class: 'pa-seq', hidden: true });
  ui.filters = h('div', { class: 'pa-filters' });
  ui.legend = h('div', { class: 'pa-legend' });
  ui.zoom = h('div', { class: 'pa-zoom' },
    h('button', { title: 'Zoom out (−)', onclick: () => activeGraph()?.zoomBy(1 / 1.25) }, svgIcon('minus')),
    h('button', { title: 'Fit to screen (F)', onclick: () => activeGraph()?.fit() }, svgIcon('fit')),
    h('button', { title: 'Zoom in (+)', onclick: () => activeGraph()?.zoomBy(1.25) }, svgIcon('plus')));
  ui.stageBar = h('div', { class: 'pa-stagebar' });
  ui.stage.append(ui.stageBar, ui.mapHost, ui.flowHost, ui.seqHost, ui.filters, ui.legend, ui.zoom);
  ui.route.addEventListener('mouseup', () => setTimeout(() => document.activeElement?.blur?.(), 0));
  ui.graph = new GraphView.View(ui.mapHost, {
    onSelect: id => { select(id, { reveal: false }); openInDiff(id); },
    onOpen: id => openInDiff(id)
  });
  ui.modal = h('div', { class: 'pa-modal-back', role: 'presentation', hidden: true, onclick: e => { if (e.target === ui.modal) closeModal(); } });
  ui.overlay.append(ui.modal);
  ui.toast = h('div', { class: 'pa-toast', role: 'status', 'aria-live': 'polite', hidden: true });
  ui.wrap.append(ui.toast);
}
export async function load(force = false) {
  const pr = currentPR();
  if (!pr) return;
  if (!force && S.pr && S.pr.key === pr.key && S.model) return;
  S.pr = pr; S.loading = true; S.error = null; S.model = null; if (S.meta?.key !== pr.key) S.meta = null; S.view = null; S.atlas = null; S.draft = null; S.selected = null; S.overview = true; S.atlasError = null; S.ghv = {}; S.ghPrId = null;
  ui.ovMore = false; ui.ivMore = null; ui.riskOpen = null; // what was opened by hand belongs to the previous PR
  touchPR(pr.key);
  renderAll();
  clearTimeout(ui.retryTimer);
  const slow = setTimeout(() => { if (S.loading && S.pr === pr) { S.loadNote = site() + ' is slow to produce the diff. Still trying…'; renderAll(); } }, 3500);
  const headP = TAB ? tabHead() : Promise.resolve(null); // asked before the diff: a push in between is caught next time
  try {
    const got = await fetchDiffResilient(pr);
    clearTimeout(slow); S.loadNote = '';
    if (S.pr !== pr) return;
    const diff = got.diff;
    const meta = await tabMeta();
    if (S.pr !== pr) return; // the user moved to another PR while we waited
    const { model, digest } = await analyzeOffThread(diff);
    if (S.pr !== pr) return;
    S.diff = diff; S.partial = new Set(got.partial || []); S.diffVia = got.via || 'web'; S.diffAt = Date.now();
    setHead(await headP);
    S.meta = { ...meta, key: pr.key };
    S.model = model; S.digest = digest;
    S.fps = Object.fromEntries(model.files.map(f => [f.path, f.fp]));
    await loadCache();
    if (S.pr !== pr) return;
    keepDiff();
    rebuild();
    S.loading = false; S.errorRetry = false;
    renderAll(true);
    maybeAutoRun();
    syncViewed();
  } catch (e) {
    clearTimeout(slow); S.loadNote = '';
    if (S.pr !== pr) return;
    S.loading = false; S.error = e.message || String(e); S.errorRetry = !!e.retry; renderAll();
    if (e.retry) ui.retryTimer = setTimeout(() => { if (S.pr === pr && S.error && document.visibilityState === 'visible') load(true); }, 20000);
  }
}
// The PR got new commits while the panel was open (fresh.js): load the new diff without losing your place.
// Returns true when the diff changed, false when it is the same, null when it could not be loaded.
export async function refresh() {
  const pr = S.pr, old = S.model; if (!pr || !old || S.loading) return null;
  let diff;
  try { diff = await GitHub.fetchDiff(pr); } catch { return null; }
  if (S.pr !== pr || S.model !== old) return null;
  S.diffAt = Date.now();
  if (diff === S.diff) return false;
  let res; try { res = await analyzeOffThread(diff); } catch { return null; }
  if (S.pr !== pr || S.model !== old || atlasJob()) return null;
  const fps = Object.fromEntries(res.model.files.map(f => [f.path, f.fp])), was = S.fps || {};
  if (Object.keys(fps).length === Object.keys(was).length && Object.keys(fps).every(p => was[p] === fps[p])) return false;
  await flushSaves(); // review ticks are re-read for the new version
  if (S.pr !== pr || S.model !== old) return null;
  S.diff = diff; S.partial = new Set(); S.diffVia = 'web';
  S.model = res.model; S.digest = res.digest; S.fps = fps;
  const hadGuide = isIdeasAtlas(S.atlas);
  await loadCache();
  if (S.pr !== pr || S.model !== res.model) return null;
  keepDiff(); rebuild(); renderAll();
  if (S.stale) toast('This PR got new commits. Changed files are marked; Update refreshes the guide for them.', 7000);
  else toast(hadGuide ? 'This PR got new commits' : 'This PR got new commits. The map now shows them.', 5000);
  recheckTeam(); // a team guide (CI) may follow the push
  return true;
}
// GitHub's .diff page can fail (5xx) on busy moments or slow diffs: the background retries both addresses,
// then the helper fetches it through the GitHub API with gh (no size or timeout limits of the web page).
async function fetchDiffResilient(pr) {
  const handed = await takeHandoff(pr);
  if (handed) return handed;
  try { return { diff: await GitHub.fetchDiff(pr), partial: [], via: 'web' }; } catch (e) {
    if (e.status === 404 || !e.retry || pr.kind === 'gitlab') throw e; // the gh fallback is GitHub's API
    S.loadNote = 'GitHub could not produce the diff (' + (e.status || 'network') + '). Fetching it through the GitHub CLI…'; renderAll();
    const st = await checkClaude();
    if (st.status !== 'ok') throw e;
    if (!helperOk()) { const err = new Error(e.message + '. Update the PR Atlas helper (run the installer again) so PR Atlas can load the diff through the GitHub CLI when this happens'); err.retry = true; err.status = e.status; throw err; }
    const r = await hostCall('diff', { pr: { owner: pr.owner, repo: pr.repo, number: pr.number } }, 200000);
    if (r.ok && r.diff && r.diff.startsWith('diff --git')) return { diff: r.diff, partial: r.partial || [], via: r.via || 'gh' };
    const err = new Error(e.message + (r.error ? '. Loading it through the GitHub CLI failed too (' + String(r.error).replace(/^GitHub:\s*/, '').replace(/\.$/, '') + ')' : '')); err.retry = true; err.status = e.status;
    throw err;
  }
}
// The analysis runs in a worker: on PRs with thousands of files it takes long enough to freeze the panel.
let worker = null, workerSeq = 0;
const workerJobs = new Map();
function analyzeOffThread(diff) {
  if (!worker) {
    worker = new Worker(chrome.runtime.getURL('src/analyzer-worker.js'));
    worker.onmessage = ({ data }) => {
      const j = workerJobs.get(data.id); if (!j) return;
      workerJobs.delete(data.id);
      if (data.error) j.reject(new Error('Could not analyze the diff: ' + data.error)); else j.resolve(data);
    };
    worker.onerror = e => {
      const err = new Error('Could not analyze the diff' + (e.message ? ': ' + e.message : '.'));
      for (const j of workerJobs.values()) j.reject(err);
      workerJobs.clear(); worker.terminate(); worker = null;
    };
  }
  const id = ++workerSeq;
  return new Promise((resolve, reject) => { workerJobs.set(id, { resolve, reject }); worker.postMessage({ id, diff }); });
}
export function rebuild() {
  const v = S.view = Guide.build(S.model, S.atlas || S.draft || null);
  if (!S.selected && S.savedSel) { const n = v.byPath.get(S.savedSel) || v.groups.get(S.savedSel); if (n) S.selected = n.groupId || n.id; }
  if (!S.selected || !v.stepOf.has(S.selected)) S.selected = v.order.find(id => !isReviewed(item(id))) || v.order[0] || null;
  indexFragments();
}
// GitHub names each file's diff 'diff-<sha256(path)>'; precompute them so following the page is a lookup
const fragCache = new Map();
async function indexFragments() {
  const v = S.view; if (!v) return;
  const map = new Map();
  for (const n of v.nodes.values()) {
    const ck = (S.pr?.kind === 'gitlab' ? 'gl:' : '') + n.path;
    let f = fragCache.get(ck); if (!f) { f = await GitHub.fragment(n.path, S.pr); fragCache.set(ck, f); }
    map.set(f, n.id);
  }
  if (S.view !== v) return;
  v.byFrag = map;
  if (ui.pendingFollow) followPage(ui.pendingFollow);
  askViewing();
}
const onOverview = () => !WIDE && S.overview && S.mode === 'guide';
function onKey(e) {
  const typing = e.composedPath().some(x => x instanceof HTMLElement && (x.tagName === 'INPUT' || x.tagName === 'TEXTAREA' || x.tagName === 'SELECT' || x.isContentEditable));
  if (e.key === 'Escape') { if (modalOpen()) { e.preventDefault(); closeModal(); } else if (WIDE) collapse(); else if (S.mode !== 'guide') setMode('guide'); else if (!S.overview) showOverview(); return; }
  if (typing || e.metaKey || e.ctrlKey || e.altKey || modalOpen()) return;
  const k = e.key, cur = S.view && S.view.nodes.get(S.selected);
  const act = {
    j: () => onOverview() ? continueReview() : step(1), k: () => onOverview() ? continueReview() : step(-1), ' ': () => onOverview() ? continueReview() : reviewAndNext(),
    n: () => nextIdea(1), p: () => nextIdea(-1),
    Enter: () => onOverview() ? continueReview() : S.selected && openInDiff(S.selected), m: () => !WIDE && setMode(S.mode === 'map' ? 'guide' : 'map'),
    e: () => cur && openAsk(cur), c: () => runAtlas({ fresh: S.view?.source === 'claude' }), '/': () => openSearch(), '?': () => openHelp(),
    f: () => activeGraph()?.fit(), '+': () => activeGraph()?.zoomBy(1.25), '=': () => activeGraph()?.zoomBy(1.25), '-': () => activeGraph()?.zoomBy(0.8)
  }[k] || (/^[1-9]$/.test(k) && cur && cur.spots[+k - 1] ? () => { const sp = cur.spots[+k - 1]; openInDiff(cur.id, sideOf(cur) + sp.line, sp.end); } : null);
  // before Claude has answered only these work: the guide's steps don't exist yet
  if (act && (S.view?.source === 'claude' || ['c', '?', '/'].includes(k))) { e.preventDefault(); e.stopPropagation(); act(); }
}
function onUrl() {
  const pr = currentPR();
  if (!pr) { S.pr = null; S.model = null; S.view = null; S.error = null; renderAll(); return; }
  if (!S.pr || S.pr.key !== pr.key) {
    S.model = null; S.view = null; S.pr = pr; S.error = null; ui._fitted = false;
    load(true);
  } else checkCommits('page'); // the same PR reloaded or changed tab: maybe after a push
}
function onMessage(msg, sender, reply) {
  const fromTab = sender.tab?.id === TAB;
  if (msg?.type === 'viewing') { if (!WIDE && fromTab) followPage(msg); return; }
  if (msg?.type === 'viewed-page') { if (!WIDE && fromTab) onPageViewed(msg); return; }
  // the ⌥⇧J / ⌥⇧K shortcuts, sent here first by the background; unanswered, they go to the page
  if (msg?.type === 'command' && msg.target === 'panel' && S.view && document.visibilityState === 'visible') {
    const id = stepBy(msg.name === 'next' ? 1 : -1); if (id) openInDiff(id);
    reply(true);
  }
}
function boot() {
  scaffold();
  const dark = matchMedia('(prefers-color-scheme: dark)'), applyTheme = () => ui.wrap.classList.toggle('dark', dark.matches);
  applyTheme(); dark.addEventListener('change', applyTheme);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', () => { if (S.mode === 'map' && S.selected) ui.graph.reveal(S.selected); });
  window.addEventListener('pagehide', () => { flushSaves(); });
  chrome.runtime.onMessage.addListener(onMessage);
  watchTab(onUrl);
  checkClaude().then(() => checkForUpdate());
  afterUpdate();
  setInterval(tickJobTimes, 1000);
  watchCommits();
  watchSetup();
  if (WIDE) { window.parent.postMessage({ pa: 'wide-ready' }, '*'); return; }
  if (!TAB) return;
  chrome.runtime.connect({ name: 'panel:' + TAB }); // the background disables the panel for this tab once it closes
  chrome.tabs.sendMessage(TAB, { type: 'command', name: 'collapse' }).catch(() => {}); // the panel is back: no full screen underneath
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    askViewing();
    if (S.model && Date.now() - (S.viewedSyncAt || 0) > 30000) syncViewed();
    recheckTeam();
    checkCommits('shown');
  });
}

// While the "Connect an AI" card is up, look for the helper every few seconds: the installer finishes in a terminal,
// and the panel picks it up on its own instead of waiting for "Check again". Stops after 20 minutes.
function watchSetup() {
  const until = Date.now() + 20 * 60e3;
  const t = setInterval(async () => {
    if (Date.now() > until) return clearInterval(t);
    if (S.claude.status !== 'missing' || document.hidden) return;
    const r = await checkClaude(true);
    if (r.status === 'ok') { clearInterval(t); toast(aiFull() + ' connected'); renderPanel(); maybeAutoRun(); }
  }, 5000);
}

boot();

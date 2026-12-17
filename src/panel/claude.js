// The local Claude Code helper, reached through background.js (native messaging): status, jobs, finding the
// main ideas, updating a guide for new commits, sharing it on the PR, explanations, diagrams, cost estimates.
import { A, S, TAB, agent, aiFull, aiName, atlasJob, isGitHub, isGuideJob, isIdeasAtlas, preset, presetRun, ui } from './state.js';
import { OS, closeModal, fmtElapsed, h, median, modalOpen, showModal, toast } from './dom.js';
import { put, saveCache, staleInfo } from './store.js';
import { logItems, renderAll, renderPanel } from './views.js';
import { renderDiagram } from './diagrams.js';
import { installCmd, installWhere, openAsk, openSetup } from './modals.js';
import { rebuild } from './main.js';
// take a guide (fresh run, update or a teammate's) as the one for this version of the PR
function adoptAtlas(atlas, { stale = null, diffKey = null, fps = null, shared = null } = {}) {
  const keep = S.cache.diffKey === S.model.key ? S.cache : {};
  S.cache = { diffKey: stale ? diffKey : S.model.key, fps: stale ? fps : S.fps, flow: keep.flow || {}, seq: keep.seq || {}, explain: keep.explain || {}, atlas, shared };
  S.atlas = atlas; S.stale = stale; S.draft = null;
  saveCache();
  S.selected = null; S.overview = true; rebuild(); renderAll(true);
}
let port = null;
const pending = new Map();
function getPort() {
  if (port) return port;
  port = chrome.runtime.connect({ name: 'claude' });
  port.onMessage.addListener(onPortMessage);
  port.onDisconnect.addListener(() => {
    port = null;
    const err = 'Connection to the PR Atlas helper closed.';
    for (const [id, j] of S.jobs) { j.reject(new Error(err)); S.jobs.delete(id); }
    for (const cb of calls.values()) cb({ ok: false, error: err });
    calls.clear();
    pending.get('status')?.({ ok: false, error: err }); pending.delete('status');
    renderJobs(); if (S.view) renderPanel();
  });
  return port;
}
const calls = new Map(), chunks = new Map();
export function hostCall(type, payload, ms = 30000) {
  return new Promise(resolve => {
    const id = type + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const t = setTimeout(() => { calls.delete(id); resolve({ ok: false, error: 'No answer from the PR Atlas helper.' }); }, ms);
    calls.set(id, r => { clearTimeout(t); resolve(r); });
    try { getPort().postMessage({ type, id, payload }); } catch (e) { calls.delete(id); clearTimeout(t); resolve({ ok: false, error: e.message }); }
  });
}
function onPortMessage(msg) {
  if (msg.type === 'chunk') { const c = chunks.get(msg.id) || []; c[msg.i] = msg.data; chunks.set(msg.id, c); return; }
  if (msg.type === 'reply') {
    if (msg.chunks) { msg.diff = (chunks.get(msg.id) || []).join(''); chunks.delete(msg.id); }
    const cb = calls.get(msg.id); calls.delete(msg.id); cb && cb(msg); return;
  }
  if (msg.type === 'status') { const r = pending.get('status'); pending.delete('status'); r && r(msg); return; }
  if (msg.type === 'host-down') {
    S.claude = { status: 'missing', error: msg.error };
    for (const [id, j] of S.jobs) { S.jobs.delete(id); j.reject(new Error(msg.error || 'The PR Atlas helper stopped.')); }
    for (const cb of calls.values()) cb({ ok: false, error: msg.error || 'The PR Atlas helper stopped.' });
    calls.clear();
    renderJobs(); if (S.view) renderPanel(); return;
  }
  const job = S.jobs.get(msg.id); if (!job) return;
  if (msg.type === 'progress') {
    job.progress = msg.text; job.log.push(msg.text);
    // the first ideas while the AI still writes the rest: the reviewer can start reading at once
    if (msg.partial && job.kind === 'atlas' && job.prKey === S.pr?.key && job.diffKey === S.model?.key && !isIdeasAtlas(S.atlas) && isIdeasAtlas(msg.partial)) {
      S.draft = msg.partial; rebuild(); renderAll();
    }
    renderJobs(); refreshJobViews(job);
  }
  else if (msg.type === 'result') { S.jobs.delete(msg.id); job.resolve(msg); renderJobs(); }
  else if (msg.type === 'error') { S.jobs.delete(msg.id); job.reject(new Error(msg.message)); renderJobs(); if (isGuideJob(job) && S.view) renderPanel(); }
}
function refreshJobViews(job) {
  if (isGuideJob(job)) {
    const el = ui.overlay.querySelector('.pa-cs-prog'); if (el) el.textContent = (job.kind === 'update' ? 'Updating the guide: ' : S.view?.source === 'claude' ? 'Re-analyzing: ' : '') + job.progress;
    const ul = ui.overlay.querySelector('.pa-log'); if (ul) ul.replaceChildren(...logItems(job));
  }
  if (job.kind === 'explain' && ui.askFor === job.focus && modalOpen()) { const el = ui.modal.querySelector('.pa-inline-job span:last-child'); if (el) el.textContent = job.progress; }
  if (job.kind === 'flow' || job.kind === 'seq') { const el = (job.kind === 'flow' ? ui.flowHost : ui.seqHost).querySelector('.pa-inline-job'); if (el) el.lastChild.textContent = job.progress; }
}
let claudeCheck = null;
export function checkClaude(force) {
  if (claudeCheck) return claudeCheck; // callers at the same moment share one check (one status reply comes back)
  claudeCheck = checkClaudeNow(force).finally(() => { claudeCheck = null; });
  return claudeCheck;
}
async function checkClaudeNow(force) {
  if (S.claude.status === 'ok' && !force) return S.claude;
  S.claude.status = 'checking';
  const p = getPort();
  const res = await new Promise(resolve => { pending.set('status', resolve); p.postMessage({ type: 'status' }); setTimeout(() => resolve({ ok: false, error: 'No answer from the PR Atlas helper.' }), 15000); });
  S.claude = res.ok ? { status: 'ok', version: res.version, agents: res.agents || { claude: res.version || '?' }, host: res.host || '', gh: !!res.gh,
    lock: res.lock || '', selfUpdate: res.selfUpdate !== false, restricted: !!res.restricted, presets: res.presets || null } : { status: 'missing', error: res.error };
  return S.claude;
}
function basePayload() {
  const m = S.model, p = preset(), [model, effort] = presetRun(agent(), p);
  const f = A.payloadFields ? A.payloadFields(m) : null; // files, groups and digest exactly as CI and the benchmarks send them
  return {
    pr: { kind: S.pr.kind || 'github', host: S.pr.host || 'github.com', owner: S.pr.owner, repo: S.pr.repo, number: S.pr.number, url: S.pr.root, title: S.meta?.title || '', body: S.meta?.body || '' },
    diff: S.diff.length > 6e6 ? S.diff.slice(0, 6e6) : S.diff,
    files: f ? f.files : m.files.map(f => ({ path: f.path, status: f.status, add: f.add, del: f.del, role: f.role })),
    groups: f ? f.groups : (m.groups || []).map(g => ({ id: g.id, title: g.title, note: g.note, paths: g.paths })),
    digest: S.digest,
    // helpers before 3.18 ignore preset and use the model and effort it stands for
    agent: agent(), preset: p, model, effort
  };
}
async function startJob(kind, extra, title, quiet) {
  const st = await checkClaude();
  if (st.status !== 'ok') { if (!quiet) openSetup(st.error); throw new Error('no-claude'); }
  const id = kind + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const job = { id, kind, focus: extra.focus || null, title, started: Date.now(), progress: 'Starting ' + aiFull() + '…', log: [], prKey: S.pr?.key, diffKey: S.model?.key };
  const done = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
  S.jobs.set(id, job);
  getPort().postMessage({ type: 'run', id, kind, payload: { ...basePayload(), ...extra } });
  renderJobs();
  if (isGuideJob(job) && S.view) renderPanel();
  return done;
}
export function cancelJob(j) {
  port?.postMessage({ type: 'cancel', id: j.id }); S.jobs.delete(j.id); j.reject(new Error('cancelled'));
  dropDraft();
  if (isGuideJob(j)) S.autoStopped = S.pr?.key;
  renderJobs(); if (S.view) renderPanel();
}
export function renderJobs() {
  if (!ui.jobs) return;
  const jobs = [...S.jobs.values()].filter(j => j.kind !== 'atlas');
  ui.jobs.replaceChildren(...jobs.map(j => h('div', { class: 'pa-job' }, h('span', { class: 'pa-dot' }),
    h('div', { class: 'pa-job-body' }, h('b', {}, j.title), h('span', {}, j.progress)),
    h('span', { class: 'pa-job-time', 'data-start': j.started }, fmtElapsed(j.started)),
    h('button', { class: 'pa-mini', title: 'Cancel', onclick: () => cancelJob(j) }, '×'))));
}
export const tickJobTimes = () => { for (const el of ui.overlay.querySelectorAll('.pa-job-time')) el.textContent = fmtElapsed(+el.dataset.start); };
export async function runAtlas({ fresh = false, auto = false } = {}) {
  if (!S.model) { if (!auto) toast(S.error ? 'The PR did not load: ' + S.error : 'Still loading the PR…'); return; }
  if (atlasJob()) { if (!auto) toast(aiName() + ' is already analyzing this PR'); return; }
  const pr = S.pr, key = S.model.key;
  S.atlasError = null;
  try {
    const p = startJob('atlas', fresh ? { noCache: true } : {}, 'Finding the main ideas', auto);
    const res = await p;
    if (S.pr !== pr || S.model?.key !== key) return;
    if (!isIdeasAtlas(res.data)) throw new Error(aiName() + ' returned an old-format answer. Re-run the helper installer.');
    recordRun(res); adoptAtlas(res.data);
    // no toast: the source line already says when and how long
  } catch (e) {
    dropDraft();
    if (e.message !== 'no-claude' && e.message !== 'cancelled') { S.atlasError = e.message; if (isIdeasAtlas(S.atlas)) toast(aiName() + ': ' + e.message, 8000); }
    if (S.view) renderPanel();
  }
}
// a run that stopped before the end leaves no half guide behind
function dropDraft() { if (S.draft) { S.draft = null; if (S.model) { rebuild(); renderAll(); } } }
// Claude runs on its own when the panel opens on a PR (setting), once per diff; results are cached by the helper too.
// It never starts from just visiting GitHub.
export const AUTO_MIN_FILES = 10;
export const autoMode = () => ['large', 'ask'].includes(S.settings.autoRun) ? S.settings.autoRun : 'always';
const wantsAuto = () => autoMode() === 'always' || (autoMode() === 'large' && S.model.stats.files >= AUTO_MIN_FILES);
export async function maybeAutoRun() {
  if (!S.model) return;
  if (isIdeasAtlas(S.atlas) && !S.stale) return;
  renderPanel();
  const team = checkTeam(); // a guide on the PR (CI or a teammate) needs no AI and no helper: look while the helper answers
  const st = await checkClaude();
  await team;
  if (st.status === 'ok' && (!isIdeasAtlas(S.atlas) || S.stale) && !S.sharedOld) await checkShared();
  // a guide for an earlier version (ours or a teammate's) stays on screen: the reviewer decides whether to update
  if (isIdeasAtlas(S.atlas) || S.sharedOld) { renderPanel(); return; }
  if (st.status === 'ok' && wantsAuto() && S.autoStopped !== S.pr?.key) runAtlas({ auto: true }); else renderPanel();
}
// Sharing, updates, the gh diff fallback and Viewed sync need helper 3.7+. Installers since 3.5 run the
// helper straight from the extension folder, so it updates with the extension.
const MIN_HELPER = [3, 7, 0];
export const helperOk = () => { const v = String(S.claude.host || '0').split('.').map(Number); for (let i = 0; i < 3; i++) if ((v[i] || 0) !== MIN_HELPER[i]) return (v[i] || 0) > MIN_HELPER[i]; return true; };
// PR Atlas for Teams (CI) or a teammate's Share posted a guide on the PR as a comment: use it instead of running an AI.
// The page script reads the comments with the user's own login (private repos too); public GitHub repos also work
// through GitHub's public API when that fails. Nothing here needs the helper or an AI.
async function teamComments(pr) {
  let r = null;
  try { r = await chrome.tabs.sendMessage(TAB, { type: 'team-comments' }); } catch {}
  if (r && Array.isArray(r.comments)) return r;
  if (pr.kind === 'gitlab') return null;
  try {
    const api = 'https://api.github.com/repos/' + pr.owner + '/' + pr.repo, comments = [];
    for (let page = 1; page <= 5; page++) {
      const res = await fetch(api + '/issues/' + pr.number + '/comments?per_page=100&page=' + page, { credentials: 'omit', headers: { accept: 'application/vnd.github+json' } });
      if (!res.ok) return null;
      const batch = await res.json();
      for (const c of batch) if (Team.hasGuide(c.body)) comments.push({ id: c.id, login: c.user?.login, assoc: c.author_association, bot: c.user?.type === 'Bot', body: c.body, url: c.html_url, at: c.updated_at });
      if (batch.length < 100) break;
    }
    let author = null;
    if (comments.some(c => !Team.isCI(c.body))) try { author = (await (await fetch(api + '/pulls/' + pr.number, { credentials: 'omit' })).json()).user?.login || null; } catch {}
    return { comments, author };
  } catch { return null; }
}
export function recheckTeam() { if (S.model && !S.loading) checkTeam().catch(() => {}); } // panel shown again: CI may have posted the guide since
async function checkTeam() {
  if (!S.model || (isIdeasAtlas(S.atlas) && !S.stale)) return;
  // found nothing (or the fetch failed)? look again after a minute: CI may still be making the guide
  if (S.teamFor === S.model.key && (S.teamFound || Date.now() - (S.teamAt || 0) < 60000)) return;
  const pr = S.pr, key = S.model.key;
  S.teamFor = key; S.teamAt = Date.now(); S.teamFound = false; S.sharedOld = null;
  const r = await teamComments(pr);
  if (S.pr !== pr || S.model?.key !== key || !r || !r.comments.length) return;
  const f = await Team.pick(r.comments, { key, fps: S.fps, files: S.model.files.map(x => x.path), groups: S.model.groups || [], kind: pr.kind || 'github', prAuthor: r.author });
  if (!f || S.pr !== pr || S.model?.key !== key) return;
  S.teamFound = true;
  S.sharedFor = key; // the helper need not look again
  useFound(f);
}
function useFound(f) {
  const { atlas, fps, shared, match } = f;
  if (shared.byAuthor) { if (!isIdeasAtlas(S.atlas)) { S.sharedOld = { atlas, fps, shared, match }; renderPanel(); } return; } // ask first: they wrote the code
  if (match) {
    if (!isIdeasAtlas(S.atlas) || S.stale) { adoptAtlas(atlas, { shared }); toast(shared.ci ? 'Loaded the team guide made in CI' : 'Loaded the guide ' + (shared.by ? '@' + shared.by : 'a teammate') + ' shared on this PR'); }
    return;
  }
  if (!isIdeasAtlas(S.atlas)) { S.sharedOld = { atlas, fps, shared }; renderPanel(); }
}
// the helper's way (gh): for helpers whose page script could not read the comments
async function checkShared() {
  if (S.sharedFor === S.model.key || !isGitHub() || !helperOk() || S.claude.gh === false) return;
  S.sharedFor = S.model.key; S.sharedOld = null;
  const pr = S.pr, key = S.model.key;
  const r = await hostCall('shared', { pr: { owner: pr.owner, repo: pr.repo, number: pr.number }, diffKey: key,
    files: S.model.files.map(f => ({ path: f.path })), groups: (S.model.groups || []).map(g => ({ id: g.id, title: g.title, note: g.note, paths: g.paths })) }, 12000);
  if (S.pr !== pr || S.model?.key !== key || !r.ok || !r.found || !isIdeasAtlas(r.atlas)) return;
  const shared = { by: r.by, url: r.url, at: r.at, byAuthor: !!r.byAuthor && !r.mine, ci: r.ci || null };
  useFound({ atlas: r.atlas, fps: r.fps, shared, match: !!r.match });
}
export function useSharedOld() {
  const o = S.sharedOld; if (!o) return;
  S.sharedOld = null;
  if (o.match) return adoptAtlas(o.atlas, { shared: o.shared });
  adoptAtlas(o.atlas, { shared: o.shared, stale: staleInfo(o.fps && Object.keys(o.fps).length ? o.fps : null) || null, diffKey: 'shared', fps: o.fps });
}
// new commits: Claude gets the previous guide and only what changed, and keeps the structure
export async function runUpdate() {
  if (!S.stale || !isIdeasAtlas(S.atlas)) return runAtlas({ fresh: true });
  if (S.claude.status !== 'ok') return S.cache.shared?.ci ? toast('Your team’s CI updates this guide after new commits. Reopen the panel in a few minutes.', 8000) : openSetup(S.claude.error);
  if (!helperOk()) return openSetupOld();
  if (atlasJob()) return toast(aiName() + ' is already working on this PR');
  const pr = S.pr, key = S.model.key, st = S.stale;
  const prev = { ...S.atlas }; delete prev._meta;
  S.atlasError = null;
  try {
    const p = startJob('update', { prev, prevKey: S.cache.diffKey || '', changed: st.unknown ? S.model.files.map(f => f.path) : st.changed, added: st.added, removed: st.removed }, 'Updating the guide');
    renderPanel();
    const res = await p;
    if (S.pr !== pr || S.model?.key !== key) return;
    if (!isIdeasAtlas(res.data)) throw new Error(aiName() + ' returned no ideas.');
    recordRun(res); adoptAtlas(res.data);
    toast('Guide updated for the new commits');
  } catch (e) {
    if (e.message !== 'no-claude' && e.message !== 'cancelled') toast(aiName() + ': ' + e.message, 8000);
    renderPanel();
  }
}
// sharing: one comment on the PR, posted with the user's gh
function openSetupOld() {
  showModal(h('div', { class: 'pa-settings' }, h('h3', {}, 'Update the PR Atlas helper'),
    h('p', {}, 'This needs a newer helper than the one Chrome is using' + (S.claude.host ? ' (' + S.claude.host + ')' : '') + '. Run the installer again; it fetches the latest helper.'),
    h('p', { class: 'pa-sub' }, installWhere), installCmd(),
    h('div', { class: 'pa-row-btns' }, h('button', { class: 'pa-btn primary', onclick: async () => { await checkClaude(true); closeModal(); toast(helperOk() ? 'Helper is up to date' : 'Still the old helper'); } }, 'Check again'))));
}
export function openShare() {
  if (!isIdeasAtlas(S.atlas) || S.stale) return toast(S.stale ? 'Update the guide for the new commits first' : 'Analyze the PR first');
  if (!helperOk()) return openSetupOld();
  if (S.claude.gh === false) return toast('Sharing uses the GitHub CLI: install gh (' + (OS === 'windows' ? 'winget install GitHub.cli' : OS === 'mac' ? 'brew install gh' : 'cli.github.com') + ') and run gh auth login.', 8000);
  const pr = S.pr, again = !!S.cache.sharedUrl;
  showModal(h('div', { class: 'pa-settings' }, h('h3', {}, 'Share this guide with your team'),
    h('p', {}, (again ? 'Updates your PR Atlas comment on ' : 'Posts one comment on ') + pr.owner + '/' + pr.repo + ' #' + pr.number + ' through your GitHub CLI (gh).'),
    h('p', { class: 'pa-sub' }, 'Everyone who can see this PR sees a short summary: the ideas, the files to read and what to check. The full guide is hidden inside the comment, so teammates with PR Atlas open it instantly without running their AI. Review ticks stay personal.'),
    h('div', { class: 'pa-row-btns' },
      h('button', { class: 'pa-btn primary', onclick: e => doShare(e.currentTarget) }, again ? 'Update comment' : 'Post comment'),
      h('button', { class: 'pa-btn ghost', onclick: closeModal }, 'Cancel'))));
}
async function doShare(btn) {
  btn.disabled = true; btn.textContent = 'Posting…';
  const r = await hostCall('share', { pr: { owner: S.pr.owner, repo: S.pr.repo, number: S.pr.number }, atlas: S.atlas, diffKey: S.model.key, fps: S.fps,
    files: S.model.files.map(f => ({ path: f.path })), groups: (S.model.groups || []).map(g => ({ id: g.id, title: g.title, note: g.note, paths: g.paths })) }, 60000);
  closeModal();
  if (!r.ok) return toast(r.error || 'Could not post the comment', 9000);
  S.cache.sharedUrl = r.url; saveCache(); renderPanel();
  toast(r.updated ? 'Your PR Atlas comment is updated' : 'Shared as a comment on the PR');
}
// cost & time of past runs (as reported by Claude Code), to show what a new run will likely take
function recordRun(res) {
  const u = res.data?._meta?.usage; if (!u || res.meta?.cached) return;
  const st = S.model.stats;
  S.runs = [...(S.runs || []), { at: Date.now(), files: st.files, lines: st.add + st.del, usd: typeof u.usd === 'number' ? u.usd : null, seconds: res.data._meta.seconds || Math.round((u.ms || 0) / 1000), preset: u.preset || '' }].slice(-40);
  put({ 'pa:runs': S.runs });
}
// A run's size: changed lines, plus a share for each file (each adds a digest line and an excerpt).
const runSize = r => (r.lines || 0) + 10 * (r.files || 0);
export function estimate() {
  const all = (S.runs || []).filter(r => r.seconds > 0), same = all.filter(r => r.preset === preset());
  // runs from before presets (3.17 and older) read file by file and took minutes: they would overstate the wait
  const runs = same.length ? same : all.filter(r => r.preset), st = S.model.stats, size = runSize({ lines: st.add + st.del, files: st.files });
  if (!runs.length) return null;
  const near = runs.filter(r => runSize(r) >= size / 2.5 && runSize(r) <= size * 2.5);
  // much bigger than anything run before: the median of small PRs would promise seconds for a job that takes minutes
  if (!near.length && size > 2.5 * Math.max(...runs.map(runSize))) return { bigger: true, n: runs.length };
  const use = near.length ? near : runs;
  return { usd: median(use.map(r => r.usd)), seconds: median(use.map(r => r.seconds)), n: use.length, similar: use === near };
}
export async function runExplain(n, question) {
  const pr = S.pr, key = S.model?.key;
  try {
    const p = startJob('explain', { focus: n.path, question: question || '' }, 'Explaining ' + n.name);
    refreshAsk(n);
    const res = await p;
    if (S.pr !== pr || S.model?.key !== key) return; // you moved to another PR meanwhile (the helper keeps the answer cached)
    S.cache.explain[n.path] = { text: res.data.text, question: question || '' }; saveCache();
    refreshAsk(n);
  } catch (e) { if (e.message !== 'no-claude' && e.message !== 'cancelled') toast(aiName() + ': ' + e.message, 7000); refreshAsk(n); }
}
const refreshAsk = n => { if (ui.askFor === n.path && modalOpen()) openAsk(n); };
export async function runDiagram(kind, focus) {
  const pr = S.pr, key = S.model?.key;
  try {
    const p = startJob(kind, { focus: focus || null }, (kind === 'flow' ? 'Data flow' : 'Sequence') + (focus ? ' around ' + A.base(focus) : ' for the PR'));
    if (S.mode === kind) renderDiagram(kind);
    const res = await p;
    if (S.pr !== pr || S.model?.key !== key) return;
    S.cache[kind] = S.cache[kind] || {}; S.cache[kind][focus || '_pr'] = res.data; saveCache();
    if (S.mode === kind) renderDiagram(kind);
  } catch (e) { if (e.message !== 'no-claude' && e.message !== 'cancelled') toast(aiName() + ': ' + e.message, 7000); if (S.mode === kind) renderDiagram(kind); }
}

// Review ticks, kept in sync with GitHub's own "Viewed" checkbox. Ticks go to the checkbox on the page when the
// file is rendered there, otherwise through gh (GraphQL); GitHub's state is read the same two ways. The last state
// seen on GitHub is remembered per PR, so on open we can tell who changed a file since: GitHub's change wins if
// GitHub changed, ours is sent if we did.
import { S, TAB, isGitHub, site, syncOn, ui } from './state.js';
import { toast } from './dom.js';
import { put, saveReviewed } from './store.js';
import { checkClaude, helperOk, hostCall } from './claude.js';
import { renderAll, renderPanel } from './views.js';
export function setReviewed(n, on, fromGitHub) {
  const paths = n.group ? n.members.map(id => S.view.nodes.get(id).path) : [n.path];
  const changed = paths.filter(p => S.reviewed.has(p) !== on);
  for (const p of paths) on ? S.reviewed.add(p) : S.reviewed.delete(p);
  saveReviewed();
  if (!fromGitHub && changed.length) pushViewed(changed, on);
}
const prRef = pr => ({ owner: pr.owner, repo: pr.repo, number: pr.number });
async function ghReady() {
  if (S.claude.status === 'checking' || S.claude.status === 'unknown') await checkClaude();
  return isGitHub() && S.claude.status === 'ok' && helperOk() && S.claude.gh !== false; // the API side is GitHub's (gh); GitLab keeps Viewed in the browser
}
let ghvTimer = 0;
function markGh(paths, on) {
  if (!S.pr) return;
  for (const p of paths) S.ghv[p] = on;
  const k = 'pa:ghv:' + S.pr.key, val = { ...S.ghv };
  clearTimeout(ghvTimer); ghvTimer = setTimeout(() => put({ [k]: val }), 200);
}
function viewedTrouble(err) {
  if (ui.viewedWarned) return; ui.viewedWarned = true;
  // the GitHub CLI's raw output (URLs, API paths) means nothing in a toast: say why in a few words, keep the rest in the console
  const e = String(err || '').replace(/^GitHub:\s*/, '');
  const why = /auth login|not logged in|401|bad credentials/i.test(e) ? 'the GitHub CLI is not signed in (run gh auth login)'
    : /403|forbidden|permission|not accessible|not enabled/i.test(e) ? 'no permission for this repository'
    : /rate limit/i.test(e) ? 'GitHub’s rate limit, try again later'
    : /network|timed? ?out|could not resolve|ENOTFOUND|ECONN/i.test(e) ? 'a network error'
    : /^[^/{}]{1,90}$/.test(e) ? e : 'a GitHub CLI error';
  if (e) console.warn('[PR Atlas] Viewed sync:', e);
  toast('Could not sync ' + site() + '’s “Viewed” for some files: ' + why + '. PR Atlas keeps your ticks here.', 6000);
}
async function pushViewed(paths, on) {
  if (!syncOn() || !paths.length || !TAB || !S.pr) return;
  const pr = S.pr;
  let missing = paths;
  const bulk = paths.length > 12 && await ghReady(); // many files at once: one API call instead of hundreds of clicks
  if (!bulk) try { const r = await chrome.tabs.sendMessage(TAB, { type: 'viewed-set', items: paths.map(path => ({ path, on })) }); if (r) { missing = r.missing || []; markGh(r.done || [], on); } } catch {}
  if (!missing.length || S.pr !== pr || !(await ghReady()) || S.pr !== pr) return;
  const r = await hostCall('viewed', { op: 'set', pr: prRef(pr), paths: missing, viewed: on, prId: S.ghPrId }, 120000);
  if (S.pr !== pr) return;
  if (r.ok) { S.ghPrId = r.prId || S.ghPrId; markGh(missing, on); } else viewedTrouble(r.error);
}
export async function syncViewed() {
  if (!syncOn() || !S.model || !S.pr) return;
  const pr = S.pr, model = S.model, k = 'pa:ghv:' + pr.key;
  S.viewedSyncAt = Date.now();
  const last = (await chrome.storage.local.get(k).catch(() => ({})))[k] || {};
  let gh = null;
  if (await ghReady()) {
    const r = await hostCall('viewed', { op: 'get', pr: prRef(pr) }, 90000);
    if (r.ok && r.files) { gh = {}; for (const [p, st] of Object.entries(r.files)) gh[p] = st === 'VIEWED'; S.ghPrId = r.prId || null; }
  }
  if (!gh && TAB) try { gh = await chrome.tabs.sendMessage(TAB, { type: 'viewed-get', paths: Object.keys(S.fps) }); } catch {}
  if (!gh || S.pr !== pr || S.model !== model) return;
  const tick = [], untick = [], on = [], off = [];
  for (const p of Object.keys(S.fps)) {
    if (!(p in gh)) continue;
    const g = gh[p], l = S.reviewed.has(p), was = last[p];
    if (was === undefined) { if (g && !l) tick.push(p); else if (!g && l) on.push(p); } // first look: keep both sides' ticks
    else if (g !== was) { if (g !== l) (g ? tick : untick).push(p); }                     // changed on GitHub since
    else if (l !== g) (l ? on : off).push(p);                                              // changed here and not sent yet
  }
  S.ghv = Object.assign({}, last, gh);
  markGh([], true);
  for (const p of tick) S.reviewed.add(p);
  for (const p of untick) S.reviewed.delete(p);
  if (tick.length || untick.length) {
    saveReviewed(); renderAll();
    toast('Matched ' + site() + '’s “Viewed”: ' + [tick.length ? tick.length + ' file' + (tick.length === 1 ? '' : 's') + ' ticked' : '', untick.length ? untick.length + ' unticked' : ''].filter(Boolean).join(', '));
  }
  if (on.length) pushViewed(on, true);
  if (off.length) pushViewed(off, false);
}
let refreshTimer = 0;
export function onPageViewed(msg) {
  const v = S.view; if (!syncOn() || !v) return;
  const id = msg.path ? v.byPath.get(msg.path)?.id : v.byFrag?.get(msg.frag), n = id && v.nodes.get(id);
  if (!n) return;
  if (msg.viewed == null) { clearTimeout(refreshTimer); refreshTimer = setTimeout(syncViewed, 1200); return; } // the page didn't say: ask GitHub
  markGh([n.path], msg.viewed);
  if (S.reviewed.has(n.path) === msg.viewed) return;
  setReviewed(n, msg.viewed, true);
  renderPanel();
}
// GitHub loads big diffs lazily: ask it for the current and next files ahead of time
let warmTimer = 0;
export function warmNext(id) {
  if (!TAB || !S.view) return;
  clearTimeout(warmTimer);
  warmTimer = setTimeout(() => {
    const v = S.view; if (!v) return;
    const i = v.stepOf.get(id) ?? 0, paths = [];
    for (let k = i; k < v.order.length && paths.length < 4; k++) { const n = v.nodes.get(v.order[k]); if (n && !n.file.binary) paths.push(n.path); }
    if (paths.length) chrome.tabs.sendMessage(TAB, { type: 'warm', paths }).catch(() => {});
  }, 250);
}

// What the panel keeps in chrome.storage: the guide per PR, review ticks, position, settings, the diff
// handed between the side panel and full screen, and forgetting old PRs (gc.js).
import { S, isIdeasAtlas, item } from './state.js';
import { toast } from './dom.js';
import { INDEX_KEY, gcPlan, seedIndex } from './gc.js';
// Switching between the side panel and full screen reuses the diff that is already loaded: no second download
// (big PRs take GitHub seconds to produce, and a different copy could look like new commits).
const DIFF_KEY = 'pa:diff', HANDOFF_KEY = 'pa:handoff';
export function keepDiff() {
  if (!S.diff || S.diff.length > 7e6) return;
  chrome.storage.session.set({ [DIFF_KEY]: { key: S.pr.key, diff: S.diff, partial: [...(S.partial || [])], via: S.diffVia } }).catch(() => {});
}
export function markHandoff() {
  if (!S.pr || !S.diff) return Promise.resolve();
  return chrome.storage.session.set({ [HANDOFF_KEY]: { key: S.pr.key, at: Date.now() } }).catch(() => {});
}
export async function takeHandoff(pr) {
  try {
    const got = await chrome.storage.session.get([DIFF_KEY, HANDOFF_KEY]), m = got[HANDOFF_KEY], d = got[DIFF_KEY];
    if (!m || m.key !== pr.key || Date.now() - m.at > 60000 || !d || d.key !== pr.key || !d.diff) return null;
    chrome.storage.session.remove(HANDOFF_KEY).catch(() => {});
    return { diff: d.diff, partial: d.partial || [], via: d.via || 'handoff' };
  } catch { return null; }
}
const cacheKey = () => 'pa:' + S.pr.key;
export async function loadCache() {
  S.cache = { diffKey: S.model.key, flow: {}, seq: {}, explain: {} };
  S.savedSel = null; S.reviewed = new Set(); S.reviewedBefore = new Set();
  try {
    const got = (await chrome.storage.local.get([cacheKey(), 'pa:settings', 'pa:visited:' + S.pr.key, 'pa:sel:' + S.pr.key, 'pa:runs']));
    S.runs = Array.isArray(got['pa:runs']) ? got['pa:runs'] : [];
    S.savedSel = got['pa:sel:' + S.pr.key] || null;
    const c = got[cacheKey()];
    S.stale = null;
    if (c && c.diffKey === S.model.key) S.cache = Object.assign(S.cache, c);
    else if (c && isIdeasAtlas(c.atlas)) { // the PR moved on since this guide was made
      S.stale = staleInfo(c.fps);
      if (S.stale) S.cache = Object.assign(S.cache, { atlas: c.atlas, fps: c.fps, diffKey: c.diffKey, shared: c.shared, sharedUrl: c.sharedUrl });
      else S.cache = Object.assign(S.cache, c, { diffKey: S.model.key, fps: S.fps }); // same content after all
    }
    S.atlas = isIdeasAtlas(S.cache.atlas) ? S.cache.atlas : null;
    S.settings = Object.assign(S.settings, got['pa:settings'] || {});
    // reviewed files remember the version of the diff they were reviewed at
    const rv = got['pa:visited:' + S.pr.key]?.rv || {}, same = p => rv[p] === S.fps[p] || S.partial.has(p);
    for (const p of Object.keys(rv)) if (S.fps[p]) (same(p) ? S.reviewed : S.reviewedBefore).add(p);
  } catch {}
}
// which files differ between the version a guide was made for and the one on screen
export function staleInfo(oldFps) {
  const cur = S.fps;
  if (!oldFps) return { changed: [], added: [], removed: [], unknown: true, set: new Set() };
  const changed = [], added = [], removed = [];
  for (const p in cur) { if (!(p in oldFps)) added.push(p); else if (oldFps[p] !== cur[p] && !S.partial.has(p)) changed.push(p); }
  for (const p in oldFps) if (!(p in cur)) removed.push(p);
  if (!changed.length && !added.length && !removed.length) return null;
  return { changed, added, removed, unknown: false, set: new Set([...changed, ...added]) };
}
// every write goes through here: a full disk or quota is reported once instead of failing silently
let putWarned = false;
export function put(items) {
  return chrome.storage.local.set(items).catch(e => {
    if (putWarned) return; putWarned = true;
    toast('PR Atlas could not save to Chrome storage: ' + (e.message || e), 6000);
  });
}
export function saveCache() {
  if (S.pr) put({ [cacheKey()]: { ...S.cache, savedAt: Date.now() } });
}
// writes are batched so clicking through files never waits on storage; flushed when the panel closes
let reviewTimer = 0, selTimer = 0;
export function saveReviewed(now) {
  if (!S.pr || !S.model) return;
  clearTimeout(reviewTimer);
  const k = 'pa:visited:' + S.pr.key, val = { rv: Object.fromEntries([...S.reviewed].filter(p => S.fps[p]).map(p => [p, S.fps[p]])) };
  const write = () => { reviewTimer = 0; return put({ [k]: val }); };
  if (now) return write();
  reviewTimer = setTimeout(write, 300);
}
export function saveSel(now) {
  if (!S.pr || !S.view) return;
  const it = item(S.selected); if (!it) return;
  clearTimeout(selTimer);
  const k = 'pa:sel:' + S.pr.key, val = it.group ? it.id : it.path;
  S.savedSel = val;
  const write = () => { selTimer = 0; return put({ [k]: val }); };
  if (now) return write();
  selTimer = setTimeout(write, 300);
}
export const flushSaves = () => Promise.all([reviewTimer && saveReviewed(true), selTimer && saveSel(true)]);
export async function touchPR(key) {
  try {
    const now = Date.now();
    let index = (await chrome.storage.local.get(INDEX_KEY))[INDEX_KEY];
    if (!index) index = seedIndex(await chrome.storage.local.get(null), now);
    index[key] = now;
    const plan = gcPlan(index, now);
    await put({ [INDEX_KEY]: plan.index });
    if (plan.drop.length) await chrome.storage.local.remove(plan.drop);
  } catch {}
}
export const saveSettings = () => put({ 'pa:settings': S.settings });

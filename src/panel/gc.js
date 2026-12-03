// Old PRs are forgotten: an index of when each PR was last opened, trimmed to the MAX_PRS most recent
// opened within MAX_AGE. Each PR keeps four keys: guide, review ticks, position, GitHub's Viewed state.
// Pure functions (store.js does the reading and writing), so they can be tested in Node.
export const INDEX_KEY = 'pa:index', MAX_PRS = 300, MAX_AGE = 90 * 864e5;
const PR_KEY_RE = /^pa:(?:(?:visited|sel|ghv):)?(.+[#!]\d+)$/;
export const prKeys = key => ['pa:' + key, 'pa:visited:' + key, 'pa:sel:' + key, 'pa:ghv:' + key];

// which PRs to keep, and which storage keys to drop
export function gcPlan(index, now, maxPrs = MAX_PRS, maxAge = MAX_AGE) {
  const keep = Object.entries(index).filter(([, t]) => now - t < maxAge).sort((a, b) => b[1] - a[1]).slice(0, maxPrs);
  const kept = new Set(keep.map(([k]) => k));
  return { index: Object.fromEntries(keep), drop: Object.keys(index).filter(k => !kept.has(k)).flatMap(prKeys) };
}
// the first time: build the index from what is stored, dated by when each guide was saved
export function seedIndex(all, now) {
  const index = {};
  for (const [k, v] of Object.entries(all)) {
    const m = PR_KEY_RE.exec(k); if (!m) continue;
    if (k === 'pa:' + m[1] && v?.savedAt) index[m[1]] = v.savedAt;
    else if (!(m[1] in index)) index[m[1]] = now;
  }
  return index;
}

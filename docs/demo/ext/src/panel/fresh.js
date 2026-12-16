// New commits on a PR whose panel is already open. The page is asked for the PR's latest commit now and then
// (a few KB, with the user's own login), and only when it moved is the diff downloaded again. The guide stays on
// screen and the "New commits" bar offers to update it (store.js staleInfo, claude.js runUpdate).
import { S, atlasJob } from './state.js';
import { tabHead } from './tab.js';
import { refresh } from './main.js';

const EVERY = 60e3;            // while the panel is visible
const GAP = 15e3;              // between two looks
const PAGE_GAP = 5e3;          // after the tab reloads or its address changes (jumps change the #hash)
const BLIND_EVERY = 5 * 60e3;  // no commit id from the page: download the diff this often…
const BLIND_MAX = 3e6;         // …and only for diffs this small
const TRIES = 5;               // GitHub can take a while to produce the new diff after a push
let timer = 0, busy = false, lastAt = 0, tries = 0;

export function watchCommits() { clearInterval(timer); timer = setInterval(() => checkCommits('timer'), EVERY); }
export function setHead(h) { S.head = h && h.sha || null; tries = 0; }

export async function checkCommits(why = 'timer') {
  if (busy || !S.model || S.loading || document.visibilityState !== 'visible') return;
  if (Date.now() - lastAt < (why === 'page' ? PAGE_GAP : GAP)) return;
  if (atlasJob()) return; // never swap the diff under a running analysis; the next look catches up
  busy = true; lastAt = Date.now();
  const pr = S.pr, key = S.model.key;
  try {
    const h = await tabHead();
    if (S.pr !== pr || S.model?.key !== key) return;
    if (h && h.sha) {
      if (!S.head) { S.head = h.sha; return; }
      if (h.sha === S.head) return;
      const moved = await refresh();
      if (moved === null) return; // could not download or analyze: try again next time
      if (moved === false && ++tries < TRIES) return; // same diff as before: GitHub may still be making the new one
      S.head = h.sha; tries = 0;
      return;
    }
    // the page gave no commit id (signed out, or the site changed its data): fall back to the diff, small PRs only
    if (Date.now() - (S.diffAt || 0) < (why === 'page' ? 30e3 : BLIND_EVERY)) return;
    if ((S.diff?.length || 0) > BLIND_MAX || S.diffVia !== 'web') return;
    await refresh();
  } catch {} finally { busy = false; }
}

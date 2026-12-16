// The GitHub / GitLab tab this panel belongs to: its PR, its title, and jumps in its diff (through content.js).
import { TAB } from './state.js';

let tabUrl = '';
export const currentPR = () => tabUrl ? GitHub.currentPR(tabUrl) : null;
export function watchTab(cb) {
  const refresh = async () => { try { tabUrl = (await chrome.tabs.get(TAB)).url || ''; } catch { tabUrl = ''; } cb(); };
  if (!TAB) return cb();
  chrome.tabs.onUpdated.addListener((id, info) => { if (id === TAB && (info.url || info.status === 'complete')) refresh(); });
  refresh();
}
// the PR's latest commit, read by the page script ({ sha } or null)
export async function tabHead() {
  try { const r = await chrome.tabs.sendMessage(TAB, { type: 'head' }); if (r && !r.error) return r; } catch {}
  return null;
}
export async function tabMeta() {
  try { const m = await chrome.tabs.sendMessage(TAB, { type: 'meta' }); if (m && m.title) return m; } catch {}
  const t = await chrome.tabs.get(TAB).catch(() => null);
  return { title: (t?.title || '').replace(/\s+by\s+\S+\s+·\s+Pull Request.*$/, '').replace(/\s*·\s*Pull Request.*$/, '').replace(/\s*\(!\d+\)\s*·.*$/, ''), body: '' };
}
export async function tabJump(pr, path, line, end) {
  try { const r = await chrome.tabs.sendMessage(TAB, { type: 'jump', path, line, end }); if (r) return r; } catch {}
  // no page script yet (the tab was open before PR Atlas was installed): navigate there directly
  await chrome.tabs.update(TAB, { url: GitHub.filesUrl(pr) + '#' + await GitHub.fragment(path, pr) + (pr.kind === 'gitlab' ? '' : (line || '')) });
  return 'navigating';
}

// Moving through the guide: selection, steps and ideas, jumping GitHub's diff to files and lines,
// switching between the side panel and full screen, and following the file on screen in GitHub.
import { S, TAB, WIDE, isReviewed, item, ui, site } from './state.js';
import { CMD_KEY, toast } from './dom.js';
import { flushSaves, markHandoff, saveSel } from './store.js';
import { tabJump } from './tab.js';
import { setReviewed, warmNext } from './viewed.js';
import { paintProgress, renderFollow, renderPanel, renderPanelFoot } from './views.js';
import { renderStage } from './diagrams.js';
export const { sideOf, snapSpot, defaultSpot } = Guide;
export const spotLabel = sp => 'L' + sp.line + (sp.end && sp.end !== sp.line ? '–' + sp.end : '');
export function jumpLines(n, a, b) { const sp = snapSpot(n, a, b); setCurrent(n.id); openInDiff(n.id, sideOf(n) + sp.line, sp.end); }
// where to pick up: the current step if still open, else the next open one after it, else the first open one
export function resumeTarget() {
  const v = S.view, open = id => !isReviewed(item(id));
  const i = v.stepOf.has(S.selected) ? v.stepOf.get(S.selected) : 0;
  return v.order.slice(i).find(open) || v.order.find(open) || null;
}
export function continueReview() {
  const id = resumeTarget();
  if (!id) return toast('Everything is reviewed');
  S.overview = false; setCurrent(id); if (!WIDE) openInDiff(id);
}
// selection without re-rendering: just move the highlight
export function setCurrent(id, scroll) {
  const v = S.view; if (!v || !item(id)) return;
  if (item(id).groupId) id = item(id).groupId; // a file inside a skim group selects the group
  S.selected = id;
  saveSel();
  warmNext(id);
  const it = item(id), want = it.group ? it.id : (it.groupId || v.chapterOf.get(id)?.id);
  if (S.overview || ui.shown !== want) { S.overview = false; renderPanel(); scrollToCurrent(true); return; }
  if (WIDE && S.mode === 'map') ui.graph.select(id, true);
  for (const el of ui.route.querySelectorAll('[data-id]')) el.classList.toggle('on', el.dataset.id === id);
  renderPanelFoot();
  if (scroll) scrollToCurrent();
}
function scrollToCurrent(top) {
  const sc = [...ui.route.querySelectorAll('.pa-scroll')].pop(); if (!sc) return;
  if (top) sc.scrollTop = 0;
  const el = sc.querySelector('[data-id].on'); if (!el) return;
  const r = el.getBoundingClientRect(), b = sc.getBoundingClientRect();
  if (r.top < b.top + 8 || r.bottom > b.bottom - 8) sc.scrollTo({ top: sc.scrollTop + r.top - b.top - (top ? 0 : 60), behavior: top ? 'auto' : 'smooth' });
}
export function toggleReviewed(id) {
  const n = item(id); if (!n) return;
  setReviewed(n, !isReviewed(n));
  paintReviewed(id);
}
// update the ticks in place: the list never re-renders under the cursor
function paintReviewed(id) {
  const rv = isReviewed(item(id));
  for (const el of ui.route.querySelectorAll('[data-id="' + id + '"]')) {
    el.classList.toggle('done', rv);
    const dot = el.querySelector('.pa-st-dot'); if (dot) dot.textContent = rv ? '✓' : String([...el.parentNode.querySelectorAll('.pa-st')].indexOf(el) + 1);
    const box = el.querySelector('.pa-box'); if (box) { box.textContent = rv ? '✓' : ''; box.classList.toggle('on', rv); }
  }
  paintProgress();
}
export function showOverview() { if (WIDE) return; S.overview = true; if (S.mode !== 'guide') setMode('guide'); else renderPanel(); }
export function openIdea(ch) { const id = ch.members.find(x => !isReviewed(item(x))) || ch.members[0]; S.overview = false; setCurrent(id); if (!WIDE) openInDiff(id); }
export function openItem(id) { S.overview = false; setCurrent(id); }
export function reviewAndNext() {
  const v = S.view, it = item(S.selected); if (!it) return;
  setReviewed(it, true);
  const i = v.stepOf.get(it.id);
  paintReviewed(it.id);
  // marking viewed also ticks GitHub's checkbox: make it one keypress to take back
  const undo = { label: 'Undo', fn: () => { setReviewed(it, false); paintReviewed(it.id); goTo(it.id); } };
  if (i < v.order.length - 1) { toast('Marked ' + (it.name || it.title) + ' viewed', 4000, undo); return step(1); }

  const left = v.order.filter(id => !isReviewed(item(id)));
  if (!left.length) { toast('Everything reviewed 🎉'); showOverview(); }
  else { toast(left.length + ' step' + (left.length === 1 ? '' : 's') + ' still open. Jumping to the first.'); goTo(left[0]); }
}
// select, and scroll the PR to the file (full screen only selects: jumping hands back to the side panel)
function goTo(id) { select(id, { reveal: true }); if (!WIDE) openInDiff(id); }
export function step(d) { const id = stepBy(d); if (id && !WIDE) openInDiff(id); }
export function select(id, { reveal = true } = {}) {
  if (!S.view || !item(id)) return;
  const prevCh = S.view.chapterOf.get(S.selected);
  S.selected = id;
  if (S.mode === 'map' && !item(id).group) { if (prevCh !== S.view.chapterOf.get(id)) renderStage(true); else ui.graph.select(id, reveal); }
  setCurrent(id, true);
}
// a click in a diagram: remember the file without leaving the diagram
export function selectQuiet(id) { S.selected = id; renderPanelFoot(); }
export function nextIdea(d) {
  const v = S.view; if (!v) return;
  const cur = v.chapterOf.get(S.selected), i = v.chapters.indexOf(cur), ch = v.chapters[Math.min(v.chapters.length - 1, Math.max(0, i + d))];
  if (ch && ch !== cur) goTo(ch.members.find(id => !isReviewed(item(id))) || ch.members[0]);
}
export function stepBy(d) {
  const v = S.view; if (!v || !v.order.length) return;
  const i = v.stepOf.has(S.selected) ? v.stepOf.get(S.selected) : -1;
  const j = Math.min(v.order.length - 1, Math.max(0, i + d));
  select(v.order[j]);
  return v.order[j];
}
export async function openInDiff(id, line, end) {
  const v = S.view; let n = item(id); if (!n) return;
  if (n.group) { // a skim group opens at its first unreviewed file
    const fid = n.members.find(x => !isReviewed(v.nodes.get(x))) || n.members[0];
    n = v.nodes.get(fid); if (!n) return;
    return jumpTo(n, null, null);
  }
  if (!n.groupId) S.selected = id;
  if (!line) { const sp = defaultSpot(n); if (sp) { line = sideOf(n) + sp.line; end = sp.end; } }
  return jumpTo(n, line, end);
}
async function jumpTo(n, line, end) {
  ui.jumpedAt = Date.now(); ui.jumpTarget = n.id;
  if (WIDE) { tabJump(S.pr, n.path, line || null, end || null); collapse(); return; } // jump first, then hand back to the side panel
  const res = await tabJump(S.pr, n.path, line || null, end || null);
  if (res === 'missing') toast('Could not find ' + n.name + ' in the diff. It may be collapsed or too large to load.');
}
export function setMode(mode) {
  S.mode = mode;
  renderStage(mode === 'map');
  if (WIDE) return;
  if (mode === 'guide') renderPanel(); else renderPanelFoot();
}
// Side panel -> full screen: the same panel page, drawn wide in an iframe over the PR (content.js). The side panel
// closes only once the big view reports that it is on screen; otherwise it stays and says what to do.
let expanding = false;
export async function expandFull() {
  if (!S.pr) return toast('Open a pull request first');
  if (WIDE) return collapse();
  if (expanding) return;
  expanding = true; ui.expandBtn.classList.add('busy');
  await Promise.all([flushSaves(), markHandoff()]); // the big view opens on the same diff, idea and file
  let r = null;
  try { r = await chrome.runtime.sendMessage({ type: 'expand', tabId: TAB }); } catch {}
  expanding = false; ui.expandBtn.classList.remove('busy');
  if (r && r.ok) { window.close(); return; }
  const why = r && r.error;
  const host = S.pr?.host;
  toast(why === 'reload' ? 'Reload the ' + site() + ' tab once (' + CMD_KEY + 'R), then try full screen again.'
    : why === 'not-pr' ? 'Full screen works on a pull request page.'
    : host && host !== 'github.com' && host !== 'gitlab.com' ? 'Full screen works on github.com and gitlab.com. On ' + host + ', use the side panel.'
    : 'Full screen could not open on this page. Reload the ' + site() + ' tab and try again.', 7000);
}
// full screen -> back to the side panel. sidePanel.open() must run inside the click itself.
export function collapse() {
  if (!TAB) return;
  let opening;
  try {
    markHandoff();
    chrome.sidePanel.setOptions({ tabId: TAB, path: 'src/panel.html?tab=' + TAB, enabled: true });
    opening = chrome.sidePanel.open({ tabId: TAB });
  } catch (e) { opening = Promise.reject(e); }
  flushSaves();
  Promise.resolve(opening).then(() => true, () => false)
    .then(ok => chrome.tabs.sendMessage(TAB, { type: 'command', name: 'collapse', hint: !ok }).catch(() => {}));
}
// The page script reports the file filling GitHub's diff as you scroll; the panel moves its
// highlight there, so the panel and the page never disagree.
export function followPage(msg) {
  const v = S.view; if (!v || v.source !== 'claude') return;
  const id = msg.path ? v.byPath.get(msg.path)?.id : v.byFrag?.get(msg.frag);
  if (!id) { if (msg.frag && !v.byFrag) ui.pendingFollow = msg; return; } // file names by hash are still being indexed
  ui.pendingFollow = null;
  // our own jump is still scrolling: look again once it has settled (the page only reports changes, so this may be the last word)
  clearTimeout(ui.followTimer);
  const wait = (ui.jumpedAt || 0) + 1500 - Date.now();
  if (wait > 0 && id !== ui.jumpTarget) { ui.followTimer = setTimeout(() => followPage(msg), wait); return; }
  const it = item(id), target = it.groupId || id;
  ui.viewing = id; ui.viewingUser = msg.user !== false; // false: just the top of GitHub's page, nobody went there
  for (const el of ui.route.querySelectorAll('[data-id]')) el.classList.toggle('viewing', el.dataset.id === id);
  const want = it.groupId || v.chapterOf.get(id)?.id;
  if (!S.overview && S.mode === 'guide' && ui.shown === want && S.selected !== target) setCurrent(target, true);
  renderFollow();
}
// ask the page which file is on screen now: the page only reports changes, and the panel may have just opened or got its guide
export function askViewing() {
  if (WIDE || !TAB || S.view?.source !== 'claude') return;
  chrome.tabs.sendMessage(TAB, { type: 'viewing-get' }).then(m => { if (m) followPage(m); }, () => {});
}

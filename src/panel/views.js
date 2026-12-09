// The guide: overview (summary, ideas, skim groups), one idea as a flow of files with their code spots
// (stepEl, snippet in full screen), skim groups, the footer button, and the "now on screen in GitHub" chip.
// Clicking never re-renders a list (nav.js moves the highlight), so the panel never jumps under the cursor.
import { S, WIDE, aiFull, aiName, atlasJob, isGitHub, isReviewed, item, pinned, site, ui, wrapCode } from './state.js';
import { OS, ago, copyText, fmtDur, fmtElapsed, fmtUsd, h, kbd, logo, svgIcon, toast } from './dom.js';
import { saveSettings } from './store.js';
import { rich } from './richtext.js';
import { setReviewed } from './viewed.js';
import { cancelJob, checkClaude, estimate, maybeAutoRun, openShare, renderJobs, runAtlas, runUpdate, useSharedOld } from './claude.js';
import { continueReview, jumpLines, nextIdea, openIdea, openInDiff, openItem, resumeTarget, reviewAndNext, setCurrent, setMode, showOverview, sideOf, spotLabel, step, toggleReviewed } from './nav.js';
import { renderStage } from './diagrams.js';
import { claudeStep, friendlyError, installCmd, installWhere, openAsk } from './modals.js';
import { load } from './main.js';
export function renderAll(fitMap) {
  if (!ui.overlay) return;
  renderTitle();
  renderPanel();
  renderStage(fitMap);
  renderPanelFoot();
  renderJobs();
}
function renderTitle() {
  const m = S.model, v = S.view;
  // the side panel says how many ideas the guide found; full screen keeps the +/- line counts
  const ideas = !WIDE && v?.source === 'claude' && v.ideas.length ? v.ideas.length + (v.ideas.length === 1 ? ' idea' : ' ideas') : null;
  ui.title.replaceChildren(
    h('div', { class: 'pa-title-main', title: S.meta?.title || '' }, S.meta?.title || (S.pr ? S.pr.repo + ' ' + prNo() : '')),
    m ? h('div', { class: 'pa-title-sub', title: S.pr.owner + '/' + S.pr.repo + ' ' + prNo() + ' · +' + m.stats.add + ' −' + m.stats.del }, prNo() + ' · ' + m.stats.files + ' files · ',
      ideas || [h('span', { class: 'add' }, '+' + m.stats.add), ' ', h('span', { class: 'del' }, '−' + m.stats.del)]) : '');
}
function fileProgress() {
  const v = S.view; let done = 0;
  for (const n of v.byPath.values()) if (S.reviewed.has(n.path)) done++;
  // the three tiers the plan line promises: files to read, files to glance at, skim groups
  const tier = ids => ({ done: ids.filter(id => isReviewed(item(id))).length, total: ids.length });
  const read = tier(v.ideas.flatMap(c => c.members.slice(0, c.main))), glance = tier(v.ideas.flatMap(c => c.members.slice(c.main))), skim = tier([...v.groups.keys()]);
  const units = read.total + glance.total + skim.total, unitsDone = read.done + glance.done + skim.done;
  // the progress bar counts a skim group as one step, but the label counts files, like the plan line above it
  const skimFiles = tier([...v.groups.values()].flatMap(g => g.members));
  return { done, total: v.files, read, glance, skim: skimFiles, frac: units ? unitsDone / units : 0 };
}
function tierLine(pr) {
  const bits = [['Read', pr.read], ['Glance', pr.glance], ['Skim', pr.skim]].filter(([, t]) => t.total)
    .map(([k, t]) => h('span', { class: 'pa-tier' + (t.done === t.total ? ' full' : '') }, k + ' ', h('b', {}, t.done + '/' + t.total)));
  return h('span', { class: 'pa-tiers', title: pr.done + ' of ' + pr.total + ' files marked viewed' }, ...bits.flatMap((b, i) => i ? [' · ', b] : [b]));
}
const ideaDone = ch => ch.members.filter(id => isReviewed(item(id))).length;
function sourceLine() {
  const m = S.atlas?._meta || {}, job = atlasJob();
  if (job) return h('div', { class: 'pa-src busy' }, h('span', { class: 'pa-spin' }), h('span', { class: 'pa-cs-prog' }, 'Re-analyzing: ' + (job.progress || 'starting…')), h('button', { class: 'pa-link-btn', onclick: () => cancelJob(job) }, 'Stop'));
  const where = m.repo === false ? 'only the diff (the repo could not be cloned)' : 'a full checkout' + (m.head ? ' at ' + String(m.head).slice(0, 7) : '');
  const u = m.usage || {}, old = !(m.prompt >= 2);
  const bits = [m.generatedAt ? ago(m.generatedAt * 1000) : '', m.seconds ? fmtDur(m.seconds) : '', typeof u.usd === 'number' ? fmtUsd(u.usd) : ''].filter(Boolean);
  const tip = [typeof u.usd === 'number' ? 'Cost at API prices, as reported by Claude Code. On a Claude subscription it counts toward your usage limits instead.' : '',
    u.premium != null ? u.premium + ' Copilot premium request' + (u.premium === 1 ? '' : 's') : '',
    u.turns ? u.turns + ' steps · ' + Math.round((u.in || 0) / 1000) + 'k tokens read · ' + Math.round((u.out || 0) / 1000) + 'k written' : '', u.model ? 'Model: ' + u.model : '',
    u.tightened ? u.tightened + ' long notes shortened by a quick second pass' : ''].filter(Boolean).join('\n');
  const sh = S.cache.shared;
  const lead = sh ? (sh.ci ? 'Team guide · made in CI with ' + sh.ci : 'Shared by ' + (sh.by ? '@' + sh.by : 'a teammate') + (sh.byAuthor ? ' (the PR’s author)' : '')) + (sh.at ? ' · ' + ago(Date.parse(sh.at)) : '') : aiName(u.agent || 'claude') + ' read ' + where + (bits.length ? ' · ' + bits.join(' · ') : '');
  return h('div', { class: 'pa-src-wrap' },
    h('div', { class: 'pa-src' + (old ? ' warn' : ''), title: sh && sh.ci ? TEAMS + ': this repository’s CI made this guide with its own AI key and posted it on the PR. Nothing ran on your computer.' : tip }, svgIcon('spark'),
      h('span', { class: 'pa-grow' }, lead, sh && sh.url ? [' · ', h('a', { href: sh.url, target: '_blank', rel: 'noopener', class: 'pa-ref' }, 'comment')] : '', old && !sh ? '. Made with an older prompt: re-run for shorter, sharper notes.' : ''),
      sh && sh.ci && S.claude.status !== 'ok' ? '' : h('button', { class: 'pa-link-btn', title: 'Analyze the PR again from scratch (C)', onclick: () => runAtlas({ fresh: true }) }, 'Re-run')),
    S.stale || sh || !isGitHub() ? '' : h('div', { class: 'pa-share-row' },
      S.cache.sharedUrl ? h('a', { class: 'pa-ref', href: S.cache.sharedUrl, target: '_blank', rel: 'noopener' }, '✓ Shared on the PR') : '',
      h('button', { class: 'pa-link-btn', title: 'Post this guide as a comment so teammates can use it without running their AI', onclick: () => openShare() }, S.cache.sharedUrl ? 'Update shared comment' : 'Share with team')));
}
// ================= side panel =================
// Overview (summary, ideas, skim) -> one idea as a flow of files with exact code spots.
// Clicking never re-renders the list, so the panel never jumps under the cursor.
export function renderPanel() {
  const v = S.view;
  ui.shown = null;
  if (!S.pr) return paint(h('div', { class: 'pa-hint' }, logo(40), h('h3', {}, 'Open a pull request'), h('p', {}, 'Go to a pull request on github.com or a merge request on GitLab. PR Atlas finds its main ideas and walks you through the code behind each one.'), h('p', { class: 'pa-sub' }, 'Self-hosted GitLab? Add your server in Settings (the gear above).')));
  if (S.error) return paint(errorBox('Could not load this PR', S.error, 'Try again now', () => load(true), S.errorRetry));
  if (!v) return paint(waitBox(S.loadNote || 'Loading the pull request…'));
  if (v.source !== 'claude') return paint(preAnalysis());
  const it = item(S.selected);
  if (WIDE) return paintWide(it);
  if (S.overview || !it) return paint(overview());
  ui.shown = it.group ? it.id : v.chapterOf.get(it.id)?.id;
  return paint(it.group ? groupView(it) : ideaView(v.chapterOf.get(it.id)));
}
function paintWide(it) {
  const v = S.view;
  S.overview = false;
  ui.shown = it ? (it.group ? it.id : v.chapterOf.get(it.id)?.id) : null;
  const old = [...ui.route.querySelectorAll('.pa-scroll')].map(x => [x.dataset.key, x.scrollTop]);
  const left = h('div', { class: 'pa-scroll', 'data-key': 'ov' }, overview());
  const center = h('div', { class: 'pa-scroll', 'data-key': ui.shown || '-' }, it ? (it.group ? groupView(it) : ideaView(v.chapterOf.get(it.id))) : h('div', { class: 'pa-hint' }, h('p', {}, 'Pick an idea on the left.')));
  ui.route.replaceChildren(h('div', { class: 'pa-wgrid' }, h('div', { class: 'pa-wcol' }, left), h('div', { class: 'pa-wcol center' }, center, ui.foot)));
  for (const [k, t] of old) for (const el of ui.route.querySelectorAll('.pa-scroll')) if (el.dataset.key === k) el.scrollTop = t;
  renderPanelFoot();
  watchSticky();
  if (ui.stageFor !== ui.shown && S.mode === 'map') { ui.stageFor = ui.shown; renderStage(true); }
}
function paint(node) {
  const sc = ui.route.querySelector('.pa-scroll');
  const keep = sc && sc.dataset.key === (ui.shown || 'ov') ? sc.scrollTop : 0;
  const wrap = h('div', { class: 'pa-scroll', 'data-key': ui.shown || 'ov' }, node);
  ui.route.replaceChildren(wrap);
  wrap.scrollTop = keep;
  renderPanelFoot();
  watchSticky();
  if (ui.viewing) renderFollow();
}
const waitBox = text => h('div', { class: 'pa-hint' }, h('div', { class: 'pa-spinner' }), h('p', {}, text));
// errors read as: what happened (one line), what PR Atlas is doing about it, what you can do; the raw message under Details
function errorBox(title, msg, btn, fn, retrying = false) {
  msg = String(msg || '');
  const first = (msg.match(/^.*?[.!?](\s|$)/) || [msg])[0].trim();
  const cmd = /gh auth login|not logged in/i.test(msg) ? 'gh auth login' : /brew install gh|install `?gh`?/i.test(msg) ? (OS === 'windows' ? 'winget install GitHub.cli' : OS === 'mac' ? 'brew install gh' : '') : '';
  const copy = cmd ? h('button', { class: 'pa-cmd', title: 'Copy', onclick: e => { navigator.clipboard?.writeText(cmd); e.currentTarget.classList.add('ok'); } }, h('code', {}, cmd), h('span', {}, 'Copy')) : '';
  return h('div', { class: 'pa-card err', role: 'alert' }, h('h3', {}, title),
    h('p', {}, ...rich(first, false)),
    retrying ? h('p', { class: 'pa-retry' }, h('span', { class: 'pa-spin' }), 'Trying again automatically in 20 seconds.') : '',
    cmd ? h('div', { class: 'pa-err-fix' }, h('span', { class: 'pa-sub' }, 'To fix it for good, run this in a terminal:'), copy) : '',
    h('div', { class: 'pa-row-btns' }, h('button', { class: 'pa-btn', onclick: fn }, btn)),
    first !== msg ? h('details', { class: 'pa-err-more' }, h('summary', {}, 'Details'), h('p', {}, msg)) : '');
}
function preAnalysis() {
  const job = atlasJob(), box = h('div', { class: 'pa-pre' });
  if (job) {
    box.append(h('div', { class: 'pa-card busy' },
      h('div', { class: 'pa-pre-head' }, h('span', { class: 'pa-spin lg' }),
        h('div', {}, h('h3', {}, aiName() + ' is reading this PR'),
          h('p', { class: 'pa-sub' }, S.model.stats.files + ' files · ', h('span', { class: 'pa-job-time', 'data-start': job.started }, fmtElapsed(job.started))))),
      h('ul', { class: 'pa-log', 'aria-live': 'polite' }, ...logItems(job)),
      h('p', { class: 'pa-sub' }, expectLine() + ' It keeps going if you close the panel, and the result is saved.'),
      h('button', { class: 'pa-btn sm', onclick: () => cancelJob(job) }, 'Stop')));
  }
  else if (S.sharedOld) { const o = S.sharedOld, who = o.shared.by ? '@' + o.shared.by : 'A teammate', ai = S.claude.status === 'ok';
    box.append(h('div', { class: 'pa-card' }, h('h3', {}, o.shared.ci ? 'Your team’s CI made a guide' : o.shared.byAuthor ? who + ', who opened this PR, shared a guide' : who + ' shared a guide'),
      h('p', {}, o.shared.ci
        ? 'It is for an earlier version of this PR; CI updates it after new commits. Open it now (files changed since are marked), or wait for the update.'
        : o.shared.byAuthor
        ? 'Their own PR Atlas made it. Use it, or have your own AI read the PR, so the person who wrote the code is not the one telling you what to skip.' + (o.match ? '' : ' It is also for an earlier version of this PR.')
        : 'It was made for an earlier version of this PR. Open it and update it for the new commits, or analyze this version from scratch.'),
      h('div', { class: 'pa-row-btns' }, h('button', { class: 'pa-btn primary', onclick: () => useSharedOld() }, o.shared.byAuthor ? 'Use their guide' : 'Open the guide'),
        ai ? h('button', { class: 'pa-btn', onclick: () => { S.sharedOld = null; runAtlas(); } }, svgIcon('spark'), o.shared.byAuthor ? 'Analyze it myself' : 'Analyze from scratch') : '')));
    if (!ai && S.claude.status !== 'checking' && S.claude.status !== 'unknown') box.append(h('p', { class: 'pa-pre-note' }, 'No AI connected on this computer. Guides your team posts on PRs open here anyway.')); }
  else if (S.claude.status === 'checking' || S.claude.status === 'unknown') box.append(waitBox('Connecting to the PR Atlas helper…'));
  else if (S.claude.status !== 'ok') box.append(setupCard());
  else if (S.atlasError) box.append(errorBox(aiName() + ' could not finish', S.atlasError, 'Try again', () => runAtlas({ fresh: true })));
  else box.append(h('div', { class: 'pa-card' }, h('h3', {}, 'Find the main ideas'),
    h('p', {}, aiName() + ' reads a full checkout of the repository and splits this PR into the few ideas that matter, with the exact lines to look at for each.'),
    h('p', { class: 'pa-sub' }, expectLine(true)),
    h('button', { class: 'pa-btn primary', onclick: () => runAtlas() }, svgIcon('spark'), 'Analyze this PR', kbd('C'))));
  const groups = S.model.groups || [], mech = groups.reduce((a, g) => a + g.paths.length, 0);
  if (mech && (job || S.claude.status === 'ok') && !S.atlasError) box.append(h('p', { class: 'pa-pre-note' }, mech + ' of ' + S.model.stats.files + ' files look mechanical (' + groupKinds(groups) + '). They will go to Skim.'));
  // no AI answer yet and none coming: show the quick outline (no AI) the docs promise, so the PR is never a blank page
  if (!job && !S.sharedOld && S.claude.status !== 'checking' && S.claude.status !== 'unknown' && (S.claude.status !== 'ok' || S.atlasError)) box.append(quickOutline());
  return box;
}
// "same edit in 4 files; same edit in 4 files" reads like a bug: count repeats instead
function groupKinds(groups) {
  const seen = new Map();
  for (const g of groups) { const k = g.title.replace(/ \(\d+ files\)$/, '').toLowerCase(); seen.set(k, (seen.get(k) || 0) + 1); }
  return [...seen].map(([k, n]) => n > 1 ? k + ' (×' + n + ')' : k).join('; ');
}
// The static analysis (imports, calls, repeated edits) as a reading order: works without the helper or an AI.
const OUTLINE_FILES = 6;
function quickOutline() {
  const v = S.view, flows = v.ideas, skim = [...v.groups.values()];
  const fileBtn = id => { const n = v.nodes.get(id); return h('li', {}, h('button', { class: 'pa-ol-file', title: n.path + ' · show it in ' + site(), onclick: () => openInDiff(id) },
    h('span', { class: 'pa-ol-name' }, n.label || n.name), h('span', { class: 'pa-ol-n' }, h('span', { class: 'add' }, '+' + n.add), ' ', h('span', { class: 'del' }, '−' + n.del)))); };
  const flow = (ch, i) => {
    const more = ch.members.length - OUTLINE_FILES, list = h('ol', { class: 'pa-ol-files' }, ...ch.members.slice(0, OUTLINE_FILES).map(fileBtn));
    const moreBtn = more > 0 ? h('button', { class: 'pa-link-btn pa-ol-more', onclick: e => { list.append(...ch.members.slice(OUTLINE_FILES).map(fileBtn)); e.currentTarget.remove(); } }, more + ' more') : '';
    return h('div', { class: 'pa-ol-flow' }, h('div', { class: 'pa-ol-title' }, h('span', { class: 'pa-inum sm' }, String(i + 1)), h('span', {}, ch.title.replace(/^Flow: /, ''))), list, moreBtn);
  };
  const skimFiles = skim.reduce((a, g) => a + g.members.length, 0);
  return h('div', { class: 'pa-card pa-outline' },
    h('h3', {}, 'Quick outline'),
    h('p', { class: 'pa-sub' }, 'Made in your browser from imports and calls, no AI. Files are in the order the code runs; click one to open it in ' + site() + '. ' + aiName() + ' turns this into main ideas with notes and code spots.'),
    ...flows.map(flow),
    skimFiles ? h('p', { class: 'pa-ol-skim' }, h('span', { class: 'pa-inum sm skim' }, 'S'), 'Skim last: ' + skimFiles + ' file' + (skimFiles === 1 ? '' : 's') + ' (' + groupKinds(skim) + ')') : '');
}
function expectLine(withCost) {
  const e = estimate();
  if (!e) return 'Usually 2 to 5 minutes.';
  return 'Likely about ' + fmtDur(e.seconds) + (withCost && e.usd != null ? ' and ' + fmtUsd(e.usd) + ' at API prices' : '') + ', based on ' + (e.similar ? 'your last runs on PRs this size.' : 'your last runs.');
}
export function logItems(job) { const l = job.log.slice(-5); return l.map((t, i) => h('li', { class: i === l.length - 1 ? 'now' : '' }, t)); }
function setupCard() {
  return h('div', { class: 'pa-card' }, h('h3', {}, 'Connect an AI'), h('p', { class: 'pa-sub' }, friendlyError(S.claude.error)),
    h('ol', { class: 'pa-steps-ol' },
      claudeStep(),
      h('li', {}, installWhere, installCmd())),
    h('div', { class: 'pa-setup-row' }, h('button', { class: 'pa-btn primary', onclick: async () => { await checkClaude(true); renderPanel(); maybeAutoRun(); } }, 'Check again'),
      h('span', { class: 'pa-sub' }, 'or just wait: PR Atlas notices the helper on its own.')),
    h('p', { class: 'pa-sub pa-teams-note' }, 'No AI of your own? With ', h('a', { href: TEAMS_URL, target: '_blank', rel: 'noopener', class: 'pa-ref' }, TEAMS),
      ' your repository’s CI makes the guide for every PR, and it opens here with no setup.'));
}
const TEAMS = 'PR Atlas for Teams', TEAMS_URL = 'https://icevita.github.io/pr-atlas/#teams';
function stepName(id) {
  const v = S.view, it = item(id), ch = v.chapterOf.get(id);
  if (it.group) return 'Skim · ' + it.title;
  if (it.groupId) return 'Skim · ' + v.groups.get(it.groupId).title + ' · ' + (it.label || it.name);
  return 'Idea ' + (v.ideas.indexOf(ch) + 1) + ' · ' + (it.label || it.name);
}
// every idea keeps one number and one color everywhere: cards, idea header, In GitHub bar, map
const ideaIndex = ch => S.view.ideas.indexOf(ch);
// a calm palette (--i1..--i8 in panel.css, light and dark) so ideas can be told apart while scrolling; the number stays too
const IDEA_HUES = 8;
export const ideaColor = ch => { const i = ch ? ideaIndex(ch) : -1; return i < 0 ? 'var(--idea)' : 'var(--i' + (i % IDEA_HUES + 1) + ')'; };
const ideaChip = (ch, cls = '') => h('span', { class: 'pa-inum' + (cls ? ' ' + cls : ''), style: '--ic:' + ideaColor(ch) }, String(ideaIndex(ch) + 1));
const skimChip = (cls = '') => h('span', { class: 'pa-inum skim' + (cls ? ' ' + cls : ''), title: 'Skim' }, 'S');
// where a file sits in the guide: "(3) Cancel subscriptions before…" or "(S) Skim · Makefile targets"
function stepTag(id) {
  const v = S.view, it = item(id); if (!it) return '';
  if (it.group || it.groupId) { const g = it.group ? it : v.groups.get(it.groupId); return h('span', { class: 'pa-tag' }, skimChip('sm'), h('span', { class: 'pa-tag-t' }, 'Skim · ' + g.title)); }
  const ch = v.chapterOf.get(id); if (!ch) return '';
  return h('span', { class: 'pa-tag' }, ideaChip(ch, 'sm'), h('span', { class: 'pa-tag-t' }, ch.title));
}
const pinBtn = () => h('button', { class: 'pa-icon pa-pin' + (pinned() ? ' on' : ''), title: pinned() ? 'Pinned: the idea stays on top while you scroll. Click to unpin.' : 'Pin the idea on top while you scroll',
  onclick: () => { S.settings.pinHead = !pinned(); saveSettings(); renderPanel(); toast(pinned() ? 'The idea stays on top while you scroll' : 'Unpinned. The idea scrolls away with the page.'); } }, svgIcon('pin'));
// the idea's number, title and summary, kept on top while its steps scroll (unless unpinned)
function ivHead(bar, title, what, color) {
  const head = h('div', { class: 'pa-iv-head' + (pinned() ? ' pinned' : ''), style: color ? '--ic:' + color : null }, bar, h('h2', { class: 'pa-iv-title' }, ...title),
    what ? h('p', { class: 'pa-iv-what', onclick: () => { if (head.classList.contains('stuck')) head.classList.toggle('open'); } }, ...rich(what)) : '');
  return [h('div', { class: 'pa-iv-sent' }), head];
}
function watchSticky() {
  (ui.stickyIO || []).forEach(o => o.disconnect()); ui.stickyIO = [];
  for (const sc of ui.route.querySelectorAll('.pa-scroll')) {
    const head = sc.querySelector('.pa-iv-head.pinned'), sent = sc.querySelector('.pa-iv-sent');
    if (!head || !sent || typeof IntersectionObserver === 'undefined') continue;
    const io = new IntersectionObserver(([e]) => { const stuck = !e.isIntersecting && e.boundingClientRect.top < (e.rootBounds ? e.rootBounds.top : 0) + 2; head.classList.toggle('stuck', stuck); if (!stuck) head.classList.remove('open'); }, { root: sc, threshold: 0 });
    io.observe(sent); ui.stickyIO.push(io);
  }
}
// GitHub numbers PRs #7, GitLab numbers merge requests !7
const prNo = () => (S.pr?.kind === 'gitlab' ? '!' : '#') + S.pr.number;
const eyeTag = () => h('span', { class: 'pa-eye', title: 'This file is on screen in the ' + site() + ' tab' }, svgIcon('eye'), 'in ' + site());
const riskCount = ch => ch.members.reduce((a, id) => a + (S.view.nodes.get(id)?.risks.length || 0), 0);
// a file whose diff changed since the guide was made, or since you ticked it
const isNewer = n => !!n && ((S.stale && S.stale.set.has(n.path)) || (S.reviewedBefore && S.reviewedBefore.has(n.path) && !S.reviewed.has(n.path)));
const newerMark = n => isNewer(n) ? h('span', { class: 'pa-newer', title: S.stale && S.stale.set.has(n.path) ? 'Changed by commits after this guide was made' : 'Changed since you marked it reviewed' }, 'changed') : '';
function staleBar(compact) {
  const st = S.stale; if (!st) return '';
  const job = atlasJob();
  if (job) return h('div', { class: 'pa-stale busy' }, h('span', { class: 'pa-spin' }), h('span', { class: 'pa-grow pa-cs-prog' }, job.kind === 'update' ? 'Updating the guide: ' + (job.progress || 'starting…') : job.progress || aiName() + ' is working…'),
    h('button', { class: 'pa-link-btn', onclick: () => cancelJob(job) }, 'Stop'));
  const n = st.changed.length + st.added.length;
  const what = st.unknown ? 'This PR changed since the guide was made' : n + ' file' + (n === 1 ? '' : 's') + ' changed since the guide was made' + (st.removed.length ? ', ' + st.removed.length + ' removed' : '');
  const est = estimate();
  return h('div', { class: 'pa-stale' + (compact ? ' compact' : '') }, h('span', { class: 'pa-stale-dot' }),
    h('span', { class: 'pa-grow' }, h('b', {}, 'New commits. '), what + '.' + (compact ? '' : ' Changed files are marked and unticked.')),
    h('button', { class: 'pa-btn primary sm', title: aiName() + ' updates the guide from the new changes only' + (est && est.usd != null ? ' (usually less than a full run, ' + fmtUsd(est.usd) + ')' : ''), onclick: () => runUpdate() }, 'Update'));
}
function ctaWhere(id) {
  const it = item(id), ch = S.view.chapterOf.get(id);
  if (it.group || it.groupId || !ch) return [stepName(id)];
  return [ideaChip(ch, 'xs'), ' ', (it.label || it.name)];
}
function overview() {
  const v = S.view, box = h('div', { class: 'pa-ov' });
  if (S.stale) box.append(staleBar());
  if (v.summary) {
    // about three lines in the side panel; "Read more" shows the rest
    const cut = !WIDE && !ui.ovMore, p = h('p', { class: 'pa-ov-sum' + (cut ? ' clamp' : '') }, ...rich(v.summary));
    box.append(p);
    if (cut) {
      const more = h('button', { class: 'pa-ov-more', hidden: true, onclick: () => { ui.ovMore = true; p.classList.remove('clamp'); more.remove(); } }, 'Read more');
      box.append(more);
      requestAnimationFrame(() => { if (p.scrollHeight > p.clientHeight + 2) more.hidden = false; else { p.classList.remove('clamp'); more.remove(); } });
    }
  }
  // the plan, in one line: what needs real attention and what can be skimmed
  const close = v.ideas.reduce((a, c) => a + c.main, 0), quick = v.ideas.reduce((a, c) => a + c.members.length - c.main, 0);
  const skim = [...v.groups.values()].reduce((a, g) => a + g.members.length, 0);
  const bits = [h('b', {}, v.ideas.length + (v.ideas.length === 1 ? ' idea' : ' ideas')), close + ' file' + (close === 1 ? '' : 's') + ' to read closely'];
  if (quick) bits.push(quick + ' to glance at'); if (skim) bits.push(skim + ' to skim');
  box.append(h('p', { class: 'pa-plan' }, ...bits.flatMap((b, i) => i ? [' · ', b] : [b])));
  if (S.atlas?._meta?.repo === false && !S.cache.shared) box.append(h('div', { class: 'pa-limit', title: aiName() + ' could not clone the repository, so it saw only the changed lines. Ideas and risks may miss context from the rest of the code. Log in with gh (gh auth login) and re-run.' }, h('span', { class: 'pa-limit-k' }, 'Diff only'), aiName() + ' saw only the changed lines, not the repo. ', h('button', { class: 'pa-link-btn', onclick: () => runAtlas({ fresh: true }) }, 'Re-run')));
  const high = (S.atlas?.risks || []).filter(r => r.severity === 'high' && v.byPath.get(r.path)).slice(0, 2);
  if (high.length) box.append(h('div', { class: 'pa-watch' }, h('div', { class: 'pa-watch-k' }, 'Watch out'),
    ...high.map(r => { const n = v.byPath.get(r.path); return h('button', { class: 'pa-watch-r', title: 'Show in the PR', onclick: () => { S.overview = false; if (r.line) jumpLines(n, r.line, r.line); else { setCurrent(n.id); openInDiff(n.id); } } },
      h('span', { class: 'pa-watch-f' }, n.label + (r.line ? ':' + r.line : '')), h('span', {}, ...rich(r.note, false))); })));
  const pr = fileProgress(), next = resumeTarget();
  const started = pr.done > 0;
  box.append(h('div', { class: 'pa-cta' },
    WIDE ? '' : next ? h('button', { class: 'pa-btn primary pa-cta-btn', title: (started ? 'Continue where you left off' : 'Start with the first idea') + ' (Space)', onclick: () => continueReview() },
      h('span', { class: 'pa-cta-t' }, started ? 'Continue' : 'Start review'), h('span', { class: 'pa-cta-s' }, ...ctaWhere(next)), kbd('Space'))
      : h('div', { class: 'pa-cta-done' }, svgIcon('check'), 'Everything reviewed'),
    h('div', { class: 'pa-progress' }, h('div', { class: 'pa-progress-bar', style: 'width:' + 100 * pr.frac + '%' }), tierLine(pr))));
  const card = ch => {
    const i = v.ideas.indexOf(ch), done = ideaDone(ch), all = ch.members.length, complete = done === all, risks = riskCount(ch);
    const cur = WIDE && ui.shown === ch.id;
    return h('button', { class: 'pa-ic' + (complete ? ' done' : '') + (done && !complete ? ' started' : '') + (cur ? ' cur' : ''), style: '--ic:' + ideaColor(ch), onclick: () => openIdea(ch) },
      h('span', { class: 'pa-ic-n', title: 'Idea ' + (i + 1) + (complete ? ' · reviewed' : '') }, String(i + 1), complete ? h('i', { class: 'pa-ic-ok' }, '✓') : ''),
      h('span', { class: 'pa-ic-body' }, h('b', {}, ch.title), ch.what ? h('span', { class: 'pa-ic-what' }, ...rich(ch.what, false)) : '', buildsOn(ch)),
      h('span', { class: 'pa-ic-side' }, h('span', { class: 'pa-ic-c' }, done + '/' + all),
        ch.members.some(id => isNewer(S.view.nodes.get(id))) ? h('span', { class: 'pa-newer', title: 'Has files changed by newer commits' }, 'changed') : '',
        risks ? h('span', { class: 'pa-ic-risk', title: risks + ' risk' + (risks === 1 ? '' : 's') + ' flagged by ' + aiName() }, '⚠ ' + risks) : ''));
  };
  const core = v.ideas.filter(c => c.core), minor = v.ideas.filter(c => !c.core);
  box.append(h('div', { class: 'pa-label' }, 'Main ideas'), ...core.map(card));
  if (minor.length) box.append(h('div', { class: 'pa-label' }, 'Smaller changes'), ...minor.map(card));
  if (v.groups.size) {
    const files = [...v.groups.values()].reduce((a, g) => a + g.members.length, 0);
    box.append(h('div', { class: 'pa-label' }, 'Skim', h('span', {}, files + ' low-risk file' + (files === 1 ? '' : 's'))));
    for (const g of v.groups.values()) {
      const rv = isReviewed(g);
      box.append(h('button', { class: 'pa-gr' + (rv ? ' done' : '') + (WIDE && ui.shown === g.id ? ' cur' : ''), title: g.note || '', onclick: () => openItem(g.id) },
        h('span', { class: 'pa-box' + (rv ? ' on' : ''), onclick: e => { e.stopPropagation(); setReviewed(g, !rv); renderPanel(); } }, rv ? '✓' : ''),
        h('span', { class: 'pa-gr-t' }, g.title), h('span', { class: 'pa-ic-c' }, g.members.length)));
    }
  }
  box.append(sourceLine());
  box.append(h('div', { class: 'pa-viz' }, 'Visualize the whole PR: ', h('button', { class: 'pa-link-btn', onclick: () => setMode('flow') }, 'Data flow'), ' · ', h('button', { class: 'pa-link-btn', onclick: () => setMode('seq') }, 'Sequence')));
  return box;
}
function viewBar(pos, extra = []) {
  return h('div', { class: 'pa-iv-bar' },
    WIDE ? '' : h('button', { class: 'pa-back', title: 'All ideas (Esc)', onclick: () => showOverview() }, svgIcon('back'), 'Ideas'),
    h('span', { class: 'pa-iv-pos' }, pos), h('span', { class: 'pa-grow' }), ...extra);
}
const ivProg = ch => { const d = ideaDone(ch), a = ch.members.length; return d === a ? 'all ' + a + ' reviewed' : d + ' of ' + a + ' reviewed'; };
export function paintProgress() { const ch = S.view && S.view.chapters.find(c => c.id === ui.shown); if (ch) for (const el of ui.route.querySelectorAll('.pa-iv-prog')) el.textContent = ivProg(ch); }
function ideaView(ch) {
  const v = S.view, i = v.ideas.indexOf(ch);
  const main = ch.members.slice(0, ch.main), also = ch.members.slice(ch.main);
  const box = h('div', { class: 'pa-iv', style: '--ic:' + ideaColor(ch) });
  if (S.stale) box.append(staleBar(true));
  box.append(...ivHead(viewBar([h('b', {}, 'Idea ' + (i + 1) + ' of ' + v.ideas.length), h('span', { class: 'pa-iv-prog' }, ivProg(ch))], [
    pinBtn(),
    WIDE ? '' : h('button', { class: 'pa-icon', title: 'Map of this idea (M)', onclick: () => setMode('map') }, svgIcon('map')),
    h('button', { class: 'pa-icon', disabled: i <= 0, title: 'Previous idea (P)', onclick: () => nextIdea(-1) }, svgIcon('up')),
    h('button', { class: 'pa-icon', disabled: v.chapters.indexOf(ch) >= v.chapters.length - 1, title: 'Next idea (N)', onclick: () => nextIdea(1) }, svgIcon('down'))]),
    [ideaChip(ch, 'lg'), h('span', {}, ch.title)], ch.what, ideaColor(ch)));
  if (ch.before && ch.after) box.append(h('div', { class: 'pa-ba' },
    h('span', { class: 'pa-ba-k' }, 'Before'), h('span', { class: 'pa-ba-v' }, ...rich(ch.before, false)),
    h('span', { class: 'pa-ba-k after' }, 'After'), h('span', { class: 'pa-ba-v' }, ...rich(ch.after, false))));
  const bo = buildsOn(ch, true); if (bo) box.append(h('p', { class: 'pa-iv-bo' }, bo));
  // the side panel shows one sentence; why and the bullet points wait behind a link (full screen shows them all)
  const why = ch.why && !/^unclear/i.test(ch.why) ? h('p', { class: 'pa-iv-why' }, h('b', {}, 'Why: '), ...rich(ch.why)) : '';
  const pts = ch.points && ch.points.length ? h('ul', { class: 'pa-points' }, ...ch.points.map(t => h('li', {}, ...rich(t)))) : '';
  if (WIDE) box.append(pts, why);
  else if (why || pts) {
    const open = !!ui.ivMore?.has(ch.id), label = o => o ? 'Hide details' : 'Why and details';
    const more = h('div', { class: 'pa-iv-more', hidden: !open }, why, pts);
    const btn = h('button', { class: 'pa-iv-mbtn' + (open ? ' open' : ''), 'aria-expanded': String(open), onclick: () => {
      const o = more.hidden; more.hidden = !o; btn.classList.toggle('open', o); btn.setAttribute('aria-expanded', String(o)); btn.firstChild.textContent = label(o);
      ui.ivMore = ui.ivMore || new Set(); if (o) ui.ivMore.add(ch.id); else ui.ivMore.delete(ch.id);
    } }, label(open), svgIcon('down'));
    box.append(btn, more);
  }
  if (main.length) {
    const ol = h('ol', { class: 'pa-steps2' });
    main.forEach((id, k) => {
      ol.append(stepEl(id, k));
      const nx = main[k + 1]; if (!nx) return;
      const e = v.edges.find(e => e.from === id && e.to === nx && e.kind !== 'tests') || v.edges.find(e => e.from === nx && e.to === id && e.kind !== 'tests');
      if (!e && !WIDE) return;
      ol.append(h('li', { class: 'pa-flow-link', title: e?.why || '' }, e ? h('span', {}, (e.from === id ? 'calls ' : 'called by ') + (e.short && !/^(calls|uses|imports|renders)$/.test(e.short) ? e.short : '')) : ''));
    });
    box.append(ol);
  }
  if (also.length) box.append(h('div', { class: 'pa-label' }, main.length ? 'Tests & small edits' : 'Files'), h('div', { class: 'pa-also-list' }, ...also.map(alsoRow)));
  return box;
}
// "Builds on idea 1: uses `createOrder`": which other ideas this one's code calls into, so you know what to read first
function buildsOn(ch, link) {
  const v = S.view, deps = (ch.buildsOn || []).map(d => ({ ...d, ch: v.chapters.find(c => c.id === d.id) })).filter(d => d.ch);
  if (!deps.length) return '';
  const syms = deps.flatMap(d => d.symbols).slice(0, 2);
  const chips = deps.map(d => link ? h('button', { class: 'pa-bo-go', title: 'Open idea ' + (ideaIndex(d.ch) + 1) + ': ' + d.ch.title, onclick: e => { e.stopPropagation(); openIdea(d.ch); } }, ideaChip(d.ch, 'sm')) : ideaChip(d.ch, 'sm'));
  return h('span', { class: 'pa-bo', title: deps.map(d => 'Idea ' + (ideaIndex(d.ch) + 1) + ': ' + d.ch.title).join('\n') },
    deps.length > 1 ? 'Builds on ideas' : 'Builds on idea', ...chips, syms.length ? h('span', {}, '· uses ', ...syms.flatMap((x, i) => [i ? ', ' : '', h('code', {}, Guide.symbolLabel(x))])) : '');
}
// one line per file (name and a short role); only the current file opens up with its check, risks and lines
function stepEl(id, k) {
  const n = S.view.nodes.get(id), rv = isReviewed(n), on = id === S.selected;
  const high = n.risks.some(r => r.high), riskOpen = WIDE || (ui.riskOpen?.has(id) ? ui.riskOpen.get(id) : high);
  const sum = n.claude && n.summary ? n.summary : '';
  const open = () => { setCurrent(id); if (!WIDE) openInDiff(id); };
  let li;
  const rb = n.risks.length ? h('button', { class: 'pa-st-rb' + (high ? ' high' : ''), title: n.risks.length + (n.risks.length === 1 ? ' risk' : ' risks') + ' flagged by ' + aiName() + (high ? ', one is high' : '') + '. Click to show or hide.',
    onclick: e => {
      e.stopPropagation(); ui.riskOpen = ui.riskOpen || new Map();
      if (!li.classList.contains('on')) { ui.riskOpen.set(id, true); li.classList.add('risks-open'); return open(); }
      const o = !li.classList.contains('risks-open'); ui.riskOpen.set(id, o); li.classList.toggle('risks-open', o);
    } }, '⚠ ' + n.risks.length) : '';
  li = h('li', { class: 'pa-st role-' + n.role + (on ? ' on' : '') + (rv ? ' done' : '') + (ui.viewing === id ? ' viewing' : '') + (riskOpen ? ' risks-open' : ''), 'data-id': id },
    h('button', { class: 'pa-st-dot', title: rv ? 'Reviewed. Click to undo.' : 'Mark as reviewed', onclick: e => { e.stopPropagation(); toggleReviewed(id); } }, rv ? '✓' : String(k + 1)),
    h('div', { class: 'pa-st-body', onclick: open },
      h('div', { class: 'pa-st-head' },
        h('span', { class: 'pa-st-file', title: n.path + '  +' + n.add + ' −' + n.del + '\nShow in the PR' }, n.label), newerMark(n), eyeTag(),
        h('span', { class: 'pa-st-churn' }, h('span', { class: 'add' }, '+' + n.add), ' ', h('span', { class: 'del' }, '−' + n.del)),
        rb,
        h('button', { class: 'pa-st-ask', title: 'Ask ' + aiName() + ' about this file (E)', onclick: e => { e.stopPropagation(); openAsk(n); } }, svgIcon('spark'))),
      h('div', { class: 'pa-st-dir', title: n.path }, n.dir),
      !WIDE && n.gist ? h('p', { class: 'pa-st-gist' }, ...rich(n.gist, false)) : '',
      sum && !WIDE && !n.gist ? h('p', { class: 'pa-st-sum lead' }, ...rich(sum)) : '',
      h('div', { class: 'pa-st-more' },
        sum && (WIDE || n.gist) ? h('p', { class: 'pa-st-sum' }, ...rich(sum)) : '',
        S.partial && S.partial.has(n.path) ? h('p', { class: 'pa-st-partial' }, 'GitHub left this file out of the diff it sent (too large), so its lines are not shown here. Open it in GitHub to read it.') : '',
        n.check ? h('p', { class: 'pa-st-check' }, h('span', { class: 'pa-st-check-k' }, 'Check: '), ...rich(n.check),
          h('button', { class: 'pa-copy', title: 'Copy as a review comment', onclick: e => { e.stopPropagation(); copyText(n.check.replace(/\*\*|`/g, '')); toast('Copied. Paste it as a review comment in ' + site() + '.'); } }, svgIcon('copy'))) : '',
        n.risks.length ? h('div', { class: 'pa-st-risks' }, ...n.risks.map(r => h('button', { class: 'pa-risk' + (r.high ? ' high' : ''), title: 'Show in the PR', onclick: e => { e.stopPropagation(); if (r.line) jumpLines(n, r.line, r.line); else open(); } },
          h('span', { class: 'pa-risk-k' }, r.high ? 'High risk' : 'Risk'), h('span', { class: 'pa-risk-t' }, r.line ? h('span', { class: 'pa-ln' }, 'L' + r.line) : '', ' ', ...rich(r.note, false))))) : '',
        n.spots.length ? h('div', { class: 'pa-st-spots' }, ...n.spots.map((sp, j) => {
          const btn = h('button', { class: 'pa-spot2', title: (sp.note ? sp.note.replace(/\*\*|`/g, '') + '\n' : '') + (WIDE ? 'Open these lines in ' + site() : 'Show these lines in the PR') + (j < 9 ? ' (' + (j + 1) + ')' : ''), onclick: e => { e.stopPropagation(); setCurrent(id); openInDiff(id, sideOf(n) + sp.line, sp.end); } },
            h('span', { class: 'pa-ln' }, spotLabel(sp)), h('span', { class: 'pa-spot-note' }, ...rich(sp.note || 'Changed lines', false)), WIDE ? h('span', { class: 'pa-spot-go' }, 'Open in ' + site(), svgIcon('ext')) : '');
          return WIDE ? h('div', { class: 'pa-spotw' }, btn, snippet(n, sp)) : btn;
        })) : '',
        flowBlock(n))));
  return li;
}
// how this file connects to the other steps: who calls it, and what it calls, each a jump to the exact line
function goLine(n, line) { if (WIDE || !line) { setCurrent(n.id); if (!WIDE) openInDiff(n.id); } else jumpLines(n, line, line); }
function stepRef(id) {
  const v = S.view, it = item(id), ch = v.chapterOf.get(id) || (it?.groupId && v.chapterOf.get(it.groupId));
  const here = ch && ch.id === ui.shown;
  return [ch && ch.idea && !here ? ideaChip(ch, 'sm') : '', h('span', { class: 'pa-fl-f' }, it?.label || it?.name || '')];
}
function flowBlock(n) {
  const v = S.view; if (!v || n.group) return '';
  const f = Guide.flowOf(v, n.id); if (!f.into.length && !f.out.length) return '';
  const row = (cls, title, onclick, ...kids) => h('button', { class: 'pa-fl ' + cls, title, onclick: e => { e.stopPropagation(); onclick(); } }, ...kids);
  return h('div', { class: 'pa-calls' },
    ...f.into.map(x => { const src = v.nodes.get(x.id); return row('in', 'Show the call in ' + src.path + (x.line ? ':' + x.line : ''), () => goLine(src, x.line),
      h('span', { class: 'pa-fl-k' }, '←'), 'Called from ', ...stepRef(x.id), x.line ? h('span', { class: 'pa-ln' }, 'L' + x.line) : ''); }),
    ...f.out.map(x => { const dst = v.nodes.get(x.id); return h('div', { class: 'pa-fl out' },
      x.line ? row('ln', 'Show the call in this file', () => goLine(n, x.line), h('span', { class: 'pa-ln' }, 'L' + x.line)) : h('span', { class: 'pa-fl-k' }, '→'),
      h('span', { class: 'pa-fl-t' }, x.line ? 'calls ' : '', x.label ? h('code', {}, x.label) : ''),
      row('to', 'Go to ' + dst.path + (x.to ? ':' + x.to : ''), () => goLine(dst, x.to), '→ ', ...stepRef(x.id))); }));
}
// the changed lines of one spot, rendered like a small diff with syntax colors (full-screen view)
function snippet(n, sp, pad = 3) {
  const del = n.status === 'deleted', a = sp.line - pad, b = (sp.end || sp.line) + pad, rows = [];
  let more = false;
  for (const hk of n.file?.hunks || []) {
    let lastNew = hk.newStart - 1;
    for (const l of hk.lines) {
      let num, show;
      if (del) { num = l.o; show = num != null && num >= a && num <= b; }
      else if (l.k === '-') { num = l.o; show = lastNew + 1 >= a && lastNew + 1 <= b; }
      else { num = l.n; lastNew = l.n; show = num >= a && num <= b; }
      if (show && rows.length < 400) rows.push({ k: l.k, num: l.k === '-' && !del ? '' : num, s: l.s || '' });
      else if (!show) more = true;
    }
  }
  if (!rows.length) return '';
  let toks = null; try { toks = Highlight.lines(rows.map(r => r.s), n.path); } catch {}
  const allNew = rows.every(r => r.k === '+');
  const box = h('div', { class: 'pa-snip' + (wrapCode() ? ' wrap' : '') + (allNew ? ' new' : '') });
  box.append(h('div', { class: 'pa-snip-tools' },
    h('button', { class: 'pa-snip-btn' + (wrapCode() ? ' on' : ''), title: wrapCode() ? 'Long lines wrap. Click to scroll them sideways instead.' : 'Wrap long lines', onclick: e => { e.stopPropagation(); S.settings.wrap = !wrapCode(); saveSettings(); for (const el of ui.route.querySelectorAll('.pa-snip')) el.classList.toggle('wrap', wrapCode()); for (const el of ui.route.querySelectorAll('.pa-snip-btn.wrapb')) el.classList.toggle('on', wrapCode()); } }, svgIcon('wrap')),
    h('button', { class: 'pa-snip-btn', title: 'Copy these lines', onclick: e => { e.stopPropagation(); copyText(rows.filter(r => r.k !== '-').map(r => r.s).join('\n')); toast('Lines copied'); } }, svgIcon('copy'))));
  box.firstChild.firstChild.classList.add('wrapb');
  rows.forEach((r, i) => {
    const code = h('span', { class: 'pa-sn-s' });
    if (!r.s) code.textContent = ' '; else if (toks) code.append(Highlight.render(toks[i])); else code.textContent = r.s;
    box.append(h('div', { class: 'pa-sn ' + (r.k === '+' ? 'a' : r.k === '-' ? 'd' : 'c') }, h('span', { class: 'pa-sn-n' }, r.num), h('span', { class: 'pa-sn-k' }, r.k === ' ' ? '' : r.k), code));
  });
  if (more && rows.length < 400) box.append(h('button', { class: 'pa-snip-more', title: 'Show more of the changed code around these lines', onclick: e => { e.stopPropagation(); const nx = snippet(n, sp, pad + 15); if (nx) box.replaceWith(nx); } }, 'Show more lines'));
  return box;
}
function alsoRow(id) {
  const n = S.view.nodes.get(id), rv = isReviewed(n);
  return h('div', { class: 'pa-ar role-' + n.role + (id === S.selected ? ' on' : '') + (rv ? ' done' : '') + (ui.viewing === id ? ' viewing' : ''), 'data-id': id, title: n.path, onclick: () => { setCurrent(id); openInDiff(id); } },
    h('span', { class: 'pa-box' + (rv ? ' on' : ''), title: rv ? 'Reviewed. Click to undo.' : 'Mark as reviewed', onclick: e => { e.stopPropagation(); toggleReviewed(id); } }, rv ? '✓' : ''),
    h('span', { class: 'pa-ar-body' }, h('span', { class: 'pa-ar-name' }, n.label, newerMark(n), eyeTag(), n.risks.length ? h('span', { class: 'pa-ic-risk sm', title: n.risks.map(r => (r.line ? 'L' + r.line + ': ' : '') + r.note).join('\n') }, '⚠ ' + n.risks.length) : ''),
      h('span', { class: 'pa-ar-sum' }, n.alsoNote ? rich(n.alsoNote) : n.dir)));
}
function groupView(g) {
  const v = S.view, gi = [...v.groups.keys()].indexOf(g.id);
  return h('div', { class: 'pa-iv' },
    ...ivHead(viewBar('Skim ' + (gi + 1) + ' of ' + v.groups.size, [pinBtn()]), [skimChip('lg'), h('span', {}, g.title)], g.note, null),
    h('div', { class: 'pa-also-list' }, ...g.members.slice(0, 400).map(id => { const n = v.nodes.get(id), rv = isReviewed(n);
      return h('div', { class: 'pa-ar compact' + (rv ? ' done' : '') + (ui.viewing === id ? ' viewing' : ''), 'data-id': id, title: n.path, onclick: () => openInDiff(id) },
        h('span', { class: 'pa-box' + (rv ? ' on' : ''), onclick: e => { e.stopPropagation(); toggleReviewed(id); } }, rv ? '✓' : ''),
        h('span', { class: 'pa-ar-body' }, h('span', { class: 'pa-ar-name' }, n.label, eyeTag()), h('span', { class: 'pa-ar-sum' }, n.dir))); })),
    g.members.length > 400 ? h('p', { class: 'pa-sub' }, '+' + (g.members.length - 400) + ' more') : '');
}
export function renderPanelFoot() {
  const v = S.view, it = v && v.source === 'claude' && !S.overview && (S.mode === 'guide' || WIDE) ? item(S.selected) : null;
  ui.foot.hidden = !it;
  if (!it) { ui.foot.replaceChildren(); return; }
  const i = v.stepOf.get(it.id), last = i === v.order.length - 1;
  const ch = v.chapterOf.get(it.id), nch = last ? null : v.chapterOf.get(v.order[i + 1]);
  const done = it.group ? 'Group reviewed' : 'Reviewed';
  const label = last ? done : nch === ch ? done + (it.group ? ' · Next group' : ' · Next file') : nch.skim ? done + ' · Skim' : done + ' · Next idea';
  ui.foot.replaceChildren(h('div', { class: 'pa-foot' },
    h('button', { class: 'pa-btn', disabled: i === 0, title: 'Previous (K)', onclick: () => step(-1) }, svgIcon('back')),
    h('button', { class: 'pa-btn primary grow', title: 'Mark reviewed and continue (Space)', onclick: () => reviewAndNext() }, svgIcon('check'), label, kbd('Space'))));
}
// when the page shows a file outside the current view: a small chip that takes you there
export function renderFollow() {
  const v = S.view, id = ui.viewing, old = ui.route.querySelector('.pa-follow');
  const it = id && item(id); if (!it) { old?.remove(); return; }
  const want = it.groupId || v.chapterOf.get(id)?.id;
  if (!S.overview && ui.shown === want) { old?.remove(); return; }
  if (S.overview && !ui.viewingUser) { old?.remove(); return; } // a freshly opened page: the first file GitHub lists is not news
  const ch = it.groupId ? null : v.chapterOf.get(id);
  const chip = h('button', { class: 'pa-follow', style: '--ic:' + (ch ? ideaColor(ch) : '#8c959f'), title: 'The ' + site() + ' tab is showing this file right now. Click to open its step here.', onclick: () => { S.overview = false; setCurrent(it.groupId || id); } },
    h('span', { class: 'pa-follow-eye' }, svgIcon('eye')),
    h('span', { class: 'pa-follow-body' },
      h('span', { class: 'pa-follow-k' }, 'Now on screen in ' + site()),
      h('span', { class: 'pa-follow-n' }, (it.label || it.name)),
      h('span', { class: 'pa-follow-w' }, stepTag(id))),
    h('span', { class: 'pa-follow-go' }, 'Open step', svgIcon('open')));
  const sc = ui.route.querySelector('.pa-scroll'); if (!sc) return;
  old ? old.replaceWith(chip) : sc.before(chip);
}

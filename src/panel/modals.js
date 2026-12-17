// Modals: find a file, keyboard help, settings, connecting Claude Code, and asking Claude about a file.
import { AGENTS, AGENT_NAMES, PRESET_NAMES, S, agent, aiFull, aiName, pinned, preset, runLabel, site, syncOn, ui, wrapCode } from './state.js';
import { ALT_SHIFT, CMD_KEY, OS, closeModal, copyText, fmtUsd, h, kbd, logo, median, showModal, svgIcon, toast } from './dom.js';
import { saveCache, saveSettings } from './store.js';
import { renderMarkdown } from './richtext.js';
import { syncViewed } from './viewed.js';
import { AUTO_MIN_FILES, autoMode, checkClaude, runExplain } from './claude.js';
import { openInDiff, select } from './nav.js';
import { renderAll, renderPanel } from './views.js';
import { rebuild } from './main.js';
import { updateField } from './update.js';
// The helper installer, the same for unpacked and Chrome Web Store installs: the one-liner downloads
// (or updates) the repo in ~/PR-Atlas and runs the helper installer for this OS (host/), which registers
// both extension IDs. It works from any folder, so no "run it from the PR Atlas folder" step.
const RAW = 'https://raw.githubusercontent.com/icevita/pr-atlas/main/';
export const INSTALL = {
  mac: { cmd: 'curl -fsSL ' + RAW + 'install.sh | zsh', where: 'Open the Terminal app (a regular terminal, not inside an AI tool) and paste:', dir: '~/PR-Atlas' },
  linux: { cmd: 'curl -fsSL ' + RAW + 'install.sh | bash', where: 'Open a terminal (a regular one, not inside an AI tool) and paste:', dir: '~/PR-Atlas' },
  windows: { cmd: 'irm ' + RAW + 'install.ps1 | iex', where: 'Open PowerShell (Start menu, type PowerShell; not inside an AI tool) and paste:', dir: '%USERPROFILE%\\PR-Atlas' },
};
const INSTALL_CMD = INSTALL[OS].cmd;
export const installWhere = INSTALL[OS].where;
export const installDir = INSTALL[OS].dir;
export const claudeStep = () => h('li', {}, 'Make sure one of these is installed and signed in: Claude Code (', h('code', {}, 'claude'), '), Codex (', h('code', {}, 'codex'), ') or GitHub Copilot CLI (', h('code', {}, 'copilot'), '). PR Atlas runs the command-line tool; desktop apps alone don\'t add it, except the ChatGPT app on a Mac, whose Codex is found automatically.');
// break the long URL only after a slash or before the pipe, never mid-word ("githubuserco / m")
const cmdParts = () => INSTALL_CMD.split(/(?<=\/)|(?= \| )/).flatMap((t, i) => i ? [h('wbr'), t] : [t]);
export const installCmd = () => h('div', { class: 'pa-cmd' }, h('code', {}, ...cmdParts()), h('button', { class: 'pa-icon', title: 'Copy', onclick: () => { copyText(INSTALL_CMD); toast('Command copied'); } }, svgIcon('copy')));
// Ask Claude about a file: a modal, so the flow underneath never moves
export function openAsk(n) {
  ui.askFor = n.path;
  const ex = S.cache?.explain?.[n.path];
  const job = [...S.jobs.values()].find(j => j.kind === 'explain' && j.focus === n.path);
  const q = h('input', { class: 'pa-ask', placeholder: 'Ask a question about ' + n.name + '…', onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter' && q.value.trim()) runExplain(n, q.value.trim()); if (e.key === 'Escape') closeModal(); } });
  showModal(h('div', { class: 'pa-settings pa-askm' },
    h('div', { class: 'pa-askm-head' }, svgIcon('spark'), h('h3', {}, n.name), h('span', { class: 'pa-grow' }), h('button', { class: 'pa-icon', title: 'Close', onclick: closeModal }, svgIcon('close'))),
    ex ? h('div', { class: 'pa-md' }, ex.question ? h('p', { class: 'pa-sub' }, 'Q: ' + ex.question) : '', ...renderMarkdown(ex.text, n)) : '',
    job ? h('div', { class: 'pa-inline-job' }, h('span', { class: 'pa-dot' }), h('span', {}, job.progress || 'Thinking…')) :
      h('div', { class: 'pa-ask-row' }, h('button', { class: 'pa-btn', onclick: () => runExplain(n) }, svgIcon('spark'), ex ? 'Explain again' : 'Explain this file'), q)));
  if (!job) setTimeout(() => q.focus(), 30);
}
export function openSearch() {
  if (!S.view) return;
  const input = h('input', { class: 'pa-search-in', placeholder: 'Find a file…', autocomplete: 'off' });
  const list = h('div', { class: 'pa-search-list' });
  let items = [], cursor = 0;
  const score = (n, q) => {
    if (!q) return 1;
    const p = n.path.toLowerCase(); let i = 0, s = 0, last = -2;
    for (const c of q) { const j = p.indexOf(c, i); if (j < 0) return 0; s += (j === last + 1 ? 3 : 1) + (j >= p.lastIndexOf('/') ? 2 : 0); last = j; i = j + 1; }
    return s;
  };
  const draw = () => {
    const q = input.value.toLowerCase().replace(/\s+/g, '');
    items = [...S.view.nodes.values()].map(n => [n, score(n, q)]).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1] || (S.view.stepOf.get(a[0].id) ?? 1e4) - (S.view.stepOf.get(b[0].id) ?? 1e4)).slice(0, 40).map(x => x[0]);
    cursor = Math.min(cursor, Math.max(0, items.length - 1));
    list.replaceChildren(...items.map((n, i) => h('button', { class: 'pa-search-item role-' + n.role + (i === cursor ? ' on' : ''), onclick: () => { closeModal(); select(n.id); } },
      h('i'), h('b', {}, n.name), h('span', {}, n.dir), h('em', {}, S.view.stepOf.has(n.id) ? '#' + (S.view.stepOf.get(n.id) + 1) : ''))));
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { cursor = 0; draw(); });
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'ArrowDown') { cursor = Math.min(items.length - 1, cursor + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { cursor = Math.max(0, cursor - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && items[cursor]) { const id = items[cursor].id; closeModal(); if (e.metaKey || e.ctrlKey) openInDiff(id); else select(id); }
    else if (e.key === 'Escape') closeModal();
  });
  showModal(h('div', { class: 'pa-search' }, input, list, h('div', { class: 'pa-search-foot' }, kbd('↑↓'), ' move ', kbd('↵'), ' select ', kbd(CMD_KEY + '↵'), ' open diff ', kbd('Esc'), ' close')));
  draw(); input.focus();
}
export function openHelp() {
  const rows = [
    ['Review', [['Space', 'Start or continue; on a file: mark reviewed and go to the next'], ['J / K', 'Next / previous file'], ['N / P', 'Next / previous idea'], ['1 – 9', 'Show code spot 1–9 of the current file'], ['Enter', 'Show the current file in ' + site()], ['Esc', 'Back to all ideas'], ['E', 'Ask the AI about the current file'], ['/', 'Find a file']]],
    ['With ' + site(), [['Scroll', 'The panel follows the file you are reading in the diff'], ['Click', 'A file or a code spot scrolls ' + site() + ' to those exact lines'], [ALT_SHIFT + 'A', 'Open or close PR Atlas on this tab'], [ALT_SHIFT + 'J / ' + ALT_SHIFT + 'K', 'Next / previous file, even with the panel in the background']]],
    ['Full screen', [['⤢', 'The expand button in the header opens the big view over the page'], ['Esc', 'Back to the side panel'], ['M', 'Map of the current idea (side panel)'], ['C', 'Run the AI again']]]
  ];
  showModal(h('div', { class: 'pa-help' }, h('h3', {}, 'Keyboard & mouse'),
    h('div', { class: 'pa-help-grid' }, ...rows.map(([title, items]) => h('div', {}, h('h4', {}, title), ...items.map(([k, d]) => h('div', { class: 'pa-help-row' }, h('span', { class: 'keys' }, ...k.split(/\s+/).map(x => /^[\/|]$/.test(x) ? h('span', {}, x) : kbd(x))), h('span', {}, d)))))),
    h('p', { class: 'pa-sub' }, 'Change the ' + ALT_SHIFT.replace(/\+$/, '') + ' shortcuts at chrome://extensions/shortcuts.')));
}
export function openSettings() {
  const sel = (key, opts) => {
    const s = h('select', { onchange: () => { S.settings[key] = s.value; saveSettings(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: S.settings[key] === v }, l)));
    return s;
  };
  const st = S.claude;
  // opened while the connection check is still running: draw again when it answers
  if (st.status === 'checking' || st.status === 'unknown') checkClaude().then(() => { if (ui.modal.querySelector('.pa-settings-main')) openSettings(); });
  const status = st.status === 'ok' ? h('div', { class: 'pa-ok' }, '● Connected to ' + aiFull() + ' ' + ((st.agents || {})[agent()] || '')) :
    st.status === 'checking' ? h('div', {}, 'Checking…') :
      h('div', { class: 'pa-bad' }, '● ' + friendlyError(st.error), h('button', { class: 'pa-btn ghost', onclick: () => openSetup(st.error) }, 'How to connect'));
  showModal(h('div', { class: 'pa-settings pa-settings-main' }, h('h3', {}, 'Settings'),
    h('div', { class: 'pa-field' }, h('label', {}, 'AI connection'), status, h('button', { class: 'pa-btn ghost', onclick: () => { checkClaude(true).then(openSettings); } }, 'Re-check')),
    agentField(),
    speedField(sel),
    updateField(() => { if (ui.modal.querySelector('.pa-settings-main')) openSettings(); }),
    h('div', { class: 'pa-field' }, h('label', {}, 'When you open PR Atlas on a PR'),
      (() => { const s = h('select', { onchange: () => { S.settings.autoRun = s.value; saveSettings(); } },
        ...[['always', 'Analyze it right away'], ['large', 'Analyze PRs with ' + AUTO_MIN_FILES + '+ files, ask for smaller ones'], ['ask', 'Ask me first']].map(([v, l]) => h('option', { value: v, selected: autoMode() === v }, l))); return s; })(),
      h('p', { class: 'pa-sub' }, 'The AI never runs just because you visit a PR, only when the panel is open on it. Each version of a PR is analyzed once and saved, so reopening is free.'),
      costHistory()),
    h('div', { class: 'pa-field' }, h('label', {}, 'Reading'),
      h('label', { class: 'pa-check' }, h('input', { type: 'checkbox', checked: pinned(), onchange: e => { S.settings.pinHead = e.target.checked; saveSettings(); renderPanel(); } }), 'Keep the idea’s title and summary on top while scrolling'),
      h('label', { class: 'pa-check' }, h('input', { type: 'checkbox', checked: wrapCode(), onchange: e => { S.settings.wrap = e.target.checked; saveSettings(); renderPanel(); } }), 'Wrap long code lines in full screen'),
      h('label', { class: 'pa-check' }, h('input', { type: 'checkbox', checked: syncOn(), onchange: e => { S.settings.syncViewed = e.target.checked; saveSettings(); if (e.target.checked) syncViewed(); } }), 'Sync ✓ with ' + site() + '’s “Viewed” checkbox (both ways)')),
    gitlabField(),
    h('div', { class: 'pa-field' }, h('label', {}, 'Saved results'), h('button', { class: 'pa-btn ghost', onclick: () => { S.cache = { diffKey: S.model.key, flow: {}, seq: {}, explain: {} }; S.atlas = null; saveCache(); rebuild(); renderAll(); closeModal(); toast('Cleared AI results for this PR'); } }, 'Clear AI results for this PR'))));
}
// Self-hosted GitLab servers: Chrome asks you to allow PR Atlas on each one (github.com and gitlab.com are built in)
function gitlabField() {
  const box = h('div', { class: 'pa-field' }, h('label', {}, 'Self-hosted GitLab'));
  const list = h('div', { class: 'pa-gl-list' });
  const input = h('input', { class: 'pa-input', placeholder: 'https://gitlab.example.com', spellcheck: false, onkeydown: e => { e.stopPropagation(); if (e.key === 'Enter') add(); } });
  const refresh = async () => {
    const r = await chrome.runtime.sendMessage({ type: 'gitlab-list' }).catch(() => null);
    list.replaceChildren(...((r && r.list) || []).map(o => h('div', { class: 'pa-gl-row' }, h('span', { class: 'pa-grow' }, o.replace(/^https:\/\//, '')),
      h('button', { class: 'pa-link-btn', onclick: async () => { await chrome.runtime.sendMessage({ type: 'gitlab-remove', origin: o }).catch(() => null); refresh(); } }, 'Remove'))));
  };
  async function add() {
    let u; try { u = new URL(/^https?:\/\//.test(input.value.trim()) ? input.value.trim() : 'https://' + input.value.trim()); } catch { return toast('That is not a server address'); }
    if (u.protocol !== 'https:') return toast('Only https servers are supported');
    if (u.hostname === 'github.com' || u.hostname === 'gitlab.com') return toast(u.hostname + ' works already');
    // must run inside the click: Chrome shows its own permission prompt
    const ok = await chrome.permissions.request({ origins: [u.origin + '/*'] }).catch(() => false);
    if (!ok) return toast('PR Atlas was not allowed on ' + u.host);
    const r = await chrome.runtime.sendMessage({ type: 'gitlab-add', origin: u.origin }).catch(e => ({ ok: false, error: e.message }));
    if (!r || !r.ok) return toast('Could not add ' + u.host + ': ' + (r?.error || 'no answer'));
    input.value = ''; refresh(); toast('Added ' + u.host + '. Open a merge request there and click the PR Atlas icon.');
  }
  refresh();
  box.append(list, h('div', { class: 'pa-gl-add' }, input, h('button', { class: 'pa-btn ghost', onclick: add }, 'Add')),
    h('p', { class: 'pa-sub' }, 'For GitLab on your company’s server. Chrome asks once to let PR Atlas read pages there. The helper clones with your git credentials.'));
  return box;
}
// Which AI runs analyses. Only installed ones can be picked; results are saved per AI.
function agentField() {
  const have = S.claude.agents || {};
  if (S.claude.status !== 'ok') return '';
  const lock = S.claude.lock; // optional agent_lock in the helper's config.json; empty for almost everyone
  const s = h('select', { disabled: !!lock, onchange: () => { S.settings.agent = s.value; saveSettings(); openSettings(); renderPanel(); } },
    ...AGENTS.map(a => h('option', { value: a, selected: agent() === a, disabled: !have[a] || (lock && a !== lock) },
      AGENT_NAMES[a] + (lock && a !== lock ? ' (turned off)' : have[a] ? '' : ' (not installed)'))));
  return h('div', { class: 'pa-field' }, h('label', {}, 'AI'), s,
    lock ? h('p', { class: 'pa-sub' }, 'Locked to ' + AGENT_NAMES[lock] + ' by the helper’s config.json (agent_lock). Change it there, not here.') : '',
    h('p', { class: 'pa-sub' }, agent() === 'codex' ? 'Runs codex exec in a sandbox that can read only the PR checkout and its diff, with no network.'
      : agent() === 'copilot' ? 'Runs copilot -p with only its view, grep and glob tools, inside the PR checkout. Each run uses Copilot premium requests.'
        : 'Runs claude -p with only Read, Grep and Glob, inside the PR checkout.'));
}
// Quick / Balanced / Deep pick a model and effort per AI; Custom shows the two choices themselves.
const PRESET_HELP = {
  quick: 'Reads only the diff: no copy of the repository, so it starts at once even on a repository it has never cloned. Good for a first look.',
  balanced: 'Reads the diff and looks up code in the repository when it needs to. The best mix of speed and quality.',
  deep: 'Thinks longer and checks more of the repository before it reports a risk. Two to four times as long; for risky or complex changes.',
  custom: 'You pick the model and the reasoning effort.'
};
function speedField(sel) {
  const p = preset();
  const s = h('select', { onchange: () => { S.settings.preset = s.value; saveSettings(); openSettings(); } },
    ...['quick', 'balanced', 'deep', 'custom'].map(k => h('option', { value: k, selected: p === k }, PRESET_NAMES[k] + (k === 'balanced' ? ' (recommended)' : ''))));
  const custom = p !== 'custom' ? [] : [
    h('label', { class: 'pa-sub-label' }, 'Model'), agent() === 'claude' ? sel('model', [['', 'Your Claude Code default'], ['fable', 'Fable'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']]) : modelInput(),
    h('label', { class: 'pa-sub-label' }, 'Reasoning effort'), sel('effort', [['', 'Not set (the AI’s own default)'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']])];
  return h('div', { class: 'pa-field' }, h('label', {}, 'Speed and depth'), s,
    h('p', { class: 'pa-sub' }, h('b', {}, 'Uses ' + runLabel(agent(), p) + '. '), PRESET_HELP[p]), ...custom);
}
function modelInput() {
  const a = agent();
  const i = h('input', { class: 'pa-input', placeholder: aiFull() + ' default', value: (S.settings.models || {})[a] || '', spellcheck: false,
    onkeydown: e => e.stopPropagation(),
    onchange: () => { const v = i.value.trim(); if (v && !/^\w[\w.\-\[\]:/]*$/.test(v)) { toast('That is not a model name'); return; } S.settings.models = Object.assign({}, S.settings.models, { [a]: v }); saveSettings(); } });
  return i;
}
function costHistory() {
  const runs = (S.runs || []).filter(r => r.usd != null);
  if (!runs.length) return '';
  const last30 = runs.filter(r => Date.now() - r.at < 30 * 864e5), sum = last30.reduce((a, r) => a + r.usd, 0);
  return h('p', { class: 'pa-sub' }, 'Last 30 days: ' + last30.length + ' analys' + (last30.length === 1 ? 'is' : 'es') + ', ' + fmtUsd(sum) + ' at API prices (median ' + fmtUsd(median(last30.map(r => r.usd))) + '). On a Claude subscription this counts toward your usage limits instead of being billed.');
}
export function friendlyError(e) {
  if (!e || e === 'not-installed') return 'The PR Atlas helper is not installed yet';
  return e;
}
export function openSetup(err) {
  showModal(h('div', { class: 'pa-settings pa-setup' },
    h('div', { class: 'pa-setup-head' }, logo(34), h('div', {}, h('h3', {}, 'Connect an AI'), h('p', { class: 'pa-sub' }, friendlyError(err)))),
    h('ol', {},
      claudeStep(),
      h('li', {}, installWhere, installCmd()),
      h('li', {}, 'Come back here and press ', h('b', {}, 'Check again'), '.')),
    h('div', { class: 'pa-setup-foot' },
      h('button', { class: 'pa-btn primary', onclick: async () => { const r = await checkClaude(true); if (r.status === 'ok') { closeModal(); toast(aiFull() + ' connected'); renderPanel(); } else openSetup(r.error); } }, 'Check again'),
      h('button', { class: 'pa-btn ghost', onclick: closeModal }, 'Later'))));
}

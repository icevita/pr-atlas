// Shared panel state. Classic scripts loaded first by panel.html provide Analyzer, Guide, GitHub, Layout, GraphView, Highlight.
const params = new URLSearchParams(location.search);
export const WIDE = params.get('wide') === '1'; // the full-screen view drawn over the PR page
export const TAB = +params.get('tab') || null;   // the GitHub / GitLab tab this panel belongs to
export const A = Analyzer;
export const ROLE_LABEL = A.ROLE_LABEL;

export const S = {
  pr: null, diff: null, model: null, view: null, atlas: null, cache: null,
  selected: null, overview: true, atlasError: null, mode: WIDE ? 'map' : 'guide', loading: false, error: null,
  showTests: true, reviewed: new Set(),
  claude: { status: 'unknown', version: null, error: null }, jobs: new Map(), settings: { model: '', effort: '', agent: '', models: {} },
  ghv: {}, ghPrId: null
};
export const ui = {}; // DOM nodes and view-only state

export const isIdeasAtlas = Guide.isIdeas;
export const item = id => S.view && (S.view.nodes.get(id) || S.view.groups.get(id)); // a file or a skim group
export const isReviewed = n => !!n && (n.group ? n.members.every(id => S.reviewed.has(S.view.nodes.get(id).path)) : S.reviewed.has(n.path));
export const isGuideJob = j => j.kind === 'atlas' || j.kind === 'update';
export const atlasJob = () => [...S.jobs.values()].find(j => isGuideJob(j) && j.prKey === S.pr?.key); // another PR's run is not this PR's

// The AI that runs analyses: the one picked in Settings when the helper has it, else the first installed one.
// Helpers before 3.12 only know Claude Code.
export const AGENTS = ['claude', 'codex', 'copilot'];
export const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', copilot: 'GitHub Copilot' };
const AGENT_SHORT = { claude: 'Claude', codex: 'Codex', copilot: 'Copilot' };
// The helper's config.json can lock it to one AI (agent_lock): then that is the only choice.
export const agent = () => {
  if (S.claude.lock && AGENTS.includes(S.claude.lock)) return S.claude.lock;
  const have = S.claude.agents, want = S.settings.agent;
  if (!have) return want || 'claude';
  return want && have[want] ? want : AGENTS.find(a => have[a]) || 'claude';
};
export const aiName = (a = agent()) => AGENT_SHORT[a] || 'Claude';
export const aiFull = (a = agent()) => AGENT_NAMES[a] || 'Claude Code';
export const agentModel = (a = agent()) => a === 'claude' ? (S.settings.model || '') : ((S.settings.models || {})[a] || '');
// Speed and depth: Quick, Balanced (default), Deep, or Custom (the model and effort set by hand). The helper says which
// model and effort each preset uses (helper 3.18+); these are the same values, for older helpers and the settings text.
export const PRESETS = {
  claude: { quick: ['sonnet', 'low'], balanced: ['sonnet', 'medium'], deep: ['opus', 'medium'] },
  codex: { quick: ['gpt-6.2-astra', 'low'], balanced: ['gpt-6.2-astra', 'low'], deep: ['gpt-6.2-astra', 'medium'] },
  copilot: { quick: ['', 'low'], balanced: ['', 'medium'], deep: ['', 'high'] }
};
export const PRESET_NAMES = { quick: 'Quick', balanced: 'Balanced', deep: 'Deep', custom: 'Custom' };
// someone who picked a model or effort before presets existed keeps it, as Custom
export const preset = () => S.settings.preset || ((S.settings.model || S.settings.effort || Object.values(S.settings.models || {}).some(Boolean)) ? 'custom' : 'balanced');
export const presetRun = (a = agent(), p = preset()) => p === 'custom' ? [agentModel(a), S.settings.effort || ''] : (((S.claude.presets || PRESETS)[a] || PRESETS[a] || {})[p] || ['', '']);
const NICE = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus', fable: 'Fable' };
// 'claude-sonnet-5-5' -> 'Sonnet 5.5'; 'sonnet' -> 'Sonnet'; 'gpt-6.2-sol' stays
export const modelName = m => { if (!m) return ''; const c = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(m); return c ? (NICE[c[1]] || c[1]) + ' ' + c[2] + (c[3] ? '.' + c[3] : '') : (NICE[m] || m); };
export const runLabel = (a = agent(), p = preset()) => { const [m, e] = presetRun(a, p); return (m ? modelName(m) : 'your ' + aiFull(a) + ' model') + (e ? ' · ' + e + ' effort' : ''); };

// 'GitHub' or 'GitLab', for the PR this panel is on
export const site = () => GitHub.site(S.pr);
export const isGitHub = () => !S.pr || S.pr.kind !== 'gitlab';

// settings
export const syncOn = () => S.settings.syncViewed !== false;
export const pinned = () => S.settings.pinHead !== false;
export const wrapCode = () => S.settings.wrap !== false;

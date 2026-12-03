// Shared panel state. Classic scripts loaded first by panel.html provide Analyzer, Guide, GitHub, Layout, GraphView, Highlight.
const params = new URLSearchParams(location.search);
export const WIDE = params.get('wide') === '1'; // the full-screen view drawn over the PR page
export const TAB = +params.get('tab') || null;   // the GitHub tab this panel belongs to
export const A = Analyzer;
export const ROLE_LABEL = A.ROLE_LABEL;

export const S = {
  pr: null, diff: null, model: null, view: null, atlas: null, cache: null,
  selected: null, overview: true, atlasError: null, mode: WIDE ? 'map' : 'guide', loading: false, error: null,
  showTests: true, reviewed: new Set(),
  claude: { status: 'unknown', version: null, error: null }, jobs: new Map(), settings: { model: '', effort: '' },
  ghv: {}, ghPrId: null
};
export const ui = {}; // DOM nodes and view-only state

export const isIdeasAtlas = Guide.isIdeas;
export const item = id => S.view && (S.view.nodes.get(id) || S.view.groups.get(id)); // a file or a skim group
export const isReviewed = n => !!n && (n.group ? n.members.every(id => S.reviewed.has(S.view.nodes.get(id).path)) : S.reviewed.has(n.path));
export const isGuideJob = j => j.kind === 'atlas' || j.kind === 'update';
export const atlasJob = () => [...S.jobs.values()].find(j => isGuideJob(j) && j.prKey === S.pr?.key); // another PR's run is not this PR's

// settings
export const syncOn = () => S.settings.syncViewed !== false;
export const pinned = () => S.settings.pinHead !== false;
export const wrapCode = () => S.settings.wrap !== false;

// One-click updates for unpacked (GitHub) installs; Chrome Web Store installs update themselves.
// The Claude helper looks at GitHub's manifest at most once a day. Updating is done by the helper, in the PR Atlas
// folder it runs from, after the panel has checked that Chrome loads PR Atlas from that same folder: the helper
// writes a token into host/, and the panel reads it back through its own chrome-extension:// URL.
import { S, ui } from './state.js';
import { OS, closeModal, h, showModal, toast } from './dom.js';
import { hostCall } from './claude.js';
import { installCmd, installDir, installWhere } from './modals.js';

const KEY = 'pa:update', DONE = 'pa:updated', DAY = 864e5, RETRY = 36e5;
export const STORE = !!chrome.runtime.getManifest().update_url; // the Web Store adds update_url to installed manifests
export const CURRENT = chrome.runtime.getManifest().version;
export const newer = (a, b) => {
  const x = String(a || '').split('.').map(Number), y = String(b || '').split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
};
const helperCan = () => !newer('3.11.0', S.claude.host || '0'); // helpers before 3.11 don't know these calls
export const U = { latest: '', root: '', checked: 0, tried: 0, busy: '', error: '' };
const updatesOff = () => S.claude.status === 'ok' && S.claude.selfUpdate === false; // self_update: false in the helper's config
export const updateReady = () => !STORE && !updatesOff() && !!U.latest && newer(U.latest, CURRENT);

export function paintUpdateDot() {
  const b = ui.settingsBtn; if (!b) return;
  b.classList.toggle('pa-has-update', updateReady());
  b.title = updateReady() ? 'PR Atlas ' + U.latest + ' is available · settings' : 'AI connection & settings';
}
// at most once a day (once an hour after a failed try), and only with a helper that can do it
export async function checkForUpdate(force = false) {
  if (STORE) return;
  const saved = (await chrome.storage.local.get(KEY))[KEY] || {};
  Object.assign(U, { latest: saved.latest || '', root: saved.root || '', checked: saved.checked || 0, tried: saved.tried || 0 });
  paintUpdateDot();
  if (!force && (Date.now() - U.checked < DAY || Date.now() - U.tried < RETRY)) return;
  if (S.claude.status !== 'ok' || !helperCan() || updatesOff()) return;
  U.tried = Date.now();
  const r = await hostCall('update-check', {}, 30000);
  if (r.ok) Object.assign(U, { latest: r.latest || '', root: r.root || '', checked: Date.now(), error: '' });
  else U.error = force ? (r.error || 'Could not reach GitHub.') : '';
  await chrome.storage.local.set({ [KEY]: { latest: U.latest, root: U.root, checked: U.checked, tried: U.tried } });
  paintUpdateDot();
}
// the "Updates" field in Settings; rerender redraws the settings modal
export function updateField(rerender) {
  if (STORE) return '';
  const body = [];
  if (updatesOff()) {
    body.push(h('p', { class: 'pa-sub' }, 'PR Atlas ' + CURRENT + '. One-click updates are turned off in the helper’s config.json (self_update). To update, run the install command again.'));
    return h('div', { class: 'pa-field' }, h('label', {}, 'Updates'), ...body);
  }
  if (U.busy) body.push(h('div', { class: 'pa-inline-job' }, h('span', { class: 'pa-dot' }), h('span', {}, U.busy)));
  else if (S.claude.status !== 'ok') body.push(h('p', { class: 'pa-sub' }, 'PR Atlas ' + CURRENT + '. Connect an AI (Settings above) to get one-click updates.'));
  else if (!helperCan()) body.push(h('p', { class: 'pa-sub' }, 'PR Atlas ' + CURRENT + '. One-click updates need the newer Claude helper. ' + installWhere), installCmd());
  else if (updateReady()) body.push(
    h('p', { class: 'pa-upd' }, h('b', {}, 'PR Atlas ' + U.latest + ' is available.'), ' You have ' + CURRENT + '.'),
    h('button', { class: 'pa-btn primary', onclick: () => runSelfUpdate(rerender) }, 'Update to ' + U.latest),
    h('p', { class: 'pa-sub' }, 'Downloads it from GitHub into your PR Atlas folder, keeps a backup of this version, and restarts PR Atlas.'));
  else body.push(h('div', { class: 'pa-upd-row' }, h('span', {}, 'PR Atlas ' + CURRENT + (U.checked ? ' is up to date' : '')),
    h('button', { class: 'pa-btn ghost', onclick: async () => { U.busy = 'Checking GitHub…'; rerender(); await checkForUpdate(true); U.busy = ''; rerender(); } }, 'Check now')));
  if (U.error && !U.busy) body.push(h('p', { class: 'pa-bad' }, U.error));
  return h('div', { class: 'pa-field' }, h('label', {}, 'Updates'), ...body);
}
export async function runSelfUpdate(rerender) {
  if (S.jobs.size) return toast('Claude is still working. Update when it has finished.', 5000);
  const step = t => { U.busy = t; U.error = ''; rerender(); };
  const fail = e => { U.busy = ''; U.error = e || 'The update failed.'; rerender(); };
  step('Checking your PR Atlas folder…');
  const p = await hostCall('update-probe', {}, 15000);
  if (!p.ok) return fail(p.error);
  let same = false;
  try { same = (await (await fetch(chrome.runtime.getURL('host/.update-probe'), { cache: 'no-store' })).text()).trim() === p.token; } catch {}
  if (!same) { hostCall('update-cleanup', {}, 10000); U.busy = ''; return otherFolder(p.root); }
  step('Downloading PR Atlas ' + U.latest + '…');
  const r = await hostCall('update-apply', {}, 180000);
  if (!r.ok) return fail(r.error);
  if (!newer(r.version, CURRENT)) { U.busy = ''; U.latest = r.version; rerender(); paintUpdateDot(); return toast('PR Atlas is already up to date'); }
  await chrome.storage.local.set({ [DONE]: { from: CURRENT, to: r.version, root: p.root } });
  step('Updated to ' + r.version + '. Restarting PR Atlas…');
  setTimeout(() => chrome.runtime.reload(), 1200);
}
// the helper's folder is not the one Chrome loads: updating it would change nothing the user sees
function otherFolder(root, after) {
  showModal(h('div', { class: 'pa-settings pa-setup' }, h('h3', {}, after ? 'Chrome still runs PR Atlas ' + CURRENT : 'Chrome loads PR Atlas from another folder'),
    h('p', {}, after ? 'The update went to ' + root + ', but Chrome loads PR Atlas from a different folder.' : 'The Claude helper runs from ' + (root || 'another folder') + ', but Chrome loads PR Atlas from somewhere else, so an update there would not reach you.'),
    h('ol', {},
      h('li', {}, installWhere, installCmd(), h('p', { class: 'pa-sub' }, 'It puts the latest PR Atlas in ' + installDir + ' and connects the helper to it.')),
      h('li', {}, 'In chrome://extensions, click Load unpacked, ' + (OS === 'mac' ? 'press ⌘⇧G, paste ~/PR-Atlas and click Select' : OS === 'windows' ? 'and choose the PR-Atlas folder in your user folder' : 'press Ctrl+L, type ~/PR-Atlas and open it') + '. From then on, updates are one click.')),
    h('div', { class: 'pa-setup-foot' }, h('button', { class: 'pa-btn ghost', onclick: closeModal }, 'Close'))));
}
// after the restart: say it worked, or explain why Chrome still runs the old version
export async function afterUpdate() {
  if (STORE) return;
  const d = (await chrome.storage.local.get(DONE))[DONE]; if (!d) return;
  await chrome.storage.local.remove(DONE);
  if (newer(d.to, CURRENT)) otherFolder(d.root, true);
  else toast('PR Atlas updated to ' + CURRENT, 6000);
}

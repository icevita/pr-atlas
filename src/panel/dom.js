// DOM helpers: the element builder, icons, the modal and toast, clipboard, number and time formats.
import { ui } from './state.js';
// The computer Chrome runs on: install commands and shortcut labels differ per OS.
const plat = String(globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || '').toLowerCase();
export const OS = /win/.test(plat) ? 'windows' : /mac|iphone|ipad/.test(plat) ? 'mac' : 'linux';
export const ALT_SHIFT = OS === 'mac' ? '⌥⇧' : 'Alt+Shift+';  // the extension's own shortcuts
export const CMD_KEY = OS === 'mac' ? '⌘' : 'Ctrl+';
export const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  // clickable rows that are not buttons still get keyboard focus and Enter (Space stays the review shortcut)
  if (attrs && attrs.onclick && tag !== 'button' && tag !== 'a' && !attrs.role) {
    e.setAttribute('role', 'button'); e.tabIndex = 0;
    e.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target === e) { ev.preventDefault(); ev.stopPropagation(); e.click(); } });
  }
  return e;
};
export const kbd = k => h('kbd', {}, k);
// the PR Atlas mark: three steps (blue, violet, green) on a path, no background; a bolder cut for small sizes
export function logo(size = 22) {
  const NS = 'http://www.w3.org/2000/svg', small = size <= 32;
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 128 128'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('class', 'pa-logo');
  const [w, r, a, b, c] = small ? [15, 22, [27, 29], [64, 64], [101, 99]] : [10, 17, [30, 32], [64, 64], [98, 96]];
  const path = small ? 'M27 29 C 74 29, 54 64, 64 64 S 54 99, 101 99' : 'M30 32 C 72 32, 56 64, 64 64 S 56 96, 98 96';
  s.innerHTML = '<path d="' + path + '" fill="none" stroke="currentColor" stroke-width="' + w + '" stroke-linecap="round"/>' +
    [[a, '#4493f8'], [b, '#a371f7'], [c, '#3fb950']].map(([[x, y], f]) => '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + f + '"/>').join('');
  return s;
}
// Stroke icons (24px grid)
const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 015 0c0 1.7-2.5 2-2.5 4"/><path d="M12 17h.01"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
  collapse: '<path d="M4 14h6v6M10 14l-7 7M20 10h-6V4M14 10l7-7"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',
  map: '<rect x="3" y="4" width="7" height="5" rx="1.5"/><rect x="14" y="4" width="7" height="5" rx="1.5"/><rect x="8.5" y="15" width="7" height="5" rx="1.5"/><path d="M6.5 9v2.5h11V9M12 11.5V15"/>',
  open: '<path d="M5 12h12M13 6l6 6-6 6"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  pin: '<path d="M9 3.5h6l-1 5.5 3 3v2H7v-2l3-3z"/><path d="M12 14v6.5"/>',
  wrap: '<path d="M4 6h16M4 12h12.5a3.5 3.5 0 010 7H12M4 18h4"/><path d="M14 17l-2 2 2 2"/>',
  back: '<path d="M15 6l-6 6 6 6"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', up: '<path d="M6 15l6-6 6 6"/>', down: '<path d="M6 9l6 6 6-6"/>'
};
export function svgIcon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'pa-svgicon');
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.innerHTML = ICONS[name] || '';
  return s;
}
export const clip = (s, n) => (s = String(s || '')).length > n ? s.slice(0, n - 1) + '…' : s;
export const ago = t => { const s = (Date.now() - t) / 1000; return s < 90 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : Math.round(s / 86400) + ' d ago'; };
export function copyText(t) {
  try { navigator.clipboard.writeText(t).catch(() => fallbackCopy(t)); } catch { fallbackCopy(t); }
}
function fallbackCopy(t) {
  const ta = h('textarea', { style: 'position:fixed;left:-9999px' }); ta.value = t; document.body.append(ta); ta.select();
  try { document.execCommand('copy'); } catch {} ta.remove();
}
// modals are dialogs: focus moves in, Tab stays inside, and focus goes back where it was on close
let modalReturn = null;
export function showModal(content) {
  modalReturn = ui.modal.hidden ? (ui.wrap.getRootNode().activeElement || null) : modalReturn;
  ui.modal.replaceChildren(content); ui.modal.hidden = false;
  ui.modal.setAttribute('role', 'dialog'); ui.modal.setAttribute('aria-modal', 'true');
  const t = content.querySelector('h2, h3'); if (t) { t.id = t.id || 'pa-modal-t'; ui.modal.setAttribute('aria-labelledby', t.id); }
  requestAnimationFrame(() => (content.querySelector('input, textarea, select, button.primary, button') || content).focus?.());
}
function trapTab(e) {
  if (e.key !== 'Tab' || !modalOpen()) return;
  const f = [...ui.modal.querySelectorAll('button, a[href], input, textarea, select, [tabindex="0"]')].filter(x => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const act = ui.wrap.getRootNode().activeElement, first = f[0], last = f[f.length - 1];
  if (e.shiftKey && act === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && act === last) { e.preventDefault(); first.focus(); }
}
document.addEventListener('keydown', trapTab, true);
export function closeModal() { if (ui.modal) { ui.modal.hidden = true; ui.modal.replaceChildren(); ui.modal.setAttribute('role', 'presentation'); ui.modal.removeAttribute('aria-modal'); if (modalReturn && modalReturn.isConnected) modalReturn.focus?.(); modalReturn = null; } }
export const modalOpen = () => ui.modal && !ui.modal.hidden;
let toastTimer;
export function toast(msg, ms = 2600, action = null) {
  ui.toast.replaceChildren(msg, action ? h('button', { class: 'pa-toast-act', onclick: () => { ui.toast.hidden = true; action.fn(); } }, action.label) : '');
  ui.toast.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { ui.toast.hidden = true; }, ms);
}
export const fmtElapsed = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's'; };
export const median = xs => { const a = xs.filter(x => Number.isFinite(x)).sort((p, q) => p - q); return a.length ? a[a.length >> 1] : null; };
export const fmtUsd = x => x == null ? '' : x < 0.01 ? '<$0.01' : '$' + (x < 10 ? x.toFixed(2) : Math.round(x));
export const fmtDur = sec => sec < 90 ? Math.round(sec) + ' s' : Math.round(sec / 60) + ' min';

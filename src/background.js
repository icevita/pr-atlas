'use strict';
/* PR Atlas service worker: side panel, shortcuts, GitHub downloads, bridge to the local Claude Code helper. */
const HOST = 'com.pratlas.claude';

// The panel belongs to the tab it was opened on (not the whole window): clicking the icon
// opens it for this tab only, clicking again closes it.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
const panelTabs = new Set();
chrome.action.onClicked.addListener(tab => {
  if (!tab?.id) return;
  if (panelTabs.has(tab.id)) { panelTabs.delete(tab.id); chrome.sidePanel.setOptions({ tabId: tab.id, enabled: false }).catch(() => {}); return; }
  // no await before open(): it must run inside the click's user gesture
  chrome.sidePanel.setOptions({ tabId: tab.id, path: 'src/panel.html?tab=' + tab.id, enabled: true });
  chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  panelTabs.add(tab.id);
});
chrome.tabs.onRemoved.addListener(id => panelTabs.delete(id));
chrome.runtime.onConnect.addListener(p => {
  const m = /^panel:(\d+)$/.exec(p.name); if (!m) return;
  const id = +m[1]; panelTabs.add(id);
  p.onDisconnect.addListener(() => { panelTabs.delete(id); chrome.sidePanel.setOptions({ tabId: id, enabled: false }).catch(() => {}); });
});

const toTab = async (tabId, msg) => { try { return await chrome.tabs.sendMessage(tabId, msg); } catch { return null; } };
// A GitHub tab opened before the extension was installed or reloaded has no live page script
// (or an orphaned old one). Check, and inject a fresh one when needed.
async function ensureContent(tabId) {
  const ping = () => chrome.tabs.sendMessage(tabId, { type: 'pa-ping' }).then(r => r === 'pong', () => false);
  if (await ping()) return true;
  try { await chrome.scripting.executeScript({ target: { tabId }, files: chrome.runtime.getManifest().content_scripts[0].js }); } catch { return false; }
  return ping();
}
// After an update (or a reload in chrome://extensions) open GitHub tabs still run the old, orphaned page script: give them a fresh one.
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (reason !== 'update') return;
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getManifest().content_scripts[0].matches }).catch(() => []);
  for (const t of tabs) if (t.id && !t.discarded) ensureContent(t.id);
});
async function activeTab() { const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); return t; }

chrome.commands.onCommand.addListener(async cmd => {
  const name = { 'next-file': 'next', 'prev-file': 'prev' }[cmd];
  if (!name) return;
  // the side panel handles navigation when it is open, otherwise the page script does
  let handled = false;
  try { handled = await chrome.runtime.sendMessage({ type: 'command', name, target: 'panel' }); } catch {}
  if (!handled) { const t = await activeTab(); if (t?.id && await ensureContent(t.id)) toTab(t.id, { type: 'command', name }); }
});

// ---- the diff download (done here: GitHub redirects .diff to another domain, which pages can't read) ----
async function fetchText(url, limit) {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store', redirect: 'follow' });
  if (!res.ok) {
    const e = new Error('GitHub answered ' + res.status + (res.status === 404 ? ' (not found or no access: are you signed in to GitHub in this browser?)' : res.status >= 500 ? ' (GitHub could not produce the diff right now)' : res.status === 429 ? ' (too many requests)' : ''));
    e.status = res.status; e.retry = res.status >= 500 || res.status === 429;
    throw e;
  }
  if ((res.headers.get('content-type') || '').includes('text/html')) throw new Error('GitHub returned a web page instead of a diff. Are you signed in?');
  const reader = res.body.getReader(), dec = new TextDecoder();
  let size = 0, out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Error('Too large (over ' + Math.round(limit / 1048576) + ' MB).'); }
    out += dec.decode(value, { stream: true });
  }
  return out + dec.decode();
}
// GitHub's .diff pages sometimes answer 5xx (busy, or a slow diff). Try both addresses, a few times, with backoff.
async function fetchDiff({ owner, repo, number }) {
  const limit = 40 * 1024 * 1024;
  const urls = [`https://github.com/${owner}/${repo}/pull/${number}.diff`, `https://patch-diff.githubusercontent.com/raw/${owner}/${repo}/pull/${number}.diff`];
  let first = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    for (const url of urls) {
      try { return await fetchText(url, limit); } catch (e) {
        if (e.message === 'Failed to fetch') { e.message = 'Network error while downloading the diff from GitHub.'; e.retry = true; }
        if (!first || (first.status === 404 && e.status !== 404)) first = e;
        if (!e.retry && e.status !== 404) throw e; // signed out, too large…: retrying won't help
      }
    }
    if (!first.retry) break;
    await new Promise(r => setTimeout(r, [1200, 3000][attempt] || 0));
  }
  throw first;
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === 'diff') { fetchDiff(msg).then(diff => reply({ diff }), e => reply({ error: e.message || String(e), status: e.status || 0, retry: !!e.retry })); return true; }
  // the page script steps through the guide without the panel: it needs the analyzer, which only that path loads
  if (msg?.type === 'inject-analyzer' && sender.tab?.id) {
    chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId || 0] }, files: ['src/analyzer.js', 'src/guide.js'] }).then(() => reply(true), () => reply(false));
    return true;
  }
  // Full screen is drawn inside the GitHub tab. Answer only once it is really on screen,
  // so the side panel never closes for nothing.
  if (msg?.type === 'expand') {
    (async () => {
      const tabId = msg.tabId || (await activeTab())?.id;
      if (!tabId) return reply({ ok: false, error: 'no-tab' });
      if (!(await ensureContent(tabId))) return reply({ ok: false, error: 'reload' });
      const r = await toTab(tabId, { type: 'command', name: 'expand', tabId });
      reply(r && r.ok ? { ok: true } : { ok: false, error: (r && r.error) || 'noreply' });
    })();
    return true;
  }
});

// ---- Claude bridge: one native host process per panel ----
chrome.runtime.onConnect.addListener(page => {
  if (page.name !== 'claude' || !page.sender?.url?.startsWith(chrome.runtime.getURL(''))) return;
  let native = null, nativeError = null;
  const waiting = [];
  const settle = r => { while (waiting.length) waiting.shift()(r); };
  function open() {
    if (native) return native;
    nativeError = null;
    try { native = chrome.runtime.connectNative(HOST); } catch (e) { nativeError = e.message; return null; }
    native.onMessage.addListener(msg => {
      if (msg.type === 'pong') { settle({ type: 'status', ok: true, version: msg.claude, gh: msg.gh, git: msg.git, host: msg.host }); return; }
      if (msg.type === 'host-down') settle({ type: 'status', ok: false, error: msg.error });
      try { page.postMessage(msg); } catch {}
    });
    native.onDisconnect.addListener(() => {
      const err = chrome.runtime.lastError?.message || 'Claude helper stopped.';
      nativeError = /not found/i.test(err) ? 'not-installed' : /forbidden/i.test(err) ? 'Claude helper refused this extension. Re-run the installer.' : err;
      native = null;
      settle({ type: 'status', ok: false, error: nativeError });
      try { page.postMessage({ type: 'host-down', error: nativeError }); } catch {}
    });
    return native;
  }
  page.onMessage.addListener(msg => {
    const n = open();
    if (msg.type === 'status') {
      if (!n) { page.postMessage({ type: 'status', ok: false, error: nativeError || 'not-installed' }); return; }
      waiting.push(r => { try { page.postMessage(r); } catch {} });
      n.postMessage({ type: 'ping' });
      return;
    }
    if (!n) { page.postMessage({ type: 'error', id: msg.id, message: nativeError || 'not-installed' }); return; }
    n.postMessage(msg);
  });
  page.onDisconnect.addListener(() => { try { native?.disconnect(); } catch {} native = null; });
});

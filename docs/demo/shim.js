'use strict';
/* PR Atlas live demo: stands in for the Chrome extension APIs, so the real panel code (copied into ext/ at release)
 * runs on a web page. The "GitHub tab" is the sample PR drawn by page.js in the parent page; the AI helper is
 * replaced by the prepared guide, diagrams and explanations in fixture.js. Nothing leaves the browser. */
(() => {
  const D = window.PA_DEMO, TAB = 1, PR_KEY = 'acme/shop#142';
  const BASE = new URL('../', location.href).href; // ext/
  const VERSION = window.PA_DEMO_VERSION || '3';

  // ---------- storage: sessionStorage, shared by the side panel and the full-screen view ----------
  const area = name => {
    const K = 'pa-demo:' + name;
    const read = () => { try { return JSON.parse(sessionStorage.getItem(K)) || {}; } catch { return {}; } };
    const write = o => { try { sessionStorage.setItem(K, JSON.stringify(o)); } catch {} };
    return {
      async get(keys) {
        if (name === 'local') seed();
        const all = read();
        if (keys == null) return all;
        if (typeof keys === 'string') keys = [keys];
        const out = {};
        if (Array.isArray(keys)) { for (const k of keys) if (k in all) out[k] = all[k]; }
        else for (const [k, d] of Object.entries(keys)) out[k] = k in all ? all[k] : d;
        return out;
      },
      async set(items) { write(Object.assign(read(), JSON.parse(JSON.stringify(items)))); },
      async remove(keys) { const all = read(); for (const k of [].concat(keys)) delete all[k]; write(all); }
    };
  };
  // the guide is already there when the demo opens, as if the AI had run a minute ago
  function seed() {
    const K = 'pa-demo:local';
    let all; try { all = JSON.parse(sessionStorage.getItem(K)) || {}; } catch { all = {}; }
    if (all['pa:' + PR_KEY] || typeof Analyzer === 'undefined') return;
    const m = Analyzer.analyze({ diff: D.diff });
    all['pa:' + PR_KEY] = { diffKey: m.key, fps: Object.fromEntries(m.files.map(f => [f.path, f.fp])), atlas: guide(60), flow: {}, seq: {}, explain: {}, savedAt: Date.now() };
    all['pa:settings'] = Object.assign({ autoRun: 'always' }, all['pa:settings']);
    try { sessionStorage.setItem(K, JSON.stringify(all)); } catch {}
  }
  const guide = agoSec => ({ ...D.atlas, _meta: { ...D.atlas._meta, generatedAt: Math.floor(Date.now() / 1000) - agoSec } });

  // ---------- the parent page plays the GitHub tab ----------
  let seq = 0;
  const waiting = new Map(), listeners = [];
  const ask = (method, msg) => new Promise(resolve => {
    const id = ++seq; waiting.set(id, resolve);
    parent.postMessage({ paDemo: 'ask', id, method, msg }, '*');
    setTimeout(() => { if (waiting.delete(id)) resolve(undefined); }, 8000);
  });
  addEventListener('message', e => {
    if (e.source !== parent || !e.data) return;
    const d = e.data;
    if (d.paDemo === 'reply' && waiting.has(d.id)) { const r = waiting.get(d.id); waiting.delete(d.id); r(d.value); }
    if (d.paDemo === 'event') for (const l of listeners) try { l(d.msg, { tab: { id: TAB } }, () => {}); } catch {}
  });

  // ---------- the AI helper: prepared answers, with a short pretend run ----------
  const STEPS = ['Reading the diff (' + D.diff.match(/^diff --git /gm).length + ' files)', 'Cloning acme/shop at 4f9c2e1 (read-only)', 'Reading src/payments/chargeService.ts', 'Following calls into idempotencyStore.ts and retry.ts', 'Grouping the changes into main ideas', 'Ordering files and writing checks', 'Checking risks'];
  function claudePort() {
    const msgL = [], discL = [], timers = new Map();
    const emit = m => setTimeout(() => msgL.forEach(l => l(m)), 0);
    const run = ({ id, kind, payload }) => {
      const steps = kind === 'atlas' || kind === 'update' ? STEPS : kind === 'explain' ? ['Reading ' + (payload.focus || 'the file'), 'Writing the answer'] : ['Reading the changed code', 'Drawing the ' + (kind === 'flow' ? 'data flow' : 'sequence')];
      const per = kind === 'atlas' || kind === 'update' ? 900 : 700;
      const list = [];
      steps.forEach((t, i) => list.push(setTimeout(() => emit({ type: 'progress', id, text: t }), 200 + i * per)));
      list.push(setTimeout(() => {
        timers.delete(id);
        let data;
        if (kind === 'flow') data = D.flow;
        else if (kind === 'seq') data = D.seq;
        else if (kind === 'explain') {
          const base = D.explains[payload.focus] || '**What it does now**: a supporting change in this sample PR.';
          data = { text: (payload.question ? '_In this demo the answers are written in advance. With PR Atlas installed, your AI reads the repo and answers your own question._\n\n' : '') + base };
        } else data = { ...guide(0), _meta: { ...D.atlas._meta, generatedAt: Math.floor(Date.now() / 1000), seconds: Math.round(steps.length * per / 1000) } };
        emit({ type: 'result', id, data, meta: { seconds: Math.round(steps.length * per / 1000), demo: true } });
      }, 300 + steps.length * per));
      timers.set(id, list);
    };
    return {
      name: 'claude',
      onMessage: { addListener: f => msgL.push(f), removeListener() {} },
      onDisconnect: { addListener: f => discL.push(f), removeListener() {} },
      disconnect() {},
      postMessage(m) {
        if (m.type === 'status') emit({ type: 'status', ok: true, version: '2.1 (Claude Code)', agents: { claude: '2.1' }, host: VERSION, gh: false });
        else if (m.type === 'run') run(m);
        else if (m.type === 'cancel') { (timers.get(m.id) || []).forEach(clearTimeout); timers.delete(m.id); }
        else emit({ type: 'reply', id: m.id, ok: false, error: 'This needs PR Atlas installed. The live demo has no AI or GitHub connection.' });
      }
    };
  }
  const quietPort = name => ({ name, onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} });

  const evt = { addListener() {}, removeListener() {} };
  window.chrome = {
    runtime: {
      id: 'pr-atlas-demo',
      getURL: p => new URL(p, BASE).href,
      getManifest: () => ({ version: VERSION, update_url: 'https://clients2.google.com/service/update2/crx' }), // counts as a store install: no update checks
      reload() {},
      connect: ({ name } = {}) => name === 'claude' ? claudePort() : quietPort(name),
      onMessage: { addListener: f => listeners.push(f), removeListener() {} },
      async sendMessage(msg) {
        if (msg?.type === 'diff') return { diff: D.diff };
        if (msg?.type === 'expand') return ask('expand', msg);
        if (msg?.type === 'gitlab-list') return { ok: true, origins: [] };
        return undefined;
      }
    },
    tabs: {
      async get(id) { if (id !== TAB) throw new Error('No tab'); return { id: TAB, url: D.url, title: D.title + ' by ' + D.author + ' · Pull Request #142 · acme/shop' }; },
      onUpdated: evt,
      async sendMessage(id, msg) { return ask('tab', msg); },
      async update() { return {}; }
    },
    sidePanel: { async setOptions() {}, async open() {} },
    permissions: { async request() { return false; }, async contains() { return false; } },
    storage: { local: area('local'), session: area('session'), onChanged: evt }
  };
})();

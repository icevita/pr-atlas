// Windows CI: real Chrome for Testing + the unpacked extension + the installed helper, over native messaging.
// Usage: node e2e.mjs <chrome.exe> <extension folder> <user data dir>
import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('playwright');
const [chrome, ext, data] = process.argv.slice(2);
const fail = m => { console.error('FAIL: ' + m); process.exitCode = 1; };
const ctx = await chromium.launchPersistentContext(data, { executablePath: chrome, headless: false,
  args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'] });
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 30000 });
console.log('extension:', sw.url());
const talk = (script) => sw.evaluate(async (script) => {
  const port = chrome.runtime.connectNative('com.pratlas.claude'), msgs = [];
  return await new Promise(res => {
    port.onDisconnect.addListener(() => res({ msgs, disconnected: chrome.runtime.lastError?.message || 'disconnected' }));
    port.onMessage.addListener(m => {
      msgs.push(m);
      const step = script.find(s => s.on === m.type && (!s.text || String(m.text || '').includes(s.text)));
      if (step?.send) port.postMessage(step.send);
      if (step?.done) res({ msgs });
    });
    port.postMessage({ type: 'ping' });
    setTimeout(() => res({ msgs, timeout: true }), 150000);
  });
}, script);
const diff = 'diff --git a/src/app.js b/src/app.js\n--- a/src/app.js\n+++ b/src/app.js\n@@ -1 +1 @@\n-a\n+b\n' +
             'diff --git a/docs/ünï cødé.md b/docs/ünï cødé.md\n--- a/docs/ünï cødé.md\n+++ b/docs/ünï cødé.md\n@@ -1 +1 @@\n-x\n+y ✓\n';
const files = [{ path: 'src/app.js', status: 'modified', add: 1, del: 1, role: 'source' }, { path: 'docs/ünï cødé.md', status: 'modified', add: 1, del: 1, role: 'docs' }];
const pr = { kind: 'github', owner: 'icevita', repo: 'pr-atlas', number: 999999, title: 'ci' };

// 1. ping + a full analysis
let r = await talk([{ on: 'pong', send: { type: 'run', id: 'j1', kind: 'atlas', payload: { diff, files, pr, noCache: true } } }, { on: 'result', done: true }, { on: 'error', done: true }]);
for (const m of r.msgs) console.log(JSON.stringify(m).slice(0, 400));
const pong = r.msgs.find(m => m.type === 'pong'), res = r.msgs.find(m => m.type === 'result');
if (!pong || pong.agents?.claude !== '9.9.9') fail('no pong with the fake claude');
if (!res) fail('no result: ' + JSON.stringify(r.msgs.at(-1)) + (r.disconnected ? ' / ' + r.disconnected : '') + (r.timeout ? ' / timeout' : ''));
else {
  if (!String(res.data.summary).includes('ünïcødé ✓')) fail('summary lost its unicode: ' + res.data.summary);
  const paths = res.data.ideas.flatMap(i => i.files.map(f => f.path)).concat(res.data.skim.flatMap(g => g.paths || []));
  if (!paths.includes('docs/ünï cødé.md')) fail('unicode file path missing: ' + paths);
}

// 2. cancel a slow run: the worker and the AI process must die
const slowFiles = [{ path: 'SLOW.txt', status: 'added', add: 1, del: 0, role: 'source' }];
const slowDiff = 'diff --git a/SLOW.txt b/SLOW.txt\nnew file mode 100644\n--- /dev/null\n+++ b/SLOW.txt\n@@ -0,0 +1 @@\n+slow\n';
r = await talk([{ on: 'pong', send: { type: 'run', id: 'j2', kind: 'atlas', payload: { diff: slowDiff, files: slowFiles, pr, noCache: true } } },
                { on: 'progress', text: 'Claude Code started', send: { type: 'cancel', id: 'j2' }, done: true }]);
for (const m of r.msgs) console.log(JSON.stringify(m).slice(0, 300));
if (!r.msgs.some(m => String(m.text || '').includes('Claude Code started'))) fail('slow run never started');
await new Promise(res => setTimeout(res, 5000));
await ctx.close();

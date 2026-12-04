// Stand-in for the Claude Code CLI in the Windows CI job: answers like `claude -p --output-format stream-json`.
// Installed behind an npm-style claude.cmd shim, so the helper's shim handling runs for real.
const fs = require('fs'), os = require('os'), path = require('path');
const argv = process.argv.slice(2);
if (argv.includes('--version')) { console.log('9.9.9 (Claude Code)'); process.exit(0); }
if (argv.includes('--help')) { console.log('--setting-sources --settings --tools --add-dir --strict-mcp-config --no-session-persistence --effort'); process.exit(0); }
const log = path.join(os.homedir(), 'fake-claude-calls.jsonl');
const prompt = fs.readFileSync(0, 'utf8');
fs.appendFileSync(log, JSON.stringify({ argv, cwd: process.cwd(), pid: process.pid, slow: prompt.includes('SLOW.txt') }) + '\n');
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
out({ type: 'system', subtype: 'init', model: 'fake' });
const paths = [...prompt.matchAll(/^#\d+  (.+?)  \[/gm)].map(m => m[1]);  // paths may contain spaces
const finish = () => {
  const atlas = { summary: 'Fake summary ünïcødé ✓', ideas: [{ id: 'i1', title: 'Idea', what: 'W', files: paths.map(p => ({ path: p, summary: 's', check: 'c' })) }], skim: [], edges: [], risks: [] };
  out({ type: 'result', subtype: 'success', result: JSON.stringify(atlas), total_cost_usd: 0, num_turns: 1, usage: {} });
};
if (prompt.includes('SLOW.txt')) {  // the cancel test: stay busy until killed
  fs.writeFileSync(path.join(os.homedir(), 'fake-claude-slow.pid'), String(process.pid));
  setTimeout(finish, 120000);
} else finish();

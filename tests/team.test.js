// Team guides (src/team.js): which PR comments to trust, reading the guide out of a comment, and checking it.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), { execFileSync } = require('child_process');
const SRC = process.env.PA_SRC || path.join(__dirname, '..', 'src');
const Team = require(path.join(SRC, 'team.js'));
const HOST = path.join(__dirname, '..', 'host', 'pr_atlas_host.py');

const FILES = ['src/a.js', 'src/b.js', 'src/c.js', 'package-lock.json'];
const GROUPS = [{ id: 'g1', title: 'Generated', note: '', paths: ['package-lock.json'] }];
const ATLAS = { summary: 'S', ideas: [{ id: 'i1', title: 'T', what: 'W', files: [{ path: 'src/a.js', summary: 'x', check: 'y', spots: [{ line: 3, end: 5, note: 'n' }] }], also: ['src/b.js'] }],
  skim: [], edges: [], risks: [{ path: 'src/a.js', line: 3, severity: 'high', note: 'careful' }], _meta: { head: 'abcdef1', generatedAt: 1764000000, ci: true, agent: 'claude' } };

// the comment exactly as the helper / CI writes it (Python), so the two sides stay compatible
function body(data, ci) {
  const py = `import importlib.util,json,sys
s=importlib.util.spec_from_file_location("h",sys.argv[1]);h=importlib.util.module_from_spec(s);s.loader.exec_module(h)
d=json.loads(sys.stdin.read());print(h.share_body(d["p"],ci=d["ci"]),end="")`;
  return execFileSync('python3', ['-I', '-c', py, HOST], { input: JSON.stringify({ p: data, ci: ci || null }) }).toString();
}
const fps = { 'src/a.js': '1', 'src/b.js': '2', 'src/c.js': '3', 'package-lock.json': '4' };

test('reads a guide written by the Python side', async () => {
  const b = body({ atlas: ATLAS, diffKey: 'K', fps }, { agent: 'Claude Code' });
  assert.ok(Team.isCI(b));
  const d = await Team.readData(b);
  assert.equal(d.diffKey, 'K');
  assert.equal(d.ci.agent, 'Claude Code');
  assert.equal(d.atlas.ideas[0].title, 'T');
  assert.equal(await Team.readData('no guide here'), null);
});

test('trust: team members, the repo’s own CI bot, GitLab token bots and members only', () => {
  const ci = body({ atlas: ATLAS, diffKey: 'K', fps }, { agent: 'Claude Code' }), share = body({ atlas: ATLAS, diffKey: 'K', fps });
  assert.ok(Team.trusted({ login: 'alice', assoc: 'MEMBER', body: share }));
  assert.ok(Team.trusted({ login: 'github-actions[bot]', assoc: 'CONTRIBUTOR', body: ci }));
  assert.ok(!Team.trusted({ login: 'github-actions[bot]', assoc: 'NONE', body: share }), 'the bot counts only for CI guides');
  assert.ok(!Team.trusted({ login: 'mallory', assoc: 'NONE', body: ci }), 'an outsider pasting a CI comment is ignored');
  assert.ok(!Team.trusted({ login: 'mallory', assoc: 'CONTRIBUTOR', body: share }));
  assert.ok(!Team.trusted({ login: 'evil[bot]', assoc: 'NONE', body: ci }));
  assert.ok(Team.trusted({ login: 'project_123_bot_ab12', level: 20, body: ci }, 'gitlab'));
  assert.ok(Team.trusted({ login: 'dev', level: 30, body: ci }, 'gitlab'));
  assert.ok(!Team.trusted({ login: 'project_123_bot_ab12', level: 0, body: ci }, 'gitlab'), 'a bot-looking name that is not a member');
  assert.ok(!Team.trusted({ login: 'dev', level: 20, body: ci }, 'gitlab'));
  assert.ok(!Team.trusted({ login: 'project_123_bot', body: share }, 'gitlab'), 'GitLab: CI guides only');
});

test('sanitize: known fields and paths only, every file placed once', () => {
  const evil = JSON.parse(JSON.stringify(ATLAS));
  evil.secret = 'x'; evil.ideas[0].hidden = 'y'; evil.ideas[0].files.push({ path: '../../etc/passwd' }, { path: 'src/a.js', summary: 'dup' });
  evil._meta.head = '<script>'; evil._meta.usage = { usd: 1 };
  const a = Team.sanitize(evil, FILES, GROUPS);
  const blob = JSON.stringify(a);
  for (const k of ['secret', 'hidden', 'passwd', '<script>', 'usage']) assert.ok(!blob.includes(k), k);
  const placed = a.ideas.flatMap(i => i.files.map(f => f.path).concat(i.also.map(x => x.path))).concat(a.skim.flatMap(g => g.paths));
  assert.deepEqual(placed.slice().sort(), FILES.slice().sort());
  assert.equal(a.skim.find(g => g.title === 'Generated').paths[0], 'package-lock.json');
  assert.equal(a.risks[0].severity, 'high');
  assert.equal(a._meta.ci, true);
  assert.equal(Team.sanitize({ ideas: [{ files: [{ path: 'nope.js' }] }] }, FILES, GROUPS), null);
});

test('pick: this version first (same key or same per-file fingerprints), author shares only as a fallback', async () => {
  const ci = body({ atlas: ATLAS, diffKey: 'OLD-KEY', fps }, { agent: 'Claude Code' });
  const opts = { key: 'NEW-KEY', fps, files: FILES, groups: GROUPS, prAuthor: 'bob' };
  let f = await Team.pick([{ login: 'github-actions[bot]', assoc: 'NONE', body: ci, url: 'u' }], opts);
  assert.ok(f.match, 'git diff and .diff can differ in headers: equal file fingerprints still match');
  assert.equal(f.shared.ci, 'Claude Code');
  assert.equal(f.shared.byAuthor, false);
  f = await Team.pick([{ login: 'github-actions[bot]', assoc: 'NONE', body: ci }], { ...opts, fps: { ...fps, 'src/a.js': 'changed' } });
  assert.ok(!f.match, 'a changed file: an earlier version');
  const byBob = body({ atlas: { ...ATLAS, _meta: { generatedAt: 1765000000 } }, diffKey: 'NEW-KEY', fps });
  f = await Team.pick([{ login: 'bob', assoc: 'OWNER', body: byBob }, { login: 'github-actions[bot]', body: ci }], opts);
  assert.equal(f.shared.ci, 'Claude Code', 'a matching CI guide wins over the author’s own');
  const fakeCI = body({ atlas: ATLAS, diffKey: 'NEW-KEY', fps }, { agent: 'Claude Code' });
  f = await Team.pick([{ login: 'bob', assoc: 'OWNER', body: fakeCI }], opts);
  assert.equal(f.shared.ci, null, 'the author pasting the CI marker is still the author');
  assert.equal(f.shared.byAuthor, true);
  f = await Team.pick([{ login: 'dev', level: 30, body: fakeCI }], { ...opts, kind: 'gitlab', prAuthor: null });
  assert.equal(f.shared.byAuthor, true, 'GitLab: a member’s note is not CI, ask first');
  f = await Team.pick([{ login: 'project_9_bot_ab', level: 20, body: fakeCI }], { ...opts, kind: 'gitlab' });
  assert.equal(f.shared.ci, 'Claude Code');
  f = await Team.pick([{ login: 'bob', assoc: 'OWNER', body: byBob }], { ...opts, prAuthor: null });
  assert.equal(f.shared.byAuthor, true, 'unknown PR author: ask first');
});

test('sanitize: before/after kept as a pair of short strings', () => {
  const a = JSON.parse(JSON.stringify(ATLAS));
  a.ideas[0].before = 'answered 500'; a.ideas[0].after = 'answers 404';
  assert.deepEqual([Team.sanitize(a, FILES, GROUPS).ideas[0].before, Team.sanitize(a, FILES, GROUPS).ideas[0].after], ['answered 500', 'answers 404']);
  a.ideas[0].after = { x: 1 };
  assert.ok(!('before' in Team.sanitize(a, FILES, GROUPS).ideas[0]));
});

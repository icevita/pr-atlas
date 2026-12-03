// Which pull request / merge request a URL points at (src/github.js), and where its diff and files live.
const test = require('node:test');
const assert = require('node:assert');
const G = require('../src/github.js');

test('GitHub pull requests keep their old keys', () => {
  const pr = G.currentPR('https://github.com/acme/widgets/pull/7/files');
  assert.deepStrictEqual([pr.kind, pr.key, pr.root], ['github', 'acme/widgets#7', 'https://github.com/acme/widgets/pull/7']);
  assert.strictEqual(G.filesUrl(pr), 'https://github.com/acme/widgets/pull/7/files');
  assert.strictEqual(G.diffUrls(pr).length, 2);
  assert.ok(G.isFilesPage(pr, '/acme/widgets/pull/7/changes'));
});

test('GitLab merge requests, with subgroups and self-hosted servers', () => {
  const pr = G.currentPR('https://gitlab.com/group/sub/app/-/merge_requests/12/diffs?file_path=x#abc');
  assert.deepStrictEqual([pr.kind, pr.host, pr.owner, pr.repo, pr.number], ['gitlab', 'gitlab.com', 'group/sub', 'app', 12]);
  assert.strictEqual(pr.key, 'gl:group/sub/app!12');
  assert.deepStrictEqual(G.diffUrls(pr), ['https://gitlab.com/group/sub/app/-/merge_requests/12.diff']);
  assert.strictEqual(G.filesUrl(pr), 'https://gitlab.com/group/sub/app/-/merge_requests/12/diffs');
  assert.ok(G.isFilesPage(pr, '/group/sub/app/-/merge_requests/12/diffs'));
  assert.ok(!G.isFilesPage(pr, '/group/sub/app/-/merge_requests/12'));
  assert.strictEqual(G.site(pr), 'GitLab');
  const own = G.currentPR('https://git.corp.io:8443/team/app/-/merge_requests/3');
  assert.strictEqual(own.key, 'git.corp.io:8443:gl:team/app!3');
});

test('not a PR', () => {
  for (const u of ['https://github.com/acme/widgets', 'http://gitlab.com/g/p/-/merge_requests/1', 'https://gitlab.com/p/-/merge_requests/1',
    'https://gitlab.com/g/p/-/issues/1', 'notaurl']) assert.strictEqual(G.currentPR(u), null, u);
});

test('file anchors: sha256 on GitHub, sha1 on GitLab', async () => {
  const path = 'internal/commands/govern/audit/sync/sync_all_test.go';
  assert.strictEqual(await G.fragment(path, G.currentPR('https://gitlab.com/gitlab-org/cli/-/merge_requests/4632')), '8a4b7ce798c04a3a99d03f3702c971e71b5d52f0');
  assert.match(await G.fragment(path, G.currentPR('https://github.com/a/b/pull/1')), /^diff-[0-9a-f]{64}$/);
});

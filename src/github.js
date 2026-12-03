'use strict';
/* Code-host basics shared by the page script, the background and the side panel: which pull request (GitHub) or
 * merge request (GitLab: gitlab.com or a self-hosted server you added) a URL points at, the diff download,
 * the address of the files page and the anchor of each file's diff. Named GitHub for history; covers both. */
var GitHub = (() => {
  // GitLab project paths may have subgroups (group/sub/project) and a relative URL root on self-hosted servers
  const GL = /^\/(.+?)\/-\/merge_requests\/(\d+)(?:\/|$)/;
  const GH = /^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/;
  function currentPR(href = (typeof location !== 'undefined' ? location.href : '')) {
    try {
      const u = new URL(href);
      if (u.protocol !== 'https:') return null;
      if (u.origin === 'https://github.com') {
        const m = GH.exec(u.pathname);
        if (!m) return null;
        return { kind: 'github', host: 'github.com', owner: m[1], repo: m[2], number: +m[3], root: u.origin + '/' + m[1] + '/' + m[2] + '/pull/' + m[3], key: m[1] + '/' + m[2] + '#' + m[3] };
      }
      const m = GL.exec(u.pathname);
      if (!m) return null;
      const path = m[1].split('/').filter(Boolean);
      if (path.length < 2 || path.some(s => !/^[\w.-]+$/.test(s) || s === '.' || s === '..')) return null;
      const repo = path[path.length - 1], owner = path.slice(0, -1).join('/');
      return { kind: 'gitlab', host: u.host, owner, repo, project: path.join('/'), number: +m[2], root: u.origin + '/' + path.join('/') + '/-/merge_requests/' + m[2],
        key: (u.host === 'gitlab.com' ? '' : u.host + ':') + 'gl:' + path.join('/') + '!' + m[2] };
    } catch { return null; }
  }
  const site = pr => (pr && pr.kind === 'gitlab') ? 'GitLab' : 'GitHub';
  const filesUrl = pr => pr.root + (pr.kind === 'gitlab' ? '/diffs' : '/files');
  const isFilesPage = (pr, pathname) => {
    const base = new URL(pr.root).pathname;
    return pr.kind === 'gitlab' ? pathname === base + '/diffs' : pathname === base + '/files' || pathname === base + '/changes';
  };
  // where the background downloads the diff from (GitHub's .diff can redirect to a second domain)
  const diffUrls = pr => pr.kind === 'gitlab' ? [pr.root + '.diff']
    : ['https://github.com/' + pr.owner + '/' + pr.repo + '/pull/' + pr.number + '.diff', 'https://patch-diff.githubusercontent.com/raw/' + pr.owner + '/' + pr.repo + '/pull/' + pr.number + '.diff'];

  // the background downloads it: GitHub redirects .diff to another domain, which pages can't read
  async function fetchDiff(pr) {
    const res = await chrome.runtime.sendMessage({ type: 'diff', pr: { kind: pr.kind, owner: pr.owner, repo: pr.repo, number: pr.number, root: pr.root } });
    if (!res || res.error) { const e = new Error(res?.error || 'Could not download the diff.'); e.status = res?.status || 0; e.retry = !!res?.retry; throw e; }
    return res.diff;
  }

  // GitHub names each file's diff 'diff-<sha256(path)>', GitLab '<sha1(path)>'
  const frags = new Map();
  async function fragment(path, pr = currentPR()) {
    const gl = pr && pr.kind === 'gitlab', k = (gl ? 'gl:' : '') + path;
    let f = frags.get(k); if (f) return f;
    const hash = await crypto.subtle.digest(gl ? 'SHA-1' : 'SHA-256', new TextEncoder().encode(path));
    f = (gl ? '' : 'diff-') + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    frags.set(k, f); return f;
  }

  return { currentPR, fetchDiff, fragment, site, filesUrl, isFilesPage, diffUrls };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = GitHub;

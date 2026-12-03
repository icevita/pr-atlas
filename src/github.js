'use strict';
/* GitHub basics shared by the page script and the side panel: which PR a URL points at, the diff download, file anchors. */
var GitHub = (() => {
  function currentPR(href = location.href) {
    try {
      const u = new URL(href);
      if (u.origin !== 'https://github.com') return null;
      const m = /^\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/.exec(u.pathname);
      if (!m) return null;
      return { owner: m[1], repo: m[2], number: +m[3], root: u.origin + '/' + m[1] + '/' + m[2] + '/pull/' + m[3], key: m[1] + '/' + m[2] + '#' + m[3] };
    } catch { return null; }
  }

  // the background downloads it: GitHub redirects .diff to another domain, which pages can't read
  async function fetchDiff(pr) {
    const res = await chrome.runtime.sendMessage({ type: 'diff', owner: pr.owner, repo: pr.repo, number: pr.number });
    if (!res || res.error) { const e = new Error(res?.error || 'Could not download the diff.'); e.status = res?.status || 0; e.retry = !!res?.retry; throw e; }
    return res.diff;
  }

  // GitHub names each file's diff 'diff-<sha256(path)>'
  const frags = new Map();
  async function fragment(path) {
    let f = frags.get(path); if (f) return f;
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path));
    f = 'diff-' + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
    frags.set(path, f); return f;
  }

  return { currentPR, fetchDiff, fragment };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = GitHub;

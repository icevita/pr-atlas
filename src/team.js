'use strict';
/* Team guides: a guide posted on the PR as a comment, by a teammate's "Share with team" or by PR Atlas for Teams
 * (CI). Reading one needs no AI and no helper, so it works on any computer. The comments come from the page script
 * (content.js, same origin, with the user's own login); this file decides which ones to trust and checks the guide
 * the same way the helper checks an AI's answer (host/pr_atlas_host.py validate()). Pure, also run by the tests. */
var Team = (() => {
  const DATA_RE = /<!-- pr-atlas-data:v1\r?\n([A-Za-z0-9+/=\r\n]+?)\r?\n-->\s*$/;
  const CI_MARK = '<!-- pr-atlas-ci:v1 -->';
  const TRUSTED = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
  const CI_BOTS = new Set(['github-actions[bot]', 'github-actions']); // only the repository's own workflows post as this bot (REST / GraphQL spelling)
  const GL_BOT = /^(project|group)_\d+_bot(\d*|_[0-9a-f]+)$/; // GitLab project and group access tokens

  const hasGuide = body => typeof body === 'string' && body.includes('<!-- pr-atlas-data:v1');
  const isCI = body => typeof body === 'string' && body.includes(CI_MARK);
  // made by CI: the marker alone is not enough, anyone can paste it; the author must be the CI bot or a GitLab token bot
  const byCI = (c, kind) => isCI(c.body) && (kind === 'gitlab' ? GL_BOT.test(c.login || '') : CI_BOTS.has(c.login));
  // c: { login, assoc (GitHub author association), bot, body, level (GitLab: the author's role in the project) }
  function trusted(c, kind = 'github') {
    if (!c || !c.login || !hasGuide(c.body)) return false;
    // GitLab: CI guides only; a token bot must still be a member of the project (Reporter, 20), a person Developer (30) or more
    if (kind === 'gitlab') return isCI(c.body) && ((c.level || 0) >= 30 || (GL_BOT.test(c.login) && (c.level || 0) >= 20));
    return TRUSTED.has(c.assoc) || (CI_BOTS.has(c.login) && isCI(c.body));
  }

  async function gunzip(bytes, limit = 8 * 1024 * 1024) {
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts = []; let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('guide too large'); }
      parts.push(value);
    }
    return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
  }
  // the {v, diffKey, fps, atlas, ci?} object inside a PR Atlas comment, or null
  async function readData(body) {
    const m = DATA_RE.exec(body || '');
    if (!m) return null;
    const bin = atob(m[1].replace(/\s+/g, ''));
    const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
    const d = JSON.parse(await gunzip(bytes));
    return d && typeof d === 'object' ? d : null;
  }

  // ---- the same checks as the helper: known fields only, known paths only, every changed file placed once ----
  const txt = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
  const norm = p => String(p || '').trim().replace(/^\.\//, '');
  const int = v => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };
  function sanitize(atlas, files, groups = []) {
    if (!atlas || typeof atlas !== 'object' || !Array.isArray(atlas.ideas)) return null;
    const paths = files.map(f => typeof f === 'string' ? f : f.path), known = new Set(paths), seen = new Set();
    const gmap = new Map(groups.map(g => [g.id, g]));
    const ideas = [];
    atlas.ideas.forEach((i, k) => {
      if (!i || typeof i !== 'object') return;
      const idea = { id: txt(i.id, 40) || 'i' + (k + 1), title: txt(i.title, 300), what: txt(i.what, 600),
        points: (Array.isArray(i.points) ? i.points : []).filter(p => typeof p === 'string' && p.trim()).slice(0, 5).map(p => p.slice(0, 200)),
        why: txt(i.why, 400), core: i.core !== false, files: [], also: [] };
      if (txt(i.before, 300).trim() && txt(i.after, 300).trim()) { idea.before = txt(i.before, 300); idea.after = txt(i.after, 300); }
      for (const f of Array.isArray(i.files) ? i.files : []) {
        if (!f || typeof f !== 'object') continue;
        const p = norm(f.path); if (!known.has(p) || seen.has(p)) continue;
        seen.add(p);
        const spots = [];
        for (const sp of (Array.isArray(f.spots) ? f.spots : []).slice(0, 4)) {
          const a = int(sp && sp.line), b = int(sp && (sp.end || sp.line));
          if (a > 0) spots.push({ line: a, end: Math.max(a, b || a), note: String((sp && sp.note) || '').slice(0, 200) });
        }
        if (!spots.length && Number.isInteger(f.line)) spots.push({ line: f.line, end: f.line, note: '' });
        idea.files.push({ path: p, role: txt(f.role, 40), gist: txt(f.gist, 80), summary: txt(f.summary, 400), check: txt(f.check, 400), spots });
      }
      for (const x of Array.isArray(i.also) ? i.also : []) {
        const p = norm(x && typeof x === 'object' ? x.path : x); if (!known.has(p) || seen.has(p)) continue;
        seen.add(p); idea.also.push({ path: p, summary: String((x && typeof x === 'object' && x.summary) || '').slice(0, 300) });
      }
      if (idea.files.length || idea.also.length) ideas.push(idea);
    });
    if (!ideas.length) return null;
    const skim = [];
    for (const g of Array.isArray(atlas.skim) ? atlas.skim : []) {
      if (!g || typeof g !== 'object') continue;
      const gid = String(g.group || '').trim(), grp = gmap.get(gid);
      let ps = (Array.isArray(g.paths) ? g.paths : []).concat(grp ? grp.paths : []).map(norm);
      ps = [...new Set(ps)].filter(p => known.has(p) && !seen.has(p));
      ps.forEach(p => seen.add(p));
      if (ps.length) skim.push({ title: String(g.title || (grp && grp.title) || 'Low-risk changes').slice(0, 200), note: String(g.note || (grp && grp.note) || '').slice(0, 400), paths: ps });
    }
    for (const g of groups) {
      const ps = (g.paths || []).filter(p => known.has(p) && !seen.has(p)); ps.forEach(p => seen.add(p));
      if (ps.length) skim.push({ title: g.title || 'Mechanical changes', note: g.note || '', paths: ps });
    }
    const rest = paths.filter(p => !seen.has(p));
    if (rest.length) skim.push({ title: 'Other changes', note: 'Unclassified by the guide. Check these files individually.', paths: rest });
    const edges = (Array.isArray(atlas.edges) ? atlas.edges : []).filter(e => e && typeof e === 'object').slice(0, 40).map(e => {
      const o = { from: txt(e.from, 400), to: txt(e.to, 400), label: txt(e.label, 120), why: txt(e.why, 300) };
      if (typeof e.kind === 'string') o.kind = txt(e.kind, 20);
      if (typeof e.new === 'boolean') o.new = e.new;
      return o;
    });
    const per = {}, risks = [];
    for (const r of Array.isArray(atlas.risks) ? atlas.risks : []) {
      if (!r || typeof r !== 'object') continue;
      const p = norm(r.path), note = String(r.note || '').trim();
      if (!known.has(p) || !note || (per[p] || 0) >= 2) continue;
      per[p] = (per[p] || 0) + 1;
      risks.push({ path: p, line: int(r.line), severity: String(r.severity || '').toLowerCase() === 'high' ? 'high' : 'medium', note: note.slice(0, 400) });
    }
    risks.sort((a, b) => (a.severity === 'high' ? 0 : 1) - (b.severity === 'high' ? 0 : 1));
    const out = { summary: txt(atlas.summary, 1200), ideas, skim, edges, risks: risks.slice(0, 6) };
    const m = atlas._meta && typeof atlas._meta === 'object' ? atlas._meta : null;
    if (m) {
      const meta = {};
      if (typeof m.head === 'string' && /^[0-9a-f]{7,64}$/i.test(m.head)) meta.head = m.head;
      for (const k of ['generatedAt', 'prompt', 'seconds']) if (Number.isFinite(m[k])) meta[k] = m[k];
      if (typeof m.repo === 'boolean') meta.repo = m.repo;
      if (typeof m.agent === 'string' && /^(claude|codex|copilot)$/.test(m.agent)) meta.agent = m.agent;
      if (m.ci === true) meta.ci = true;
      out._meta = meta;
    }
    return out;
  }

  // Of the trusted comments, the guide for this version of the PR, else the newest one (for an earlier version).
  // match: same whole-diff fingerprint, or every file's fingerprint equal (CI diffs with git, the browser downloads .diff)
  async function pick(comments, { key, fps, files, groups, kind = 'github', prAuthor = null }) {
    const sameFiles = o => { if (!o || !fps) return false; const a = Object.keys(o), b = Object.keys(fps); return a.length > 0 && a.length === b.length && a.every(p => o[p] === fps[p]); };
    const all = [];
    for (const c of comments) {
      if (!trusted(c, kind)) continue;
      let d; try { d = await readData(c.body); } catch { continue; }
      if (!d) continue;
      const atlas = sanitize(d.atlas, files, groups); if (!atlas) continue;
      const ci = byCI(c, kind), gen = atlas._meta && atlas._meta.generatedAt;
      // the PR's author may share a guide too, but the panel asks first (they wrote the code); unknown author: ask
      const shared = { by: c.login, url: c.url || null, at: gen ? new Date(gen * 1000).toISOString() : (c.at || null),
        byAuthor: !ci && (prAuthor == null || prAuthor === c.login),
        ci: ci ? (d.ci && typeof d.ci.agent === 'string' ? d.ci.agent.slice(0, 40) : 'AI') : null };
      all.push({ atlas, fps: d.fps && typeof d.fps === 'object' ? d.fps : {}, match: (!!key && d.diffKey === key) || sameFiles(d.fps), shared });
    }
    all.sort((a, b) => String(b.shared.at || '').localeCompare(String(a.shared.at || '')));
    return all.find(f => f.match && !f.shared.byAuthor) || all.find(f => f.match) || all[0] || null;
  }

  return { trusted, readData, sanitize, pick, isCI, byCI, hasGuide, CI_MARK };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Team;

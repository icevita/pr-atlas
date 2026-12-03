// Claude's text in the UI: `code` spans, **bold**, and path:line references that jump GitHub's diff there.
import { S } from './state.js';
import { h } from './dom.js';
import { jumpLines, openInDiff } from './nav.js';
export function renderMarkdown(text, node) {
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const inline = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(?<![\w/])((?:[\w.-]+\/)*[\w.-]+\.\w+):(\d+)/g, '<a href="#" data-path="$1" data-line="$2">$1:$2</a>');
  const out = [];
  let list = null, code = null;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('```')) { if (code) { out.push(h('pre', {}, code.join('\n'))); code = null; } else code = []; continue; }
    if (code) { code.push(line); continue; }
    const li = /^\s*[-*]\s+(.*)/.exec(line) || /^\s*\d+\.\s+(.*)/.exec(line);
    if (li) { if (!list) { list = h('ul'); out.push(list); } list.append(h('li', { html: inline(li[1]) })); continue; }
    list = null;
    const hd = /^#{1,4}\s+(.*)/.exec(line);
    if (hd) { out.push(h('h4', { html: inline(hd[1]) })); continue; }
    if (line.trim()) out.push(h('p', { html: inline(line) }));
  }
  if (code) out.push(h('pre', {}, code.join('\n')));
  for (const e of out) for (const a of e.querySelectorAll ? e.querySelectorAll('a[data-path]') : []) {
    a.onclick = ev => { ev.preventDefault(); const target = findNode(a.dataset.path) || node; openInDiff(target.id, 'R' + a.dataset.line); };
  }
  return out;
}
export function findNode(p) {
  const v = S.view; if (!v) return null;
  return v.byPath.get(p) || [...v.nodes.values()].find(n => n.path.endsWith('/' + p) || n.name === p) || null;
}
const REF_RE = /((?:[\w.\-\[\]]+\/)*[\w.\-\[\]]+\.(?:ts|tsx|js|jsx|mjs|py|go|rb|rs|java|kt|cs|php|dart|swift|c|cc|cpp|h|sql|vue|svelte|graphql|proto|prisma)):(\d+)(?:-(\d+))?/g;
export function rich(text, links = true) {
  const out = [];
  const refLink = (label, m) => {
    const node = links && findNode(m[1]);
    if (!node) return null;
    return h('a', { class: 'pa-ref', href: '#', title: 'Show ' + node.path + ' line ' + m[2] + ' in the PR', onclick: e => { e.preventDefault(); e.stopPropagation(); jumpLines(node, +m[2], +(m[3] || m[2])); } }, label);
  };
  for (const part of String(text || '').split(/(`[^`]+`|\*\*[^*]+\*\*)/g)) {
    if (!part) continue;
    if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) { out.push(h('b', {}, ...rich(part.slice(2, -2), links))); continue; }
    if (part.length > 2 && part[0] === '`' && part[part.length - 1] === '`') {
      const inner = part.slice(1, -1);
      const m = new RegExp('^' + REF_RE.source + '$').exec(inner);
      out.push((m && refLink(inner, m)) || h('code', {}, inner));
      continue;
    }
    let last = 0, m; REF_RE.lastIndex = 0;
    while ((m = REF_RE.exec(part))) {
      const a = refLink(m[0], m); if (!a) continue;
      out.push(part.slice(last, m.index), a); last = m.index + m[0].length;
    }
    out.push(part.slice(last));
  }
  return out;
}

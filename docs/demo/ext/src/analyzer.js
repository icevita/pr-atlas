'use strict';
/*
 * PR Atlas static analyzer.
 * Turns a unified git diff into:
 *   - files with kind/role/heuristic summaries
 *   - a dependency graph (who calls/imports/uses whom, and why)
 *   - chapters (independent flows) and a suggested reading order
 * Pure functions, no DOM. Runs in the content script and in Node for tests.
 */
var Analyzer = (() => {
  const base = p => p.split('/').pop();
  const dir = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
  const extOf = p => { const m = /\.([^./]+)$/.exec(p); return m ? m[1].toLowerCase() : ''; };
  const stemOf = p => p.replace(/\.(d\.ts|[^./]+)$/, '');

  // ---------- diff parsing ----------
  function unquote(s, prefixed = true) {
    s = s.replace(/\t.*$/, '').replace(/^\s+/, '').replace(/[\r\n]+$/, '');
    if (s.startsWith('"')) {
      const bytes = [];
      for (const t of (s.slice(1, -1).match(/\\[0-7]{1,3}|\\.|[^\\]+/g) || [])) {
        if (/^\\[0-7]/.test(t)) bytes.push(parseInt(t.slice(1), 8));
        else bytes.push(...new TextEncoder().encode(t.startsWith('\\') ? ({ t: '\t', r: '\r', n: '\n' }[t[1]] || t[1]) : t));
      }
      s = new TextDecoder().decode(new Uint8Array(bytes));
    }
    return prefixed ? s.replace(/^[ab]\//, '') : s;
  }

  // "a/x b/x" is ambiguous when a path contains " b/": for an unrenamed file both halves are the same path
  function gitPaths(s) {
    const half = (s.length - 1) / 2;
    if (s.startsWith('a/') && Number.isInteger(half) && s.slice(half, half + 3) === ' b/' && s.slice(2, half) === s.slice(half + 3)) return [s.slice(2, half), s.slice(2, half)];
    const m = s.match(/^("(?:\\.|[^"])*"|a\/.+?) ("(?:\\.|[^"])*"|b\/.+)$/);
    return m ? [unquote(m[1]), unquote(m[2])] : [null, s];
  }

  function parseDiff(text) {
    const files = [];
    let f = null, h = null, oldNo = 0, newNo = 0, oldLeft = 0, newLeft = 0;
    for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
      if (raw.startsWith('diff --git ')) {
        const [oldPath, path] = gitPaths(raw.slice(11));
        f = { path, oldPath, status: 'modified', hunks: [], add: 0, del: 0, binary: false };
        files.push(f); h = null; continue;
      }
      if (!f) continue;
      const hm = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/.exec(raw);
      if (hm) {
        oldNo = +hm[1]; newNo = +hm[3];
        oldLeft = hm[2] == null ? 1 : +hm[2]; newLeft = hm[4] == null ? 1 : +hm[4];
        h = { oldStart: oldNo, newStart: newNo, header: hm[5].trim(), lines: [] };
        f.hunks.push(h); continue;
      }
      if (h) {
        // some tools strip the leading space of an empty context line: the hunk's counts say it is still inside
        const k = raw === '' && oldLeft > 0 && newLeft > 0 ? ' ' : raw[0];
        if (k === '+') { h.lines.push({ k, o: null, n: newNo++, s: raw.slice(1) }); f.add++; newLeft--; continue; }
        if (k === '-') { h.lines.push({ k, o: oldNo++, n: null, s: raw.slice(1) }); f.del++; oldLeft--; continue; }
        if (k === ' ') { h.lines.push({ k, o: oldNo++, n: newNo++, s: raw.slice(1) }); oldLeft--; newLeft--; continue; }
        if (k === '\\') continue;
        h = null; // a header line of the next file
      }
      if (raw.startsWith('new file mode')) f.status = 'added';
      else if (raw.startsWith('deleted file mode')) f.status = 'deleted';
      else if (raw.startsWith('rename from ')) { f.oldPath = unquote(raw.slice(12), false); f.status = 'renamed'; }
      else if (raw.startsWith('rename to ')) { f.path = unquote(raw.slice(10), false); f.status = 'renamed'; }
      else if (raw.startsWith('Binary files ') || raw === 'GIT binary patch') f.binary = true;
      else if (raw.startsWith('+++ ') && raw !== '+++ /dev/null') f.path = unquote(raw.slice(4));
      else if (raw.startsWith('--- ') && raw !== '--- /dev/null') f.oldPath = unquote(raw.slice(4));
    }
    if (!files.length) throw new Error('No file changes found in this diff.');
    // a file that became a symlink (or the reverse) comes as two entries for one path, deleted then added: one file
    for (let i = files.length - 1; i > 0; i--) {
      const a = files[i - 1], b = files[i];
      if (a.path !== b.path || a.status !== 'deleted' || b.status !== 'added') continue;
      a.status = 'modified'; a.hunks.push(...b.hunks); a.add += b.add; a.del += b.del; a.binary = a.binary || b.binary;
      files.splice(i, 1);
    }
    files.forEach((x, i) => { x.id = 'f' + i; if (x.oldPath === x.path || x.status === 'added') x.oldPath = x.status === 'renamed' ? x.oldPath : null; });
    return files;
  }

  // ---------- classification ----------
  const LANG = {
    js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'js', svelte: 'js', astro: 'js',
    py: 'py', go: 'go', rb: 'rb', rs: 'rs', java: 'jvm', kt: 'jvm', kts: 'jvm', scala: 'jvm', groovy: 'jvm',
    cs: 'cs', swift: 'swift', m: 'objc', mm: 'objc', h: 'c', hpp: 'c', hh: 'c', c: 'c', cc: 'c', cpp: 'c', cxx: 'c',
    php: 'php', dart: 'dart', ex: 'ex', exs: 'ex', lua: 'lua', sql: 'sql', graphql: 'gql', gql: 'gql', proto: 'proto', prisma: 'prisma'
  };
  const langOf = p => LANG[extOf(p)] || '';

  function kindOf(p) {
    const name = base(p), e = extOf(p);
    if (/(^|\/)(dist|build|vendor|node_modules|generated|__generated__|\.next|out)\//.test(p) || /\.(min\.js|map|snap|lock)$/.test(name) ||
        /^(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|go\.sum|Gemfile\.lock|poetry\.lock|Podfile\.lock|composer\.lock|uv\.lock)$/.test(name) ||
        /\.(pb\.go|g\.dart|freezed\.dart|generated\.\w+)$/.test(name)) return 'generated';
    if (/(^|\/)(tests?|__tests__|specs?|e2e|cypress|playwright|testing|fixtures|__mocks__)\//i.test(p) ||
        /([._-](test|spec|e2e|stories))\.[^/]+$/i.test(name) || /^test_.*\.py$/.test(name) || /_test\.(go|py|rb|exs)$/.test(name) || /Tests?\.(java|kt|cs|swift)$/.test(name)) return 'test';
    if (/^(readme|changelog|contributing|license)/i.test(name) || ['md', 'mdx', 'rst', 'txt', 'adoc'].includes(e) || /(^|\/)docs?\//.test(p)) return 'docs';
    if (/(^|\/)migrations?\//i.test(p) || /migration/i.test(name)) return 'migration';
    if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'ico', 'webp', 'woff', 'woff2', 'ttf', 'mp4', 'pdf'].includes(e)) return 'asset';
    if (['css', 'scss', 'sass', 'less', 'styl'].includes(e)) return 'style';
    if (/^(dockerfile|makefile|procfile|justfile|\.env.*|\.gitignore|\.npmrc|\.nvmrc)$/i.test(name) || /^Dockerfile/.test(name) ||
        ['json', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'xml', 'gradle', 'properties', 'plist', 'lock', 'tf', 'hcl', 'env'].includes(e) ||
        /(^|\/)\.(github|circleci|husky|vscode)\//.test(p) || /\.config\.[cm]?[jt]s$/.test(name) || /^(tsconfig|jsconfig|babel|eslint|prettier|jest|vite|webpack|rollup)/.test(name)) return 'config';
    if (langOf(p)) return 'code';
    return 'other';
  }

  function roleOf(p, kind) {
    if (kind !== 'code') return kind;
    const name = base(p).toLowerCase(), low = p.toLowerCase();
    if (/\.d\.ts$/.test(name) || /(^|[._-])(types?|interfaces?|dtos?|models?\.d|contracts?|schemas?|enums?|constants?)\.[a-z]+$/.test(name) || /(^|\/)(types|interfaces|dto|contracts)\//.test(low)) return 'types';
    if (/(controller|router|routes?|handler|endpoint|resolver|gateway|api|views?|cli|command|main|server|app|index\.(page|route))\.[a-z]+$/.test(name) ||
        /(^|\/)(routes|controllers|handlers|api|endpoints|pages|cmd|commands|resolvers)\//.test(low) && !/(^|\/)(components?|lib|utils?)\//.test(low) ||
        /^(main|server|app|cli)\.[a-z]+$/.test(name) || /(^|\/)page\.[jt]sx?$/.test(low) || /(^|\/)route\.[jt]s$/.test(low)) return 'entry';
    if (/\.(tsx|jsx|vue|svelte|astro|swift|dart)$/.test(name) || /(^|\/)(components?|ui|widgets?|screens?|views?)\//.test(low)) return 'ui';
    if (/(repository|repo|store|storage|dao|db|database|model|entity|query|queries|schema|prisma|orm|client|adapter|gateway|cache|redis|s3|queue|publisher|producer|consumer)\.[a-z]+$/.test(name) ||
        /(^|\/)(models|entities|repositories|db|database|store|stores|adapters|clients|infra|infrastructure|persistence|dal)\//.test(low)) return 'data';
    if (/(utils?|helpers?|common|shared|lib|format|parse|constants?)\.[a-z]+$/.test(name) || /(^|\/)(utils?|helpers?|common|shared)\//.test(low)) return 'util';
    return 'logic';
  }

  const ROLE_RANK = { entry: 0, ui: 1, logic: 2, data: 3, types: 4, util: 5, migration: 6, test: 7, style: 8, config: 9, docs: 10, asset: 11, other: 11, generated: 12 };
  const ROLE_LABEL = { entry: 'Entry point', ui: 'UI', logic: 'Logic', data: 'Data', types: 'Types', util: 'Utility', migration: 'Migration', test: 'Test', style: 'Style', config: 'Config', docs: 'Docs', asset: 'Asset', other: 'Other', generated: 'Generated' };
  const EDGE_RANK = { calls: 0, renders: 1, uses: 2, imports: 3, tests: 4 };
  const SUPPORTING = new Set(['config', 'docs', 'asset', 'other', 'generated', 'style']);

  // ---------- source extraction ----------
  // Blanks comments (and Python/Ruby docstrings) with spaces, so offsets and line numbers stay put.
  // Strings are skipped over and kept: import specs live in them, and "src/*.js" must not open a comment.
  const blank = t => t.replace(/[^\n]/g, ' ');
  const COMMENT_TOKENS = {
    hash: /#|"""|'''|["']/g, // py, rb, ex
    php: /\/\/|\/\*|#|["']/g,
    js: /\/\/|\/\*|["'`]|\//g,
    c: /\/\/|\/\*|["'`]/g
  };
  const VALUE_END = /[\w$)\]}'"`]/; // a "/" after one of these divides; anywhere else it starts a regex literal
  function stripComments(src, lang) {
    const re = new RegExp(COMMENT_TOKENS[lang === 'py' || lang === 'rb' || lang === 'ex' ? 'hash' : lang === 'php' || lang === 'js' ? lang : 'c'].source, 'g');
    const n = src.length, out = [];
    let last = 0, m;
    const cut = (from, to) => { out.push(src.slice(last, from), blank(src.slice(from, to))); last = to; re.lastIndex = to; };
    while ((m = re.exec(src))) {
      const t = m[0], i = m.index;
      if (t === '//' || t === '#') { const e = src.indexOf('\n', i); cut(i, e < 0 ? n : e); continue; }
      if (t === '/*' || t.length === 3) { const close = t === '/*' ? '*/' : t, e = src.indexOf(close, i + t.length); cut(i, e < 0 ? n : e + close.length); continue; }
      let j = i + 1;
      if (t === '/') { // JS regex literal such as /'/ or /\/\*/: skip it whole
        let p = i - 1; while (p >= 0 && (src[p] === ' ' || src[p] === '\t')) p--;
        if (p >= 0 && VALUE_END.test(src[p]) && !/(?:^|[^\w$])(?:return|typeof|case|in|of|delete|void)$/.test(src.slice(Math.max(0, p - 7), p + 1))) continue;
        for (let cls = false; j < n && src[j] !== '\n'; j++) {
          const c = src[j];
          if (c === '\\') j++; else if (c === '[') cls = true; else if (c === ']') cls = false; else if (c === '/' && !cls) break;
        }
        if (src[j] === '/') re.lastIndex = j + 1;
        continue;
      }
      while (j < n && src[j] !== t && (t === '`' || src[j] !== '\n')) j += src[j] === '\\' ? 2 : 1;
      re.lastIndex = Math.min(n, j + 1);
    }
    out.push(src.slice(last));
    return out.join('');
  }

  // Each returns [{spec, names[], line}]
  function importsOf(src, lang) {
    const out = [];
    let starts = null; // line start offsets, built on first use
    const lineAt = idx => {
      while (idx < src.length && /\s/.test(src[idx])) idx++; // patterns may begin with (?:^|\n)\s*
      if (!starts) { starts = [0]; for (let i = src.indexOf('\n'); i >= 0; i = src.indexOf('\n', i + 1)) starts.push(i + 1); }
      let lo = 0, hi = starts.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; }
      return lo + 1;
    };
    const push = (spec, names, idx) => { if (spec) out.push({ spec, names: names.filter(Boolean), line: lineAt(idx) }); };
    const names = s => (s || '').replace(/\btype\s+/g, '').split(',').map(x => x.trim().split(/\s+as\s+/).pop().trim()).filter(x => /^[A-Za-z_$][\w$]*$/.test(x));
    let m;
    if (lang === 'js') {
      // The clause is matched as exactly one statement ([default,] {names} | * as ns | name), so a file of
      // `export const …` lines can't send the search scanning ahead for a distant `from`.
      const re = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?((?:[\w$]+\s*,\s*)?(?:\{[^{}]*\}|\*(?:\s+as\s+[\w$]+)?|[\w$]+))\s*from\s*['"]([^'"\n]+)['"]|(?:^|\n)\s*import\s+['"]([^'"\n]+)['"]|require\(\s*['"]([^'"\n]+)['"]\s*\)|import\(\s*['"]([^'"\n]+)['"]\s*\)/g;
      while ((m = re.exec(src))) {
        if (m[2]) {
          const clause = m[1], ns = [];
          const braces = /\{([^}]*)\}/.exec(clause); if (braces) ns.push(...names(braces[1]));
          const def = /^\s*([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause.replace(/\{[^}]*\}/, '')); if (def && def[1] !== 'type') ns.push(def[1]);
          const star = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause); if (star) ns.push(star[1]);
          push(m[2], ns, m.index);
        } else push(m[3] || m[4] || m[5], [], m.index);
      }
    } else if (lang === 'py') {
      const re = /^[ \t]*from\s+([.\w]+)\s+import\s+(?:\(([^)]*)\)|([\w \t,*]+))|^[ \t]*import\s+([\w.]+)(?:\s+as\s+(\w+))?/gm;
      while ((m = re.exec(src))) {
        if (m[1]) push(m[1], names(m[2] || m[3]), m.index);
        else push(m[4], [m[5] || m[4].split('.').pop()], m.index);
      }
    } else if (lang === 'go') {
      const block = /import\s*\(([\s\S]*?)\)/g;
      while ((m = block.exec(src))) for (const q of m[1].matchAll(/(?:(\w+)\s+)?"([^"]+)"/g)) push(q[2], [q[1] || q[2].split('/').pop()], m.index + m[0].indexOf('(') + 1 + q.index);
      const single = /^\s*import\s+(?:(\w+)\s+)?"([^"]+)"/gm;
      while ((m = single.exec(src))) push(m[2], [m[1] || m[2].split('/').pop()], m.index);
    } else if (lang === 'jvm') {
      const re = /^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?\s*;?/gm;
      while ((m = re.exec(src))) push(m[1], [m[1].split('.').pop()], m.index);
    } else if (lang === 'cs') {
      const re = /^\s*using\s+(?:static\s+)?([\w.]+)\s*;/gm;
      while ((m = re.exec(src))) push(m[1], [], m.index);
    } else if (lang === 'rb') {
      const re = /^\s*require(?:_relative)?\s+['"]([^'"]+)['"]/gm;
      while ((m = re.exec(src))) push((m[0].includes('_relative') && !m[1].startsWith('.') ? './' : '') + m[1], [], m.index);
    } else if (lang === 'rs') {
      const re = /^\s*(?:pub\s+)?(?:use\s+(?:crate|super|self)::([\w:]+)|mod\s+(\w+)\s*;)/gm;
      while ((m = re.exec(src))) push(m[1] ? m[1].replace(/::/g, '/') : './' + m[2], [m[1] ? m[1].split('::').pop() : m[2]], m.index);
    } else if (lang === 'c' || lang === 'objc') {
      const re = /^\s*#\s*(?:include|import)\s+"([^"]+)"/gm;
      while ((m = re.exec(src))) push(m[1], [], m.index);
    } else if (lang === 'php') {
      const re = /^\s*use\s+([\w\\]+)(?:\s+as\s+(\w+))?\s*;/gm;
      while ((m = re.exec(src))) push(m[1].replace(/\\/g, '/'), [m[2] || m[1].split('\\').pop()], m.index);
    } else if (lang === 'dart') {
      const re = /^\s*import\s+['"]([^'"]+)['"]/gm;
      while ((m = re.exec(src))) push(m[1].replace(/^package:[^/]+\//, ''), [], m.index);
    } else if (lang === 'swift' || lang === 'ex') {
      // module-level imports don't map to files; rely on symbol matching
    }
    return out;
  }

  const DEF_RES = {
    js: [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
      /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>/, /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function/,
      /^\s*(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/, /^\s*(?:public|private|protected|static|readonly|async|override|\s)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{;]+)?\{\s*$/,
      /^\s*(?:export\s+)?const\s+([A-Z][A-Za-z0-9_$]*)\s*=/],
    py: [/^\s*(?:async\s+)?def\s+(\w+)/, /^\s*class\s+(\w+)/],
    go: [/^\s*func\s+(?:\([^)]*\)\s*)?(\w+)/, /^\s*type\s+(\w+)\s+(?:struct|interface)/],
    rb: [/^\s*def\s+(?:self\.)?(\w+[?!]?)/, /^\s*(?:class|module)\s+([\w:]+)/],
    rs: [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/, /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type)\s+(\w+)/],
    jvm: [/^\s*(?:@\w+\s+)*(?:public|private|protected|internal|open|abstract|final|data|sealed|static|\s)*(?:class|interface|object|enum|record)\s+(\w+)/, /^\s*(?:public|private|protected|static|final|override|suspend|open|\s)*(?:fun\s+)?(?:<[^>]+>\s*)?(?:[\w<>,\[\]?]+\s+)?(\w+)\s*\([^)]*\)\s*(?::\s*[\w<>?]+\s*)?(?:throws[\w\s,]+)?\{?\s*$/],
    cs: [/^\s*(?:public|private|protected|internal|static|sealed|abstract|partial|\s)*(?:class|interface|record|struct|enum)\s+(\w+)/, /^\s*(?:public|private|protected|internal|static|async|override|virtual|\s)+[\w<>,\[\]?]+\s+(\w+)\s*\(/],
    swift: [/^\s*(?:public|private|internal|fileprivate|open|static|final|@\w+|\s)*func\s+(\w+)/, /^\s*(?:public|private|internal|final|\s)*(?:class|struct|enum|protocol|actor)\s+(\w+)/],
    php: [/^\s*(?:public|private|protected|static|\s)*function\s+(\w+)/, /^\s*(?:abstract\s+|final\s+)?class\s+(\w+)/],
    dart: [/^\s*(?:abstract\s+)?class\s+(\w+)/, /^\s*(?:Future<[^>]*>|void|[\w<>?]+)\s+(\w+)\s*\([^)]*\)\s*(?:async\s*)?\{/],
    c: [/^\s*(?:static\s+|inline\s+|extern\s+)*[\w:*&<>\s]+?\b(\w+)\s*\([^;]*\)\s*\{?\s*$/, /^\s*(?:class|struct)\s+(\w+)/],
    ex: [/^\s*defp?\s+(\w+[?!]?)/, /^\s*defmodule\s+([\w.]+)/],
    objc: [/^\s*[-+]\s*\([^)]*\)\s*(\w+)/, /^\s*@(?:interface|implementation)\s+(\w+)/]
  };
  const KEYWORDS = new Set('if for while switch catch return function constructor else elif do try new await async yield typeof sizeof super this self def class import from export default case break continue throw delete void with match when unless'.split(' '));

  function definitionsOf(lines, lang) {
    const res = DEF_RES[lang] || [];
    const defs = [];
    for (const l of lines) {
      if (l.n == null) continue;
      for (const re of res) {
        const m = re.exec(l.s);
        if (m && m[1] && !KEYWORDS.has(m[1]) && m[1].length > 1 && !m[1].startsWith('__')) { defs.push({ name: m[1].split(/::|\./).pop(), line: l.n, changed: l.k === '+' }); break; }
      }
    }
    return defs;
  }

  function hunkContextName(header) {
    // git's hunk header carries the enclosing function/class line
    if (!header) return null;
    for (const res of Object.values(DEF_RES)) for (const re of res) {
      const m = re.exec(header); if (m && m[1] && !KEYWORDS.has(m[1])) return m[1];
    }
    const m = /([A-Za-z_$][\w$]*)\s*\(/.exec(header);
    return m && !KEYWORDS.has(m[1]) ? m[1] : null;
  }

  // ---------- resolution ----------
  const IDX_RE = /\/(index|__init__|mod|main)$/;
  // every path-segment suffix of every key ("a/b/c" -> "a/b/c", "b/c", "c"), keys kept in their original order
  function suffixMap(keys) {
    const m = new Map();
    for (const k of keys) {
      const parts = k.split('/');
      for (let i = 0; i < parts.length; i++) { const t = parts.slice(i).join('/'); if (!m.has(t)) m.set(t, []); m.get(t).push(k); }
    }
    return m;
  }
  function buildIndex(paths) {
    const byStem = new Map(), byDir = new Map();
    for (const p of paths) {
      for (const k of new Set([stemOf(p), stemOf(p).replace(IDX_RE, '')])) { if (!byStem.has(k)) byStem.set(k, []); byStem.get(k).push(p); }
      const d = dir(p); if (!byDir.has(d)) byDir.set(d, []); byDir.get(d).push(p);
    }
    return { byStem, byDir, stemTails: suffixMap(byStem.keys()), dirTails: suffixMap(byDir.keys()) };
  }

  function resolve(fromPath, imp, lang, index) {
    let spec = imp.spec.split('?')[0];
    const pick = list => (list || []).filter(p => p !== fromPath && kindOf(p) !== 'test');
    // relative
    if (spec.startsWith('.') && lang !== 'py' || (lang === 'py' && /^\.+/.test(spec))) {
      let parts = dir(fromPath).split('/').filter(Boolean), rest = spec;
      if (lang === 'py') {
        const dots = /^\.+/.exec(spec)[0].length; rest = spec.slice(dots).replace(/\./g, '/');
        for (let i = 1; i < dots; i++) parts.pop();
      }
      for (const bit of rest.split('/')) { if (bit === '..') parts.pop(); else if (bit && bit !== '.') parts.push(bit); }
      const target = parts.join('/');
      const hits = pick(index.byStem.get(target) || index.byStem.get(stemOf(target)) || index.byStem.get(target.replace(/\.js$/, '')));
      if (hits.length) return hits;
      if (lang === 'py' && imp.names.length) { // from . import module
        const out = []; for (const n of imp.names) out.push(...pick(index.byStem.get((target ? target + '/' : '') + n)));
        if (out.length) return out;
      }
      return [];
    }
    // non-relative: match the spec's trailing segments against known files
    if (lang === 'py' || lang === 'jvm' || lang === 'cs') spec = spec.replace(/\./g, '/');
    spec = spec.replace(/^(@\/|~\/|#\/|\$\/|@app\/|@src\/|src\/)/, '');
    if (lang === 'js' && !/^[@~#$]/.test(imp.spec) && !imp.spec.includes('/')) return []; // bare npm package
    const segs = spec.split('/').filter(Boolean);
    if (lang === 'go') { // a Go import names a package directory
      for (let i = 0; i < segs.length; i++) {
        if (segs.length - i < 2 && segs.length > 1) break;
        for (const d of index.dirTails.get(segs.slice(i).join('/')) || []) { const hit = pick(index.byDir.get(d)).filter(p => langOf(p) === 'go'); if (hit.length) return hit; }
      }
      return [];
    }
    for (let i = 0; i < segs.length; i++) {
      const tail = segs.slice(i).join('/');
      if (segs.length - i === 1 && tail.length < 4 && segs.length > 1) break;
      const uniq = [...new Set((index.stemTails.get(tail) || []).flatMap(s => pick(index.byStem.get(s))))];
      if (uniq.length) return uniq.length <= 3 ? uniq : [];
    }
    return [];
  }

  // ---------- analysis ----------
  // the new side of the diff as rows (hunks separated by a blank row): line i of the extracted code is rows[i]
  function diffRows(file) {
    const rows = [];
    for (const h of file.hunks) { for (const l of h.lines) if (l.k !== '-') rows.push(l); rows.push({ s: '', n: null, k: ' ' }); }
    return rows;
  }

  function analyze(input) {
    const files = parseDiff(input.diff);
    const byPath = new Map(files.map(f => [f.path, f]));
    for (const f of files) {
      f.name = base(f.path); f.dir = dir(f.path); f.lang = langOf(f.path);
      f.kind = kindOf(f.path); f.role = roleOf(f.path, f.kind);
      if (f.binary && f.kind === 'code') f.kind = f.role = 'asset';
      f.touched = [...new Set(f.hunks.map(h => hunkContextName(h.header)).filter(Boolean))];
      const rows = diffRows(f);
      f._rows = rows;
      f._code = f.status === 'deleted' ? '' : stripComments(rows.map(r => r.s).join('\n'), f.lang);
      f._lines = f._code.split('\n');
      f.imports = f.status === 'deleted' || !f.lang ? [] : importsOf(f._code, f.lang);
      for (const imp of f.imports) imp.line = rows[imp.line - 1]?.n ?? null; // code line index -> real line number
      f.defs = f.status === 'deleted'
        ? definitionsOf(f.hunks.flatMap(h => h.lines.filter(l => l.k === '-').map(l => ({ ...l, n: l.o, k: '+' }))), f.lang)
        : definitionsOf(rows, f.lang);
      f.added = f.defs.filter(d => d.changed).map(d => d.name);
    }
    const index = buildIndex(files.filter(f => f.status !== 'deleted').map(f => f.path));

    // edges
    const edgeMap = new Map();
    const addEdge = (from, to, kind, data) => {
      if (from === to) return;
      const key = from.id + '>' + to.id;
      let e = edgeMap.get(key);
      if (!e) { e = { id: 'e' + edgeMap.size, from: from.id, to: to.id, kind, symbols: [], lines: [], uses: [], isNew: false, source: 'static' }; edgeMap.set(key, e); }
      if (EDGE_RANK[kind] < EDGE_RANK[e.kind]) e.kind = kind;
      for (const s of data.symbols || []) if (!e.symbols.some(x => x === s || x.startsWith(s + '.'))) e.symbols.push(s);
      if (data.line && !e.lines.includes(data.line)) e.lines.push(data.line);
      // which symbol is used on which line of the caller: lets the panel link a call site to the step it leads to
      if (data.line) for (const s of data.symbols || []) if (!e.uses.some(u => u.sym === s)) e.uses.push({ sym: s, line: data.line });
      if (data.isNew) e.isNew = true;
    };
    // the patterns for one symbol name, compiled once per analysis (the same names recur across files)
    const patterns = new Map();
    const patternsFor = name => {
      let p = patterns.get(name);
      if (!p) {
        const n = name.replace(/\$/g, '\\$');
        p = {
          call: new RegExp('(?<![\\w$.])' + n + '(?:\\s*\\.\\s*([A-Za-z_$][\\w$]*))?\\s*(?:<[^<>()]*>)?\\s*\\(|new\\s+' + n + '\\b'),
          render: new RegExp('<' + n + '[\\s/>]'),
          ref: new RegExp('(?<![\\w$.\'"])' + n + '(?![\\w$\'"])'),
          // instances: x = new Name(...) / constructor(private x: Name) / x: Name  ->  x.method(
          inst: new RegExp('([A-Za-z_$][\\w$]*)\\s*(?::\\s*[\\w$<>]+\\s*)?=\\s*(?:await\\s+)?new\\s+' + n + '\\b|([A-Za-z_$][\\w$]*)\\??\\s*:\\s*' + n + '\\b(?!\\s*[.(<])', 'g')
        };
        patterns.set(name, p);
      }
      return p;
    };
    const isImportLine = s => /^\s*(import|export\s+\{|export\s+\*|from\s|using\s|#\s*include|require|use\s)/.test(s) || /require\(/.test(s);
    const RENDERS = /\.(tsx|jsx|vue|svelte|astro)$/;
    // where file f first uses an imported name: a changed line if there is one, else the first use
    function firstUse(f, name) {
      const p = patternsFor(name), lines = f._lines;
      const hitAt = (i, member, mode) => { const row = f._rows[i]; return row && row.n != null ? { line: row.n, isNew: row.k === '+', member, mode } : null; };
      if (!f._typed) { f._typed = new Set(); for (const m of f._code.matchAll(/(?:\bnew\s+|:\s*)([A-Za-z_$][\w$]*)/g)) f._typed.add(m[1]); }
      if (f._typed.has(name)) {
        const inst = new Set();
        for (const m of f._code.matchAll(p.inst)) inst.add(m[1] || m[2]);
        if (inst.size) {
          const mRe = new RegExp('(?<![\\w$])(?:this\\.|self\\.|@)?(?:' + [...inst].map(x => x.replace(/\$/g, '\\$')).join('|') + ')\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(');
          let fallback = null;
          for (let i = 0; i < lines.length; i++) {
            const m = mRe.exec(lines[i]), hit = m && hitAt(i, m[1], 'call');
            if (hit && hit.isNew) return hit;
            fallback = fallback || hit;
          }
          if (fallback) return fallback;
        }
      }
      if (!f._isImport) f._isImport = lines.map(isImportLine);
      for (const [mode, re] of RENDERS.test(f.path) ? [['call', p.call], ['render', p.render], ['ref', p.ref]] : [['call', p.call], ['ref', p.ref]]) {
        let fallback = null;
        for (let i = 0; i < lines.length; i++) {
          if (f._isImport[i] || !lines[i].includes(name)) continue;
          const m = re.exec(lines[i]), hit = m && hitAt(i, m[1] || null, mode);
          if (hit && hit.isNew) return hit;
          fallback = fallback || hit;
        }
        if (fallback) return fallback;
      }
      return null;
    }

    for (const f of files) {
      if (f.status === 'deleted') continue;
      const rowByLine = new Map(f._rows.filter(r => r.n != null).map(r => [r.n, r]));
      for (const imp of f.imports) {
        for (const tp of resolve(f.path, imp, f.lang, index)) {
          const t = byPath.get(tp); if (!t) continue;
          const importLineNew = rowByLine.get(imp.line)?.k === '+';
          let called = false;
          for (const name of imp.names) {
            const use = firstUse(f, name);
            if (use) {
              called = true;
              const kind = f.kind === 'test' ? 'tests' : use.mode === 'call' ? 'calls' : use.mode === 'render' ? 'renders' : 'uses';
              addEdge(f, t, kind, { symbols: [use.member ? name + '.' + use.member : name], line: use.line, isNew: use.isNew || importLineNew });
            }
          }
          if (!called) addEdge(f, t, f.kind === 'test' ? 'tests' : 'imports', { symbols: [], line: imp.line, isNew: importLineNew });
        }
      }
    }
    // symbol-level links: changed definitions referenced from other files' changed lines
    const defOwners = new Map();
    for (const f of files) {
      if (f.status === 'deleted' || f.kind === 'test' || SUPPORTING.has(f.kind)) continue;
      for (const d of f.defs) {
        if (d.name.length < 4 || /^(get|set|init|main|test|run|render|handle|index|value|data|props|state|update|create|delete|default|toString|equals)$/i.test(d.name)) continue;
        if (!defOwners.has(d.name)) defOwners.set(d.name, new Set());
        defOwners.get(d.name).add(f);
      }
    }
    const symbolPass = files.length <= 400 && defOwners.size <= 4000; // giant PRs: the imports give the skeleton, symbol links add noise
    for (const f of symbolPass ? files : []) {
      if (f.status === 'deleted' || SUPPORTING.has(f.kind)) continue;
      const addedCode = [], ids = new Set();
      f._lines.forEach((c, i) => { if (f._rows[i]?.k === '+') { addedCode.push([c, f._rows[i].n]); for (const m of c.matchAll(/[A-Za-z_$][\w$]*/g)) ids.add(m[0]); } });
      if (!addedCode.length) continue;
      for (const [name, owners] of defOwners) {
        if (!ids.has(name) || owners.size > 2 || owners.has(f)) continue;
        const re = patternsFor(name).call;
        const hit = addedCode.find(([c]) => re.test(c));
        if (!hit) continue;
        for (const o of owners) {
          if (edgeMap.get(f.id + '>' + o.id)?.symbols.some(x => x === name || x.startsWith(name + '.'))) continue;
          addEdge(f, o, f.kind === 'test' ? 'tests' : 'uses', { symbols: [name], line: hit[1], isNew: true });
        }
      }
    }
    // tests by name convention
    const codeByStem = new Map();
    for (const f of files) if (f.kind !== 'test' && !SUPPORTING.has(f.kind)) {
      const k = base(stemOf(f.path)).toLowerCase(); if (!codeByStem.has(k)) codeByStem.set(k, []); codeByStem.get(k).push(f);
    }
    for (const t of files.filter(f => f.kind === 'test')) {
      const k = base(stemOf(t.path)).toLowerCase().replace(/^test_|[._-](test|spec|e2e|stories)$|_test$|tests?$/g, '');
      for (const f of codeByStem.get(k) || []) if (!edgeMap.has(t.id + '>' + f.id)) addEdge(t, f, 'tests', { symbols: [], line: null, isNew: t.status === 'added' });
    }
    const edges = [...edgeMap.values()];
    const getF = byIdOf(files);
    for (const e of edges) e.why = edgeWhy(e, getF);

    // per-file heuristic summary
    for (const f of files) { f.gist = gistOf(f); f.summary = summarize(f); }

    const plan = readingPlan(files, edges);
    for (const f of files) { const n = neutralEdit(f); if (n) f.neutral = n; }
    const groups = mechanicalGroups(files);
    for (const f of files) { delete f._code; delete f._rows; delete f._lines; delete f._typed; delete f._isImport; }
    // per-file fingerprint of the diff content: tells which files a new commit changed
    for (const f of files) f.fp = fingerprint(f.status + '|' + (f.oldPath || '') + '|' + f.hunks.map(h => h.lines.map(l => l.k + l.s).join('\n')).join('\n@@\n'));
    return {
      files, edges, chapters: plan.chapters, order: plan.order, groups,
      stats: { files: files.length, add: files.reduce((a, f) => a + f.add, 0), del: files.reduce((a, f) => a + f.del, 0) },
      key: fingerprint(input.diff)
    };
  }

  const byIdOf = files => { const m = new Map(files.map(f => [f.id, f])); return id => m.get(id); };

  function edgeWhy(e, get) {
    const a = get(e.from), b = get(e.to);
    const sym = e.symbols.slice(0, 3).map(s => /^[A-Z]/.test(s) && !s.includes('.') ? s : s + '()').join(', ');
    const fresh = e.isNew ? ' (new in this PR)' : '';
    if (e.kind === 'tests') return a.name + ' tests ' + b.name + (sym ? ' via ' + sym : '');
    if (e.kind === 'calls') return a.name + ' calls ' + sym + ' from ' + b.name + fresh;
    if (e.kind === 'renders') return a.name + ' renders ' + e.symbols.slice(0, 3).map(x => '<' + x + '>').join(', ') + ' from ' + b.name + fresh;
    if (e.kind === 'uses') return a.name + ' uses ' + e.symbols.slice(0, 3).join(', ') + ' from ' + b.name + fresh;
    return a.name + ' imports ' + b.name + fresh;
  }

  function summarize(f) {
    const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    const list = xs => xs.slice(0, 3).join(', ') + (xs.length > 3 ? ' +' + (xs.length - 3) : '');
    if (f.binary) return 'Binary file ' + f.status + '.';
    if (f.status === 'deleted') return 'Deleted (' + plural(f.del, 'line') + ')' + (f.defs.length ? '. Removed ' + list(f.defs.map(d => d.name)) + '.' : '.');
    let s = f.status === 'added' ? 'New file' : f.status === 'renamed' ? 'Renamed from ' + base(f.oldPath || '') : 'Modified';
    if (f.status === 'added') { if (f.added.length) s += ' defining ' + list(f.added); else if (f.gist) s += ': ' + f.gist; }
    else {
      const where = f.touched.length ? f.touched : [];
      if (where.length) s += ' in ' + list(where.map(n => n + (/^[a-z_]/.test(n) ? '()' : '')));
      if (f.added.length) s += (where.length ? '; adds ' : ', adds ') + list(f.added.filter(n => !where.includes(n)).length ? f.added.filter(n => !where.includes(n)) : f.added);
    }
    if (f.status !== 'added' && !f.touched.length && !f.added.length && f.gist) s += ': ' + f.gist;
    return s.endsWith('…') ? s : s.replace(/[.:;,]+$/, '') + '.';
  }
  function inlineChange(a, b) {
    let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let q = 0; while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    const stop = /[\s,;(){}\[\]]/;
    while (p > 0 && !stop.test(a[p - 1])) p--;
    while (q > 0 && !stop.test(a[a.length - q])) q--;
    const am = a.slice(p, a.length - q).trim(), bm = b.slice(p, b.length - q).trim();
    if (am.length > 50 || bm.length > 50) return '';
    if (bm.startsWith(am) && am) return 'adds ' + bm.slice(am.length).replace(/^[,\s]+/, '');
    if (am.startsWith(bm) && bm) return 'removes ' + am.slice(bm.length).replace(/^[,\s]+/, '');
    if (!am) return 'adds ' + bm;
    if (!bm) return 'removes ' + am;
    return am + ' → ' + bm;
  }
  function gistOf(f) {
    const meaningful = l => l.s.trim().length > 3 && !/^\s*(import\b|from\b|\/\/|#(?!\s*#)|\/\*|\*|[\s{}()[\],;]+$|"?\w+"?\s*:\s*[{[]\s*,?$)/.test(l.s);
    const lines = f.hunks.flatMap(h => h.lines);
    const head = lines.find(l => l.k === '+' && /^#\s+\S/.test(l.s));
    if (head && f.kind === 'docs') return head.s.replace(/^#+\s*/, '');
    const added = lines.filter(l => l.k === '+' && meaningful(l));
    const removed = lines.filter(l => l.k === '-' && meaningful(l));
    const cut = t => { t = t.trim().replace(/\s+/g, ' '); return t.length > 70 ? t.slice(0, 69) + '…' : t; };
    if (added.length === 1 && removed.length === 1) return inlineChange(removed[0].s.trim(), added[0].s.trim()) || cut(removed[0].s) + ' → ' + cut(added[0].s);
    if (added.length) return cut(added[0].s) + (added.length > 1 ? ' (+' + (added.length - 1) + ' more)' : '');
    if (removed.length) return 'removes ' + cut(removed[0].s);
    return '';
  }

  // ---------- reading plan ----------
  function readingPlan(files, edges) {
    const get = byIdOf(files);
    const isCore = f => !SUPPORTING.has(f.kind) && f.kind !== 'test';
    const core = files.filter(isCore);
    const out = new Map(files.map(f => [f.id, []])), inn = new Map(files.map(f => [f.id, []]));
    for (const e of edges) if (e.kind !== 'tests' && isCore(get(e.from)) && isCore(get(e.to))) { out.get(e.from).push(e); inn.get(e.to).push(e); }
    const weight = f => f.add + f.del;
    const edgeScore = e => (e.isNew ? 0 : 10) + ({ calls: 0, renders: 0, uses: 2, imports: 3 }[e.kind] ?? 4) + ROLE_RANK[get(e.to).role] * 0.5;

    // components (undirected)
    const comp = new Map(); let cid = 0;
    for (const f of core) {
      if (comp.has(f.id)) continue;
      const stack = [f.id]; comp.set(f.id, cid);
      while (stack.length) {
        const id = stack.pop();
        for (const e of [...out.get(id), ...inn.get(id)]) { const o = e.from === id ? e.to : e.from; if (!comp.has(o)) { comp.set(o, cid); stack.push(o); } }
      }
      cid++;
    }
    const groups = new Map();
    for (const f of core) { const c = comp.get(f.id); if (!groups.has(c)) groups.set(c, []); groups.get(c).push(f); }

    const testsOf = new Map();
    for (const e of edges) if (e.kind === 'tests') { if (!testsOf.has(e.to)) testsOf.set(e.to, []); testsOf.get(e.to).push(e.from); }

    let chapters = [];
    const singles = [];
    for (const [c, members] of groups) {
      if (members.length === 1) { singles.push(members[0]); continue; }
      const roots = members.filter(f => !inn.get(f.id).length);
      const starts = (roots.length ? roots : members).sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || weight(b) - weight(a));
      const seen = new Set(), order = [];
      const visit = f => {
        if (seen.has(f.id)) return; seen.add(f.id); order.push(f.id);
        for (const e of [...out.get(f.id)].sort((x, y) => edgeScore(x) - edgeScore(y))) visit(get(e.to));
      };
      for (const s of starts) visit(s);
      for (const f of members) visit(f); // cycles no root reaches
      chapters.push({ id: 'c' + c, members: order, score: Math.min(...members.map(f => ROLE_RANK[f.role])) * 1000 - members.reduce((a, f) => a + weight(f), 0) });
    }
    chapters.sort((a, b) => a.score - b.score);
    if (singles.length) {
      singles.sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || weight(b) - weight(a));
      const big = singles.filter(f => !['types', 'util', 'migration'].includes(f.role));
      const small = singles.filter(f => ['types', 'util', 'migration'].includes(f.role));
      if (big.length) chapters.push({ id: 'cs', members: big.map(f => f.id), standalone: true });
      if (small.length) chapters.push({ id: 'cu', members: small.map(f => f.id), standalone: true, helpers: true });
    }
    // attach tests to the chapter of what they test
    const placedTests = new Set();
    for (const ch of chapters) {
      const extra = [];
      for (const id of ch.members) for (const t of testsOf.get(id) || []) if (!placedTests.has(t)) { placedTests.add(t); extra.push(t); }
      ch.members.push(...extra);
    }
    const looseTests = files.filter(f => f.kind === 'test' && !placedTests.has(f.id));
    if (looseTests.length) chapters.push({ id: 'ct', members: looseTests.map(f => f.id), tests: true });
    const support = files.filter(f => SUPPORTING.has(f.kind)).sort((a, b) => ROLE_RANK[a.role] - ROLE_RANK[b.role] || a.path.localeCompare(b.path));
    if (support.length) chapters.push({ id: 'cx', members: support.map(f => f.id), supporting: true });

    chapters.forEach((ch, i) => { ch.title = chapterTitle(ch, get); ch.index = i; });
    const order = chapters.flatMap(ch => ch.members);
    return { chapters, order };
  }

  function chapterTitle(ch, get) {
    const fs = ch.members.map(get);
    if (ch.supporting) return 'Config, docs & generated';
    if (ch.tests) return 'Other tests';
    if (ch.helpers) return 'Types, helpers & migrations';
    if (ch.standalone) return 'Standalone changes';
    const first = fs[0];
    const dirs = fs.filter(f => f.kind !== 'test').map(f => f.dir.split('/'));
    let common = dirs[0] || [];
    for (const d of dirs) { let i = 0; while (i < common.length && common[i] === d[i]) i++; common = common.slice(0, i); }
    const area = common.filter(s => !/^(src|lib|app|pkg|internal|packages?)$/.test(s)).pop();
    const named = fs.slice(0, 3).map(f => f.added[0] || f.touched[0]).find(Boolean);
    const label = named || stemOf(first.name);
    return 'Flow: ' + label + (area ? ' · ' + area : '');
  }

  // ---------- mechanical changes (the "skim" pile of huge PRs) ----------
  // Finds files whose change is the same edit repeated (renames, an added import, a bumped
  // version), pure moves, and generated files/lockfiles. Reviewers skim these as one group.
  function mechanicalGroups(files) {
    const groups = [], taken = new Set();
    const add = (kind, title, note, fs) => {
      fs = fs.filter(f => !taken.has(f.id)); if (!fs.length) return;
      fs.forEach(f => taken.add(f.id));
      groups.push({ id: 'g' + (groups.length + 1), kind, title, note, paths: fs.map(f => f.path), ids: fs.map(f => f.id) });
    };
    add('generated', 'Generated files & lockfiles', 'Produced by tools. Check only that they match the source changes.', files.filter(f => f.kind === 'generated'));
    add('moved', 'Moved or renamed without edits', 'Same content at a new path. Check that imports still point to the right place.', files.filter(f => f.status === 'renamed' && !f.add && !f.del));
    const norm = s => s.trim().replace(/\s+/g, ' ');
    const changed = f => f.hunks.flatMap(h => h.lines.filter(l => l.k !== ' ' && norm(l.s)).map(l => l.k + norm(l.s)));
    const cand = files.filter(f => !taken.has(f.id) && !f.binary && f.status !== 'deleted' && f.status !== 'added' && f.add + f.del > 0 && f.add + f.del <= 60);
    // 1) the exact same changed lines in many files
    const exact = new Map();
    for (const f of cand) {
      const k = [...new Set(changed(f))].sort().join('\n');
      if (!exact.has(k)) exact.set(k, []); exact.get(k).push(f);
    }
    for (const [k, fs] of exact) {
      if (fs.length < 3) continue;
      if (!k) { add('same', 'Whitespace-only changes in ' + fs.length + ' files', 'Only blank lines or indentation changed.', fs); continue; }
      const lines = k.split('\n');
      const mi = lines.find(l => l[0] === '-'), pl = lines.find(l => l[0] === '+');
      const sample = mi && pl ? clipTo(mi.slice(1), 60) + '  →  ' + clipTo(pl.slice(1), 60) : (pl ? 'Adds: ' + clipTo(pl.slice(1), 70) : 'Removes: ' + clipTo(mi.slice(1), 70)) + (lines.length > 2 ? ' (+' + (lines.length - 1) + ' more lines)' : '');
      add('same', 'Same edit in ' + fs.length + ' files', sample, fs);
    }
    // 2) the same token swap (rename of a symbol, path or value) across files
    const tok = s => new Set(s.match(/[A-Za-z_$][\w$.\-\/]*|\d[\w.]*/g) || []);
    const swaps = new Map();
    for (const f of cand) {
      if (taken.has(f.id)) continue;
      const lines = f.hunks.flatMap(h => h.lines);
      const minus = new Set(), plus = new Set();
      for (const l of lines) if (l.k === '-') tok(l.s).forEach(t => minus.add(t)); else if (l.k === '+') tok(l.s).forEach(t => plus.add(t));
      const gone = [...minus].filter(t => !plus.has(t)).sort(), came = [...plus].filter(t => !minus.has(t)).sort();
      if (!gone.length || !came.length || gone.length > 3 || came.length > 3) continue;
      const k = gone.join(',') + '→' + came.join(',');
      if (!swaps.has(k)) swaps.set(k, []); swaps.get(k).push(f);
    }
    for (const [k, fs] of swaps) {
      if (fs.length < 3) continue;
      const [a, b] = k.split('→');
      add('rename', 'Rename ' + clipTo(a.replace(/,/g, ', '), 40) + ' → ' + clipTo(b.replace(/,/g, ', '), 40) + ' (' + fs.length + ' files)', 'The same replacement repeated. Spot-check one or two and look for places it was missed.', fs);
    }
    const neutral = files.filter(f => !taken.has(f.id) && f.neutral);
    const fmt = neutral.filter(f => f.neutral === 'format'), typ = neutral.filter(f => f.neutral === 'types');
    const n = k => k + (k === 1 ? ' file' : ' files');
    add('format', 'Formatting only (' + n(fmt.length) + ')', 'Only whitespace, comments or trailing commas changed.', fmt);
    add('types', 'TypeScript types only (' + n(typ.length) + ')', 'Only type annotations, casts or type imports changed: the compiled JavaScript is the same.', typ);
    return groups;
  }
  const clipTo = (s, n) => s.length > n ? s.slice(0, n - 1) + '…' : s;

  // ---------- edits that do not change what runs ----------
  // 'format': only whitespace, comments or trailing commas changed (JS/TS).
  // 'types': only TypeScript type syntax changed (annotations, casts, generic arguments, non-null marks, type
  // imports and declarations), so the compiled JavaScript is the same. Detected on tokens, hunk by hunk, and
  // conservatively: anything not recognised as type syntax counts as a change to what runs.
  const PUNCT = ['...', '===', '!==', '**=', '??=', '&&=', '||=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**'];
  function jsTokens(src) {
    const out = [], n = src.length;
    let i = 0;
    while (i < n) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === '"' || c === "'" || c === '`') {
        let j = i + 1;
        while (j < n && src[j] !== c && (c === '`' || src[j] !== '\n')) j += src[j] === '\\' ? 2 : 1;
        out.push(src.slice(i, j + 1)); i = j + 1; continue;
      }
      if (/[A-Za-z_$#\u0080-￿]/.test(c)) { let j = i + 1; while (j < n && /[\w$\u0080-￿]/.test(src[j])) j++; out.push(src.slice(i, j)); i = j; continue; }
      if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] || ''))) { let j = i + 1; while (j < n && /[\w.]/.test(src[j])) j++; out.push(src.slice(i, j)); i = j; continue; }
      const p = PUNCT.find(q => src.startsWith(q, i)) || c;
      out.push(p); i += p.length;
    }
    return out;
  }
  const OPEN = { '(': ')', '[': ']', '{': '}' };
  function matchBrackets(t) {
    const m = new Array(t.length).fill(null), st = [];
    for (let i = 0; i < t.length; i++) {
      if (OPEN[t[i]]) st.push(i);
      else if (t[i] === ')' || t[i] === ']' || t[i] === '}') { const o = st.pop(); if (o != null && OPEN[t[o]] === t[i]) { m[o] = i; m[i] = o; } else st.length = 0; }
    }
    return m;
  }
  const NOT_VALUE = new Set('if for while switch catch return function else do try new await async yield typeof delete void in of instanceof case throw with import export from const let var class extends default as satisfies keyof readonly'.split(' '));
  const isIdent = s => !!s && /^[A-Za-z_$#\u0080-￿][\w$\u0080-￿]*$/.test(s);
  const valueEnd = s => !!s && ((isIdent(s) && !NOT_VALUE.has(s)) || s === ')' || s === ']' || /^["'`\d]/.test(s));
  // end (exclusive) of the type that starts at i, or -1 when it does not look like a type
  function typeEnd(t, i, m) {
    let j = i;
    if (t[j] === '|' || t[j] === '&') j++;
    for (;;) {
      j = typePrimary(t, j, m);
      if (j < 0) return -1;
      if (t[j] === '|' || t[j] === '&') { j++; continue; }
      return j;
    }
  }
  function typePrimary(t, j, m) {
    while (t[j] === 'keyof' || t[j] === 'readonly' || t[j] === 'unique') j++;
    const x = t[j];
    if (x === 'typeof') { j++; if (!isIdent(t[j])) return -1; j++; while (t[j] === '.' && isIdent(t[j + 1])) j += 2; }
    else if (x === '(' || (x === 'new' && t[j + 1] === '(')) {
      if (x === 'new') j++;
      if (m[j] == null) return -1;
      j = m[j] + 1;
      if (t[j] === '=>') return typeEnd(t, j + 1, m);
      if (x === 'new') return -1;
    }
    else if (x === '{' || x === '[') { if (m[j] == null) return -1; j = m[j] + 1; }
    else if (x === '-' && /^\d/.test(t[j + 1] || '')) j += 2;
    else if (/^["'`\d]/.test(x || '')) j++;
    else if (isIdent(x) && !['extends', 'as', 'satisfies', 'in', 'of', 'is', 'infer', 'asserts', 'new', 'function', 'return'].includes(x)) {
      j++;
      while (t[j] === '.' && isIdent(t[j + 1])) j += 2;
      if (t[j] === '<') { j = angleEnd(t, j, m); if (j < 0) return -1; }
    }
    else return -1;
    while (t[j] === '[' && m[j] != null) j = m[j] + 1;
    if (t[j] === 'extends' || t[j] === 'is') return -1; // conditional types and type predicates: not handled
    return j;
  }
  const NOT_IN_TYPE = new Set(['=', ';', '&&', '||', '==', '===', '!=', '!==', '+', '-', '*', '/', '%', '++', '--', '+=', '-=', '??', 'return']);
  function angleEnd(t, j, m) {
    let d = 0;
    for (let k = j; k < t.length; k++) {
      const x = t[k];
      if (x === '<') d++;
      else if (x === '>') { if (--d === 0) return k + 1; }
      else if (OPEN[x]) { if (m[k] == null) return -1; k = m[k]; }
      else if (NOT_IN_TYPE.has(x) || x === ')' || x === ']' || x === '}') return -1;
    }
    return -1;
  }
  const NOT_CALLEE = new Set(['if', 'for', 'while', 'switch', 'with', 'return', 'typeof', 'await', 'yield', 'else', 'do', 'in', 'of', 'new', 'case', 'throw', 'void', 'delete']);
  // a ( … ) that is a parameter list: followed by =>, by a return type, or a function/method body
  function paramList(t, open, m) {
    const q = m[open];
    if (q == null) return false;
    const nx = t[q + 1], pv = t[open - 1];
    if (nx === '=>' || nx === ':') return true;
    return nx === '{' && (pv === 'function' || pv === 'catch' || (isIdent(pv) && !NOT_CALLEE.has(pv)));
  }
  // a "?" since the last top-level comma of this ( … ): the colon belongs to a conditional, not a type
  function ternaryIn(t, from, to, m) {
    for (let k = to - 1; k > from; k--) {
      if (m[k] != null && m[k] < k) { k = m[k]; continue; }
      if (t[k] === ',') return false;
      if (t[k] === '?' && t[k + 1] !== ':' && t[k + 1] !== ')' && t[k + 1] !== ',' && t[k + 1] !== '=') return true;
    }
    return false;
  }
  function typeMarks(t) {
    const m = matchBrackets(t), mark = new Uint8Array(t.length), stack = [];
    const markTo = (a, b) => { for (let k = a; k < b; k++) mark[k] = 1; };
    const untilSemi = i => { for (let k = i; k < t.length; k++) { if (OPEN[t[k]]) { if (m[k] == null) return -1; k = m[k]; } else if (t[k] === ';') return k + 1; } return -1; };
    for (let i = 0; i < t.length; i++) {
      const x = t[i], prev = t[i - 1], top = stack[stack.length - 1];
      if (OPEN[x]) { if (m[i] != null) stack.push(i); continue; }
      if (x === ')' || x === ']' || x === '}') { if (m[i] != null) stack.pop(); continue; }
      let end = -1, from = i;
      if (x === 'type' && isIdent(t[i + 1]) && (t[i + 2] === '=' || t[i + 2] === '<') && prev !== '.') {
        end = untilSemi(i);
        if (end < 0) { const a = t[i + 2] === '<' ? angleEnd(t, i + 2, m) : i + 2; if (a > 0 && t[a] === '=') end = a + 1; } // the head only: the body is the same on both sides
        if (prev === 'export' || prev === 'declare') from = i - 1;
      }
      else if (x === 'interface' && isIdent(t[i + 1]) && prev !== '.') {
        let k = i + 2; while (k < t.length && t[k] !== '{' && t[k] !== ';' && t[k] !== '=') k++;
        if (t[k] === '{') { end = m[k] != null ? m[k] + 1 : k + 1; if (prev === 'export' || prev === 'declare') from = i - 1; }
      }
      else if (x === 'import' && t[i + 1] === 'type') end = untilSemi(i);
      else if (x === 'export' && t[i + 1] === 'type' && t[i + 2] === '{') end = untilSemi(i);
      else if (x === 'type' && (prev === '{' || prev === ',' || i === 0) && isIdent(t[i + 1]) && (t[i + 2] === ',' || t[i + 2] === '}') && (top == null || ['import', 'export'].includes(t[top - 1]))) { end = i + 2; if (t[end] === ',') end++; }
      else if (x === ':' && top != null && t[top] === '(' && (valueEnd(prev) || prev === '}' || prev === ']' || prev === '?') && paramList(t, top, m) && !ternaryIn(t, top, i, m)) {
        const e = typeEnd(t, i + 1, m);
        if (e > 0 && [',', ')', '='].includes(t[e])) { end = e; if (prev === '?') from = i - 1; }
      }
      else if (x === ':' && prev === ')' && (m[i - 1] != null ? paramList(t, m[i - 1], m) : top == null)) {
        const e = typeEnd(t, i + 1, m);
        if (e > 0 && (t[e] === '=>' || (t[e] === '{' && m[i - 1] != null))) end = e;
      }
      else if (x === ':' && prev === '?' && (isIdent(t[i - 2]) || t[i - 2] === ']' || /^["']/.test(t[i - 2] || ''))) {
        const e = typeEnd(t, i + 1, m); // name?: T only exists in TypeScript (an optional parameter or member)
        if (e > 0 && [';', ',', '}', ')', '='].includes(t[e])) { end = e; from = i - 1; }
      }
      else if (x === ':' && isIdent(prev) && ([';', '}', 'readonly', 'private', 'public', 'protected', 'static', 'declare'].includes(t[i - 2])) && prev !== 'default') {
        const e = typeEnd(t, i + 1, m); // name: T; a member of an interface or class (no object literal ends an entry with ";")
        if (e > 0 && (t[e] === ';' || (t[e] === '=' && t[i - 2] !== '{'))) end = e;
      }
      else if (x === ':' && (prev === '}' || prev === ']') && m[i - 1] == null && top == null) {
        const e = typeEnd(t, i + 1, m); // }: Props) => : a destructured parameter whose "(" is before the hunk
        if (e > 0 && t[e] === ')' && (t[e + 1] === '=>' || (t[e + 1] === ':' && typeEnd(t, e + 2, m) > 0 && t[typeEnd(t, e + 2, m)] === '=>'))) end = e;
      }
      else if (x === ':' && ((isIdent(prev) && ['const', 'let', 'var'].includes(t[i - 2])) || ((prev === '}' || prev === ']') && m[i - 1] != null && ['const', 'let', 'var'].includes(t[m[i - 1] - 1])))) {
        const e = typeEnd(t, i + 1, m);
        if (e > 0 && ['=', ';', ','].includes(t[e])) end = e;
      }
      else if (x === '<' && isIdent(prev) && !NOT_CALLEE.has(prev) && !NOT_VALUE.has(prev)) {
        const e = angleEnd(t, i, m);
        if (e > 0 && (t[e] === '(' || (t[i - 2] === '<' && (isIdent(t[e]) || t[e] === '>' || t[e] === '/')))) end = e; // f<T>( and <Comp<T> prop>
      }
      else if ((x === 'as' || x === 'satisfies') && (valueEnd(prev) || prev === '}') && !(top != null && t[top] === '{' && ['import', 'export'].includes(t[top - 1])) && t[i + 1] !== '*') {
        const e = typeEnd(t, i + 1, m);
        if (e > 0) end = e;
      }
      else if (x === '!' && (isIdent(prev) && !NOT_VALUE.has(prev) || prev === ')' || prev === ']') && ['.', '?.', ')', ',', ';', ']', '[', '}', ':'].includes(t[i + 1])) end = i + 1;
      if (end > 0) { markTo(from, end); i = end - 1; }
    }
    return mark;
  }
  // import statements as a canonical token: module + the names it brings in that the code uses as values
  // (TypeScript drops an import that is only used in types)
  function canonImports(t, used) {
    const out = [];
    for (let i = 0; i < t.length; i++) {
      if (t[i] !== 'import' || t[i + 1] === '(' || t[i + 1] === '.' || (i > 0 && t[i - 1] === '.')) { out.push(t[i]); continue; }
      let j = i + 1;
      const names = [];
      let named = 0;
      while (j < t.length && t[j] !== 'from' && t[j] !== ';' && !/^["']/.test(t[j])) {
        if (t[j] === '{') {
          j++;
          while (j < t.length && t[j] !== '}') {
            if (isIdent(t[j])) {
              const imported = t[j], local = t[j + 1] === 'as' ? t[j + 2] : imported;
              named++;
              if (used.has(local)) names.push(imported + ':' + local);
              j += t[j + 1] === 'as' ? 3 : 1;
            } else j++;
          }
        } else if (t[j] === '*' && t[j + 1] === 'as') { names.push('*:' + t[j + 2]); j += 3; continue; }
        else if (isIdent(t[j])) names.push('default:' + t[j]); // React in JSX files is used without being named: always kept
        j++;
      }
      if (t[j] === 'from') j++;
      const mod = /^["']/.test(t[j] || '') ? t[j].slice(1, -1) : null;
      if (mod == null) { out.push(t[i]); continue; }
      if (names.length || !named) out.push('import{' + names.sort().join(',') + '}' + mod);
      i = t[j + 1] === ';' ? j + 1 : j;
    }
    return out;
  }
  // "(el).value" -> "el.value": TypeScript drops the parentheses left around a member chain once a cast inside them
  // is removed ("(el as X).value" emits "el.value"). Only plain chains (names, ".", calls, indexing; no "?.")
  // in a grouping position, so a call "f(a)" or "(a?.b).c" is never touched.
  const GROUP_BEFORE = new Set(['=', '(', ',', 'return', ':', '?', '[', '{', ';', '=>', '!', '&&', '||', '??', '===', '!==', '==', '!=']);
  const GROUP_AFTER = new Set(['.', '[', ')', ';', ',', ']', '}']);
  function dropGroupParens(t) {
    const m = matchBrackets(t), drop = new Set();
    for (let i = 0; i < t.length; i++) {
      if (t[i] !== '(' || m[i] == null || !(i === 0 || GROUP_BEFORE.has(t[i - 1])) || !GROUP_AFTER.has(t[m[i] + 1])) continue;
      let j = i + 1, ok = isIdent(t[j]) && !NOT_VALUE.has(t[j]);
      for (j++; ok && j < m[i];) {
        if (t[j] === '.' && isIdent(t[j + 1])) j += 2;
        else if ((t[j] === '(' || t[j] === '[') && m[j] != null && m[j] < m[i]) j = m[j] + 1;
        else ok = false;
      }
      if (ok) { drop.add(i); drop.add(m[i]); }
    }
    return drop.size ? t.filter((x, i) => !drop.has(i)) : t;
  }
  const dropTrailingCommas = t => t.filter((x, i) => !(x === ',' && (t[i + 1] === ')' || t[i + 1] === ']' || t[i + 1] === '}')));
  // 'format' | 'types' | null for one parsed file
  function neutralEdit(f) {
    const ext = extOf(f.path);
    if (f.binary || f.status !== 'modified' || !['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'].includes(ext) || !f.hunks.length) return null;
    const sides = f.hunks.map(h => [jsTokens(h.lines.filter(l => l.k !== '+').map(l => l.s).join('\n')), jsTokens(h.lines.filter(l => l.k !== '-').map(l => l.s).join('\n'))]);
    if (sides.every(([a, b]) => dropTrailingCommas(a).join(' ') === dropTrailingCommas(b).join(' '))) return 'format';
    if (!/^[mc]?tsx?$/.test(ext)) return null;
    // each side: tokens with type syntax removed; names used as values and names used in types
    const prep = t => {
      const mk = typeMarks(t), m = matchBrackets(t);
      // a hunk that starts inside "import { … } from 'x'": the names before that "}" are import specifiers
      let frag = -1;
      for (let k = 0; k < t.length; k++) { if (t[k] === '}' && m[k] == null && t[k + 1] === 'from' && /^["']/.test(t[k + 2] || '')) { frag = k; break; } if (t[k] === 'import' || t[k] === 'export' || t[k] === ';') break; }
      return { t, mk, frag };
    };
    const names = side => {
      const value = new Set(), type = new Set();
      for (const { t, mk, frag } of side) {
        for (let i = frag + 1; i < t.length; i++) {
          if (t[i] === 'import' && t[i + 1] !== '(' && t[i - 1] !== '.') { while (i < t.length && t[i] !== ';' && !(/^["']/.test(t[i]) && t[i - 1] === 'from')) i++; continue; }
          if (!isIdent(t[i]) || t[i - 1] === '.' || t[i - 1] === '?.') continue;
          (mk[i] ? type : value).add(t[i]);
        }
      }
      return { value, type };
    };
    const canon = ({ t, mk, frag }, n) => {
      let out = [];
      if (frag >= 0) { // keep the specifiers the code uses as values (or that it does not use at all: an export list, say)
        const kept = [];
        for (let i = 0; i < frag; i++) {
          if (mk[i] || !isIdent(t[i]) || t[i] === 'as') continue;
          const local = t[i + 1] === 'as' ? t[i + 2] : t[i];
          if (n.value.has(local) || !n.type.has(local)) kept.push(t[i] + ':' + local);
          if (t[i + 1] === 'as') i += 2;
        }
        out.push('frag{' + kept.sort().join(',') + '}');
      }
      for (let i = frag + 1; i < t.length; i++) if (!mk[i]) out.push(t[i]);
      return dropTrailingCommas(canonImports(dropGroupParens(out), n.value)).join(' ');
    };
    const olds = sides.map(([a]) => prep(a)), news = sides.map(([, b]) => prep(b));
    const no = names(olds), nn = names(news);
    return olds.every((o, i) => canon(o, no) === canon(news[i], nn)) ? 'types' : null;
  }

  // Compact description of the PR for the AI, so it can plan its reading of huge PRs without opening every
  // file: one line per file that needs reading, and the mechanical groups as lists of file numbers.
  function digest(model) {
    const get = byIdOf(model.files), index = new Map(model.files.map((f, i) => [f.id, i]));
    const groupOf = new Map(); for (const g of model.groups || []) for (const id of g.ids) groupOf.set(id, g.id);
    const links = new Map(model.files.map(f => [f.id, []]));
    for (const e of model.edges) if (e.kind !== 'imports' || links.get(e.from).length < 6) links.get(e.from).push((e.kind === 'tests' ? 'tests #' : '→ #') + index.get(e.to) + (e.symbols.length ? ' (' + e.symbols.slice(0, 3).join(', ') + ')' : ''));
    const rows = [];
    model.files.forEach((f, i) => {
      if (groupOf.has(f.id)) return;
      const bits = ['#' + i, f.path, '[' + f.status + (f.oldPath && f.status === 'renamed' ? ' from ' + f.oldPath : '') + ' +' + f.add + ' -' + f.del + ' ' + f.role + ']'];
      if (f.touched.length) bits.push('touches: ' + f.touched.slice(0, 5).join(', '));
      if (f.added.length) bits.push('defines: ' + f.added.slice(0, 6).join(', '));
      const l = links.get(f.id); if (l.length) bits.push(l.slice(0, 6).join('; '));
      rows.push(bits.join('  '));
    });
    const groups = (model.groups || []).map(g => {
      const ids = g.ids.map(id => index.get(id));
      return g.id + ': ' + g.title + ' — ' + g.note + '\n  files: ' + idRanges(ids) + '\n  where: ' + topFolders(g.ids.map(id => get(id).path));
    });
    return rows.join('\n') + (groups.length ? '\n\nMechanical groups (detected locally; their files are not listed above):\n' + groups.join('\n') : '');
  }
  // [1,2,3,7] -> "#1-#3, #7"
  function idRanges(ids) {
    const out = [], s = [...ids].sort((a, b) => a - b);
    for (let i = 0; i < s.length; i++) { let j = i; while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++; out.push(j > i ? '#' + s[i] + '-#' + s[j] : '#' + s[i]); i = j; }
    return out.join(', ');
  }
  // the folders a group's files live in, most first: "x-pack/plugins/lens (40), src/plugins/data (12), 9 more folders"
  function topFolders(paths, depth = 3, max = 6) {
    const n = new Map();
    for (const p of paths) { const k = p.split('/').slice(0, -1).slice(0, depth).join('/') || '(root)'; n.set(k, (n.get(k) || 0) + 1); }
    const top = [...n].sort((a, b) => b[1] - a[1]);
    return top.slice(0, max).map(([k, c]) => k + ' (' + c + ')').join(', ') + (top.length > max ? ', ' + (top.length - max) + ' more folders' : '');
  }

  // What the panel (and CI) send to the helper for an AI run, besides the diff itself.
  function payloadFields(model) {
    return {
      files: model.files.map(f => ({ path: f.path, status: f.status, add: f.add, del: f.del, role: f.role, ...(f.neutral ? { neutral: f.neutral } : {}) })),
      groups: (model.groups || []).map(g => ({ id: g.id, kind: g.kind, title: g.title, note: g.note, paths: g.paths })),
      digest: digest(model)
    };
  }

  function fingerprint(s) {
    let a = 2166136261, b = 5381;
    for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 16777619); b = Math.imul(b, 33) ^ s.charCodeAt(i); }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }

  return { parseDiff, analyze, digest, payloadFields, neutralEdit, mechanicalGroups, kindOf, roleOf, langOf, stripComments, importsOf, ROLE_LABEL, ROLE_RANK, SUPPORTING, base, dir, fingerprint };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Analyzer;

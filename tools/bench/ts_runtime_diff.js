// Ground truth: which changed TS/JS files change emitted JavaScript (runtime) vs types only.
const ts = require('typescript'), { execFileSync } = require('child_process'), fs = require('fs');
const [wt, base, head, out] = process.argv.slice(2);
const git = (...a) => execFileSync('git', ['-C', wt, ...a], { encoding: 'utf8', maxBuffer: 1 << 28 });
const rows = git('diff', '--name-status', '-M', base, head).trim().split('\n').map(l => l.split('\t'));
const emit = (src, name) => {
  if (src == null) return null;
  const r = ts.transpileModule(src, { fileName: name, compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve, removeComments: true, verbatimModuleSyntax: false } });
  // reprint to normalize formatting
  const sf = ts.createSourceFile(name.replace(/\.tsx?$/, '.jsx'), r.outputText, ts.ScriptTarget.ESNext, true, ts.ScriptKind.JSX);
  return ts.createPrinter({ removeComments: true }).printFile(sf);
};
const show = (rev, p) => { try { return git('show', rev + ':' + p); } catch { return null; } };
const res = { runtime: [], typeOnly: [], other: [] };
let diffs = '';
for (const [st, a, b] of rows) {
  const p = b || a;
  if (!/\.(tsx?|jsx?|mjs|cjs)$/.test(p)) { res.other.push(p); continue; }
  const o = emit(st.startsWith('A') ? null : show(base, a), a), n = emit(st.startsWith('D') ? null : show(head, p), p);
  const norm = s => s == null ? null : s.replace(/\s+/g, '').replace(/,([)\]}])/g, '$1');
  // unused imports of types vanish in emit; imports of values remain
  if (norm(o) === norm(n)) res.typeOnly.push(p); else {
    res.runtime.push(p);
    const ol = (o || '').split('\n'), nl = (n || '').split('\n'), os = new Set(ol.map(x => x.trim())), ns = new Set(nl.map(x => x.trim()));
    diffs += '=== ' + p + '\n' + ol.filter(x => !ns.has(x.trim())).map(x => '- ' + x.trim()).join('\n') + '\n' + nl.filter(x => !os.has(x.trim())).map(x => '+ ' + x.trim()).join('\n') + '\n';
  }
}
fs.writeFileSync(out + '.json', JSON.stringify(res, null, 1));
fs.writeFileSync(out + '.txt', diffs);
console.log('runtime', res.runtime.length, 'typeOnly', res.typeOnly.length, 'other', res.other.length);

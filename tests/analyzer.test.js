// node --test tests/   (PA_SRC=/path/to/src to test another copy)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), fs = require('fs'), vm = require('vm');
const SRC = process.env.PA_SRC || path.join(__dirname, '..', 'src');
const A = require(path.join(SRC, 'analyzer.js'));
const gen = require('./gen.js');

const file = (p, body, extra = '') => `diff --git a/${p} b/${p}\n${extra}index 1..2 100644\n--- a/${p}\n+++ b/${p}\n${body}`;
const added = (p, lines) => `diff --git a/${p} b/${p}\nnew file mode 100644\nindex 0000000..2222222\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,${lines.length} @@\n` + lines.map(l => '+' + l).join('\n') + '\n';

test('parseDiff: modified, added, deleted, binary, mode-only', () => {
  const d = file('a.js', '@@ -1,2 +1,2 @@\n-x\n+y\n z\n') +
    added('new.js', ['one', 'two']) +
    'diff --git a/gone.js b/gone.js\ndeleted file mode 100644\nindex 1..0\n--- a/gone.js\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n' +
    'diff --git a/img.png b/img.png\nindex 1..2 100644\nBinary files a/img.png and b/img.png differ\n' +
    'diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n';
  const fs_ = A.parseDiff(d);
  assert.deepEqual(fs_.map(f => [f.path, f.status, f.add, f.del]), [['a.js', 'modified', 1, 1], ['new.js', 'added', 2, 0], ['gone.js', 'deleted', 0, 1], ['img.png', 'modified', 0, 0], ['run.sh', 'modified', 0, 0]]);
  assert.equal(fs_[3].binary, true);
});

test('parseDiff: line numbers, omitted hunk counts, no-newline marker, CRLF', () => {
  const d = file('a.js', '@@ -10 +10 @@\n-old\n+new\n\\ No newline at end of file\n@@ -20,2 +20,3 @@ fn()\n ctx\n+add\n ctx2\n').replace(/\n/g, '\r\n');
  const [f] = A.parseDiff(d);
  assert.equal(f.hunks.length, 2);
  assert.deepEqual(f.hunks[0].lines.map(l => [l.k, l.o, l.n]), [['-', 10, null], ['+', null, 10]]);
  assert.deepEqual(f.hunks[1].lines.map(l => [l.k, l.o, l.n, l.s]), [[' ', 20, 20, 'ctx'], ['+', null, 21, 'add'], [' ', 21, 22, 'ctx2']]);
  assert.equal(f.hunks[1].header, 'fn()');
});

test('parseDiff: octal-quoted unicode path', () => {
  const d = 'diff --git "a/\\303\\251t\\303\\251.txt" "b/\\303\\251t\\303\\251.txt"\nindex 1..2 100644\n--- "a/\\303\\251t\\303\\251.txt"\n+++ "b/\\303\\251t\\303\\251.txt"\n@@ -1 +1 @@\n-a\n+b\n';
  assert.equal(A.parseDiff(d)[0].path, 'été.txt');
});

test('parseDiff: pure rename keeps a top-level a/ or b/ directory', () => {
  const d = 'diff --git a/b/x.js b/b/y.js\nsimilarity index 100%\nrename from b/x.js\nrename to b/y.js\n' +
            'diff --git a/a/m.js b/a/n.js\nsimilarity index 100%\nrename from a/m.js\nrename to a/n.js\n';
  const fs_ = A.parseDiff(d);
  assert.deepEqual(fs_.map(f => [f.oldPath, f.path, f.status]), [['b/x.js', 'b/y.js', 'renamed'], ['a/m.js', 'a/n.js', 'renamed']]);
});

test('parseDiff: empty input is an error, not a crash', () => {
  assert.throws(() => A.parseDiff(''), /No file changes/);
});

test('analyze: 3+ files that only change blank lines do not crash', () => {
  const d = ['a.js', 'b.js', 'c.js'].map(p => file(p, '@@ -1,2 +1,3 @@\n x\n+\n y\n')).join('');
  const m = A.analyze({ diff: d });
  assert.equal(m.files.length, 3);
  const g = m.groups.find(g => g.paths.length === 3);
  assert.ok(g, 'whitespace-only files are grouped for skimming');
});

test('analyze: mechanical "same edit" group', () => {
  const d = ['a', 'b', 'c', 'd'].map(n => file(`src/${n}.js`, '@@ -1,2 +1,2 @@\n-import x from "old";\n+import x from "new";\n keep\n')).join('');
  const m = A.analyze({ diff: d });
  assert.ok(m.groups.some(g => g.kind === 'same' && g.paths.length === 4));
});

test('analyze: reading order covers every file, including cycles no root reaches', () => {
  // a -> b, d -> b, d <-> e  (d and e are only reachable through their cycle)
  const d = added('src/a.js', ["import { b } from './b';", 'export const a = () => b();']) +
    added('src/b.js', ['export function b() { return 1; }']) +
    added('src/d.js', ["import { b } from './b';", "import { e } from './e';", 'export function d() { return b() + e(); }']) +
    added('src/e.js', ["import { d } from './d';", 'export function e() { return d(); }']);
  const m = A.analyze({ diff: d });
  assert.deepEqual([...m.order].sort(), m.files.map(f => f.id).sort());
  const inChapters = m.chapters.flatMap(c => c.members);
  for (const f of m.files) assert.ok(inChapters.includes(f.id), f.path + ' is in a chapter');
});

test('property: order is a permutation of the files on random graphs', () => {
  let s = 7; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let trial = 0; trial < 40; trial++) {
    const n = 2 + Math.floor(r() * 12);
    let d = '';
    for (let i = 0; i < n; i++) {
      const lines = [];
      for (let j = 0; j < n; j++) if (j !== i && r() < 0.25) lines.push(`import { f${j} } from './m${j}';`);
      lines.push(`export function f${i}() { return 1; }`);
      d += added(`src/m${i}.js`, lines);
    }
    const m = A.analyze({ diff: d });
    assert.deepEqual([...new Set(m.order)].sort(), m.files.map(f => f.id).sort(), 'trial ' + trial);
  }
});

test('importsOf: JS line numbers point at the import line', () => {
  const src = "const x = 1;\nimport { useX } from './x';\n\n\nimport y from './y';";
  const im = A.importsOf(src, 'js');
  assert.deepEqual(im.map(i => [i.spec, i.line]), [['./x', 2], ['./y', 5]]);
});

test('importsOf: Python and Go line numbers', () => {
  assert.deepEqual(A.importsOf('x = 1\n\nfrom a.b import c\nimport os\n', 'py').map(i => [i.spec, i.line]), [['a.b', 3], ['os', 4]]);
  const go = 'package main\n\nimport (\n  "fmt"\n  str "strings"\n)\n';
  assert.deepEqual(A.importsOf(go, 'go').map(i => [i.spec, i.line]), [['fmt', 4], ['strings', 5]]);
});

test('parseDiff: an empty line inside a hunk is context, a path may contain " b/"', () => {
  const [f] = A.parseDiff(file('a.js', '@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n'));
  assert.deepEqual(f.hunks[0].lines.map(l => [l.k, l.o, l.n, l.s]), [[' ', 1, 1, 'a'], [' ', 2, 2, ''], ['-', 3, null, 'b'], ['+', null, 3, 'c']]);
  assert.equal(A.parseDiff(file('docs/a b/c.md', '@@ -1 +1 @@\n-x\n+y\n'))[0].path, 'docs/a b/c.md');
});

test('stripComments: quotes and globs in comments or strings never hide code', () => {
  const src = "// don't break\n/* it's \"src/*.js\" */\nimport { a } from './a';\nconst re = /'/; const s = \"/* not a comment */\";\nimport b from './b';\n";
  const out = A.stripComments(src, 'js');
  assert.equal(out.length, src.length); // offsets and line numbers stay put
  assert.ok(out.includes('"/* not a comment */"'));
  assert.deepEqual(A.importsOf(out, 'js').map(i => [i.spec, i.line]), [['./a', 3], ['./b', 5]]);
  const py = 'def f():\n    """It\'s a docstring: import os"""\n    # import sys\n    x = "#not a comment"\nimport json\n';
  assert.deepEqual(A.importsOf(A.stripComments(py, 'py'), 'py').map(i => [i.spec, i.line]), [['json', 5]]);
});

test('analyze: a "/*" inside a string does not swallow the imports after it', () => {
  const d = added('src/a.ts', ["const GLOB = 'src/*.ts'; // it's every source file", "import { helper } from './b';", 'export const run = () => helper();', '/* done */']) +
    added('src/b.ts', ['export function helper() { return 1; }']);
  const m = A.analyze({ diff: d }), path = id => m.files.find(f => f.id === id).path;
  assert.deepEqual(m.edges.map(e => [path(e.from), path(e.to), e.kind]), [['src/a.ts', 'src/b.ts', 'calls']]);
});

test('importsOf: Python parenthesised imports; a file of export lines stays fast', () => {
  assert.deepEqual(A.importsOf('from pkg.mod import (\n    alpha,\n    beta as b,\n)\n', 'py'), [{ spec: 'pkg.mod', names: ['alpha', 'b'], line: 1 }]);
  const src = Array.from({ length: 20000 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const t0 = Date.now();
  assert.deepEqual(A.importsOf(src, 'js'), []);
  assert.ok(Date.now() - t0 < 1500, 'took ' + (Date.now() - t0) + ' ms');
});

test('analyze: every file appears once in the digest and in fingerprints', () => {
  const m = A.analyze({ diff: gen(30, 40) });
  assert.equal(m.files.length, 30);
  assert.equal(new Set(m.files.map(f => f.fp)).size, 30);
  const dg = A.digest(m);
  for (const f of m.files) assert.ok(dg.includes(f.path), f.path + ' in digest');
});

test('performance: 400 files x 200 lines under 3 s, 1500 files under 8 s', { timeout: 60000 }, () => {
  for (const [n, l, budget] of [[400, 200, 3000], [1500, 60, 8000]]) {
    const d = gen(n, l);
    const t = Date.now(); const m = A.analyze({ diff: d }); const ms = Date.now() - t;
    assert.equal(m.files.length, n);
    console.log(`  analyze ${n} files / ${(d.length / 1e6).toFixed(1)} MB: ${ms} ms`);
    assert.ok(ms < budget, `${n} files took ${ms} ms (budget ${budget})`);
  }
});

test('highlight: very long lines stay fast', () => {
  const ctx = {}; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(SRC, 'highlight.js'), 'utf8') + ';this.H = Highlight;', ctx);
  const long = 'x' + ' + y'.repeat(40000); // 160 KB, e.g. a minified bundle line
  const t = Date.now(); ctx.H.lines([long, 'const b = 2;'], 'x.js'); const ms = Date.now() - t;
  assert.ok(ms < 500, `${(long.length / 1000).toFixed(0)} KB line took ${ms} ms`);
  const toks = ctx.H.lines(['const b = 2; // hi'], 'x.js')[0];
  assert.ok(toks.some(t => t[0] === 'tk-kw' && t[1] === 'const'));
});

test('parseDiff: a file that became a symlink is one file, not two with the same path', () => {
  const d = 'diff --git a/LICENSE b/LICENSE\ndeleted file mode 100644\nindex 1..0\n--- a/LICENSE\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-MIT\n-text\n' +
    'diff --git a/LICENSE b/LICENSE\nnew file mode 120000\nindex 0..2\n--- /dev/null\n+++ b/LICENSE\n@@ -0,0 +1 @@\n+../LICENSE\n\\ No newline at end of file\n' +
    file('a.js', '@@ -1 +1 @@\n-x\n+y\n');
  const fs_ = A.parseDiff(d);
  assert.deepEqual(fs_.map(f => [f.path, f.status, f.add, f.del]), [['LICENSE', 'modified', 1, 2], ['a.js', 'modified', 1, 1]]);
  assert.deepEqual(fs_.map(f => f.id), ['f0', 'f1']);
});

// ---------- edits that do not change what runs ----------
const tsFile = (p, minus, plus, ctx = ['  return x;']) => file(p, `@@ -1,${minus.length + ctx.length} +1,${plus.length + ctx.length} @@\n` + minus.map(l => '-' + l).join('\n') + '\n' + plus.map(l => '+' + l).join('\n') + '\n' + ctx.map(l => ' ' + l).join('\n') + '\n');
const neutral = (minus, plus, p = 'src/a.tsx') => A.neutralEdit(A.parseDiff(tsFile(p, minus, plus))[0]);

test('neutralEdit: type annotations, casts, generics, non-null and type imports are "types"', () => {
  assert.equal(neutral(['const f = useCallback((e) => go(e.target.value), [go]);'], ['const f = useCallback((e: ChangeEvent<HTMLInputElement>) => go(e.target.value), [go]);']), 'types');
  assert.equal(neutral(['const f = useCallback(', '  ({ target }) => set(target.value),'], ['const f = useCallback<NonNullable<Props["onChange"]>>(', '  ({ target }: { target: HTMLInputElement }) => set(target.value),']), 'types');
  assert.equal(neutral(['const v = el.value;'], ['const v = (el as HTMLInputElement).value;']), 'types');
  assert.equal(neutral(['go(ref.current.value);'], ['go(ref.current!.value);']), 'types');
  assert.equal(neutral(["import { useState } from 'react';"], ["import { useState, ChangeEvent } from 'react';"]), 'types', 'a name used only in types is dropped by TypeScript');
  assert.equal(neutral(['interface Props {'], ['export interface Props {']), 'types');
  assert.equal(neutral(['  title?: string;'], ['  title?: string | null;']), 'types');
  assert.equal(neutral(['const x = 1;'], ['const x: number = 1;']), 'types');
  assert.equal(neutral(['function f(a) {'], ['function f(a: string): void {']), 'types');
});
test('neutralEdit: whitespace, comments and trailing commas are "format"', () => {
  assert.equal(neutral(['go(a, b);'], ['go(', '  a,', '  b,', ');']), 'format');
  assert.equal(neutral(['go(a); // old note'], ['go(a); // new note']), 'format');
});
test('neutralEdit: changes to what runs are never "types"', () => {
  const runtime = [
    [['set(target.value);'], ['set(Number(target.value));']],
    [['set(localValue);'], ['set(+localValue);']],
    [["sort: { field: '', direction: 'asc' },"], ["sort: { field: 'name', direction: 'asc' },"]],
    [['const o = { a: b, c };'], ['const o = { a: x, c };']],
    [['const o = { a, c };'], ['const o = { a: b, c };']],
    [['const v = cond ? a : b;'], ['const v = cond ? a : c;']],
    [['if (props.destination === "x") {'], ['if (props?.destination === "x") {']],
    [['create({ id, show, type });'], ['create({ id, show });']],
    [["import { useState } from 'react';"], ["import { useState, useMemo } from 'react';", 'const m = useMemo(() => 1, []);']],
    [['go(a);'], ['go(a as any, b);']],
    [['class A { constructor(x: T) {} }'], ['class A { constructor(private x: T) {} }']],
    [['const { a: b = 1 } = o;'], ['const { a: c = 1 } = o;']],
    [['x = a < b;'], ['x = a < c;']]
  ];
  for (const [m, p] of runtime) assert.equal(neutral(m, p), null, p.join(' '));
  assert.equal(neutral(['go(a)'], ['go(a: string)'], 'src/a.js'), null, 'no type syntax in JavaScript files');
});
test('analyze: type-only files form one skim group, listed by number in the digest', () => {
  const d = ['a', 'b', 'c'].map(n => tsFile(`src/${n}.ts`, [`const ${n} = (x) => x;`], [`const ${n} = (x: number) => x;`])).join('') +
    tsFile('src/real.ts', ['set(v);'], ['set(Number(v));']);
  const m = A.analyze({ diff: d });
  const g = m.groups.find(g => g.kind === 'types');
  assert.deepEqual(g.paths, ['src/a.ts', 'src/b.ts', 'src/c.ts']);
  const dg = A.digest(m);
  assert.match(dg, /#3 {2}src\/real\.ts/);
  assert.doesNotMatch(dg, /#0 {2}src\/a\.ts/);
  assert.match(dg, /files: #0-#2/);
  const pf = A.payloadFields(m);
  assert.equal(pf.files[0].neutral, 'types');
  assert.equal(pf.groups.find(x => x.kind === 'types').paths.length, 3);
});

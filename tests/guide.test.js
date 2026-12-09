// The review guide the panel walks: Guide.build (src/guide.js)
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const SRC = process.env.PA_SRC || path.join(__dirname, '..', 'src');
const A = require(path.join(SRC, 'analyzer.js'));
const Guide = require(path.join(SRC, 'guide.js'));

const added = (p, lines) => `diff --git a/${p} b/${p}\nnew file mode 100644\nindex 0000000..2222222\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,${lines.length} @@\n` + lines.map(l => '+' + l).join('\n') + '\n';
const edit = (p, at) => `diff --git a/${p} b/${p}\nindex 1..2 100644\n--- a/${p}\n+++ b/${p}\n@@ -${at},3 +${at},4 @@\n ctx\n+added line\n ctx\n ctx\n`;
const diff = added('src/api.ts', ["import { save } from './store';", 'export const handle = () => save();']) +
  added('src/store.ts', ['export function save() { return 1; }', 'export const other = 2;']) +
  edit('src/util.ts', 40) + edit('README.md', 1) + edit('package-lock.json', 1);
const model = A.analyze({ diff });
const ids = v => [...v.chapters.flatMap(c => c.members)].flatMap(id => v.groups.has(id) ? v.groups.get(id).members : [id]);

test('quick outline: every file is placed exactly once, supporting files go to Skim', () => {
  const v = Guide.build(model, null);
  assert.equal(v.source, 'static');
  assert.deepEqual(ids(v).map(id => v.nodes.get(id).path).sort(), model.files.map(f => f.path).sort());
  const skim = v.chapters.find(c => c.skim);
  assert.ok(skim, 'has a Skim chapter');
  const skimmed = skim.members.flatMap(g => v.groups.get(g).members.map(id => v.nodes.get(id).path));
  assert.ok(skimmed.includes('README.md') && skimmed.includes('package-lock.json'));
  assert.equal(v.order.length, v.stepOf.size);
});

test('Claude guide: ideas, spots kept inside the changed lines, also-files, risks, the rest in "Other changes"', () => {
  const atlas = {
    summary: 'Adds an API that saves.',
    ideas: [{ id: 'save', title: 'Save through the API', what: 'w', files: [
      { path: 'src/api.ts', summary: 'entry', check: 'c', spots: [{ line: 2, end: 9, note: 'calls save' }, { line: 2, note: 'duplicate' }] },
      { path: './src/store.ts', spots: [{ line: 300, note: 'far away' }] }], also: ['src/util.ts', { path: 'nope.ts' }] }],
    skim: [{ title: 'Docs', paths: ['README.md'] }],
    risks: [{ path: 'src/store.ts', line: 1, note: 'r', severity: 'high' }],
    edges: [{ from: 'src/api.ts', to: 'src/store.ts', label: 'save()', why: 'stores it' }]
  };
  const v = Guide.build(model, atlas);
  assert.equal(v.source, 'claude');
  assert.equal(v.ideas.length, 1);
  const idea = v.ideas[0], node = p => v.byPath.get(p);
  assert.deepEqual(idea.members.map(id => v.nodes.get(id).path), ['src/api.ts', 'src/store.ts', 'src/util.ts']);
  assert.equal(idea.main, 2);
  assert.deepEqual(node('src/api.ts').spots.map(s => [s.line, s.end]), [[2, 2]]); // clamped to the hunk, duplicates dropped
  assert.deepEqual(node('src/store.ts').spots.map(s => s.line), [1]);              // moved into the nearest hunk
  assert.ok(node('src/util.ts').quick);
  assert.deepEqual(node('src/store.ts').risks, [{ line: 1, note: 'r', high: true }]);
  const groups = [...v.groups.values()].map(g => [g.title, g.members.map(id => v.nodes.get(id).path)]);
  assert.deepEqual(groups, [['Docs', ['README.md']], ['Other changes', ['package-lock.json']]]);
  const e = v.edges.find(x => x.from === node('src/api.ts').id && x.to === node('src/store.ts').id);
  assert.equal(e.short, 'save()'); assert.equal(e.why, 'stores it');
});

test('defaultSpot and snapSpot on a deleted file use old line numbers', () => {
  const d = 'diff --git a/gone.js b/gone.js\ndeleted file mode 100644\nindex 1..0\n--- a/gone.js\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-a\n-b\n-c\n';
  const v = Guide.build(A.analyze({ diff: d }), null), n = v.byPath.get('gone.js');
  assert.equal(Guide.sideOf(n), 'L');
  assert.deepEqual(Guide.defaultSpot(n), { line: 1, end: 3 });
  assert.deepEqual(Guide.snapSpot(n, 2, 50), { line: 2, end: 3 });
});

test('labels: files that share a name get the folder that tells them apart', () => {
  const l = Guide.labels(['examples/counter/lib/main.dart', 'examples/todos/lib/main.dart', 'lib/src/main.dart', 'a/b.ts', 'c/b.ts', 'solo.ts']);
  assert.deepEqual(Object.fromEntries(l), { 'examples/counter/lib/main.dart': 'counter/…/main.dart', 'examples/todos/lib/main.dart': 'todos/…/main.dart',
    'lib/src/main.dart': 'src/main.dart', 'a/b.ts': 'a/b.ts', 'c/b.ts': 'c/b.ts', 'solo.ts': 'solo.ts' });
  const v = Guide.build(model, null);
  assert.equal(v.byPath.get('src/api.ts').label, 'api.ts');
});

// three files in a chain: route -> service -> repo, plus a second idea that uses the service
const flowDiff = added('src/route.ts', ["import { createOrder } from './service';", 'export const post = (b) => {', '  return createOrder(b);', '};']) +
  added('src/service.ts', ["import { OrderRepo } from './repo';", 'const repo = new OrderRepo();', '', 'export function createOrder(body) {', '  return repo.save(body);', '}']) +
  added('src/repo.ts', ['export class OrderRepo {', '  save(o) {', '    return o;', '  }', '}']) +
  added('src/receipt.ts', ["import { createOrder } from './service';", 'export function sendReceipt(b) {', '  const o = createOrder(b);', '  return o;', '}']);
const flowModel = A.analyze({ diff: flowDiff });
const flowAtlas = {
  ideas: [
    { id: 'orders', title: 'Create orders', files: [{ path: 'src/route.ts' }, { path: 'src/service.ts' }, { path: 'src/repo.ts' }], before: 'POST answered 501', after: 'creates the order' },
    { id: 'receipt', title: 'Email a receipt', files: [{ path: 'src/receipt.ts' }], before: 'only before' }
  ], skim: [], risks: [], edges: [{ from: 'src/route.ts', to: 'src/service.ts', label: 'createOrder()', why: 'hands over the body' }]
};

test('flow: each step knows who calls it and what it calls, with the lines on both ends', () => {
  const v = Guide.build(flowModel, flowAtlas);
  const id = p => v.byPath.get(p).id;
  const svc = Guide.flowOf(v, id('src/service.ts'));
  const from = svc.into.find(x => x.id === id('src/route.ts'));
  assert.ok(from, 'service is called from the route');
  assert.equal(from.line, 3, 'the call is on line 3 of the route (kept although the AI also named this edge)');
  const call = svc.out.find(x => x.id === id('src/repo.ts'));
  assert.ok(call, 'service calls the repo');
  assert.equal(call.line, 5);
  assert.match(call.label, /save/);
  assert.equal(call.to, 2, 'lands on the definition of save in repo.ts');
  const route = Guide.flowOf(v, id('src/route.ts'));
  assert.equal(route.out[0].to, 4, 'createOrder is defined on line 4 of service.ts');
});

test('flow: ideas that call into another idea say they build on it; before/after only as a pair', () => {
  const v = Guide.build(flowModel, flowAtlas);
  const [orders, receipt] = v.ideas;
  assert.deepEqual(receipt.buildsOn.map(d => d.id), ['orders']);
  assert.ok(receipt.buildsOn[0].symbols.includes('createOrder'));
  assert.deepEqual(orders.buildsOn, []);
  assert.equal(orders.before, 'POST answered 501');
  assert.equal(receipt.before, '', 'no after, so no before either');
});

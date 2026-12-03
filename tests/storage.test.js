// Forgetting old PRs in chrome.storage (src/panel/gc.js). The module has no imports, so it runs here as plain code.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path'), fs = require('fs'), vm = require('vm');
const SRC = process.env.PA_SRC || path.join(__dirname, '..', 'src');
const code = fs.readFileSync(path.join(SRC, 'panel', 'gc.js'), 'utf8').replace(/^export /gm, '');
const gc = vm.runInNewContext(code + '\n;({ gcPlan, seedIndex, prKeys, MAX_PRS, MAX_AGE })');
const DAY = 864e5, now = 1e12;
const plain = x => JSON.parse(JSON.stringify(x)); // values from the vm context have its own Array and Object

test('gcPlan keeps recent PRs and drops all four keys of old ones', () => {
  const plan = plain(gc.gcPlan({ 'o/r#1': now - DAY, 'o/r#2': now - 100 * DAY, 'o/r#3': now }, now));
  assert.deepEqual(Object.keys(plan.index).sort(), ['o/r#1', 'o/r#3']);
  assert.deepEqual(plan.drop, ['pa:o/r#2', 'pa:visited:o/r#2', 'pa:sel:o/r#2', 'pa:ghv:o/r#2']);
});

test('gcPlan keeps only the most recently opened when there are too many', () => {
  const index = Object.fromEntries(Array.from({ length: 5 }, (_, i) => ['o/r#' + i, now - i * 1000]));
  const plan = plain(gc.gcPlan(index, now, 3));
  assert.deepEqual(Object.keys(plan.index), ['o/r#0', 'o/r#1', 'o/r#2']);
  assert.equal(plan.drop.length, 8);
});

test('seedIndex dates PRs by their saved guide and ignores global keys', () => {
  const index = plain(gc.seedIndex({
    'pa:settings': {}, 'pa:runs': [], 'pa:index': {},
    'pa:visited:o/r#1': { rv: {} }, 'pa:o/r#1': { savedAt: now - 5 * DAY },
    'pa:sel:o/r#2': 'x', 'pa:ghv:a-b/c.d#30': {}
  }, now));
  assert.deepEqual(index, { 'o/r#1': now - 5 * DAY, 'o/r#2': now, 'a-b/c.d#30': now });
  assert.ok(gc.MAX_PRS > 0 && gc.MAX_AGE > 0);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const demo = path.join(__dirname, '../docs/demo');
for (const size of [17, 2000]) test('checkout sample covers ' + size + ' distinct paths', () => {
  const window = { top: { location: { search: size === 17 ? '?size=17' : '' } } };
  for (const file of ['fixture.js', 'large.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(demo, file), 'utf8'), {window, URLSearchParams});
  }
  const d = window.PA_DEMO;
  const model = require('../docs/demo/ext/src/analyzer').analyze({diff:d.diff});
  const v = require('../docs/demo/ext/src/guide').build(model, d.atlas);
  assert.equal(model.files.length, size);
  assert.equal(v.byPath.size, size);
  assert.equal(v.ideas.reduce((n,c) => n+c.main,0), 11);
  assert.equal(v.ideas.reduce((n,c) => n+c.members.length-c.main,0), 3);
  const skim = [...v.groups.values()].flatMap(g => g.members);
  assert.equal(skim.length, size-14);
  assert.equal(new Set([...skim,...v.ideas.flatMap(c=>c.members)]).size,size);
  if(size===2000) assert.ok(v.byPath.has('fixtures/checkout/merchant-1983.json'));
});

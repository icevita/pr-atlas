'use strict';
/* PR Atlas for Teams: the same quick outline the extension builds in the browser, for a diff in CI.
 * Usage: node ci/payload.js <diff file>   → JSON on stdout: files, mechanical groups, digest (hints for the AI),
 * key (fingerprint of the whole diff) and fps (one fingerprint per file, to tell which files a new commit changed). */
const fs = require('fs'), path = require('path');
const Analyzer = require(path.join(__dirname, '..', 'src', 'analyzer.js'));
const diff = fs.readFileSync(process.argv[2], 'utf8');
const model = Analyzer.analyze({ diff });
process.stdout.write(JSON.stringify({
  key: model.key,
  fps: Object.fromEntries(model.files.map(f => [f.path, f.fp])),
  files: model.files.map(f => ({ path: f.path, status: f.status, add: f.add, del: f.del, role: f.role })),
  groups: (model.groups || []).map(g => ({ id: g.id, title: g.title, note: g.note, paths: g.paths })),
  digest: Analyzer.digest(model)
}));

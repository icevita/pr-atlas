// Synthetic big PR: N files of about L lines each, with cross-file imports and many definitions.
module.exports = function gen(N, L, seed = 1) {
  let s = seed; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let diff = '';
  for (let i = 0; i < N; i++) {
    const p = `src/mod${i % 20}/file${i}.ts`;
    const lines = [];
    for (let k = 0; k < 5; k++) { const j = Math.floor(r() * N); lines.push(`import { fn${j}_0, Cls${j} } from '../mod${j % 20}/file${j}';`); }
    let n = 0;
    while (lines.length < L) {
      lines.push(`export function fn${i}_${n}(a: number, b: string): number {`);
      lines.push(`  const x = fn${Math.floor(r() * N)}_0(a) + helper${n}(b);`);
      lines.push(`  return x * ${n};`);
      lines.push(`}`);
      lines.push(`export const value${i}_${n} = { key: 'v', other: [1, 2, 3] };`);
      n++;
    }
    diff += `diff --git a/${p} b/${p}\nindex 111..222 100644\n--- a/${p}\n+++ b/${p}\n@@ -1,${L} +1,${L} @@\n`;
    diff += lines.map((l, k) => (k % 3 === 0 ? '-' + l + '\n+' + l : k % 3 === 1 ? '+' + l : ' ' + l)).join('\n') + '\n';
  }
  return diff;
};

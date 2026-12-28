/**
 * The parts CI runs beside each other together are the whole suite: every unit / browser test file and every block of the API test is in exactly one part,
 * whatever the number of parts; what a block needs from an earlier one comes with it. Run: npm run test:unit
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

let passed = 0;
const check = (ok: unknown, label: string, extra?: unknown) => { if (!ok) { console.error('not ok -', label, extra ?? ''); process.exitCode = 1; throw new Error(label); } passed++; console.log('ok -', label); };
// the runners are plain Node files and are loaded as they are, not bundled into this test
const load = (f: string): Promise<any> => import(new URL(`supabase/tests/${f}`, `file://${process.cwd()}/`).href);

const names = (part: string) => execFileSync('bash', ['supabase/tests/run-unit.sh'], { env: { ...process.env, UNIT_LIST: '1', UNIT_SHARD: part }, encoding: 'utf8' }).trim().split('\n');
const all = names('1/1');
check(all.length > 350 && new Set(all).size === all.length, 'the unit and browser suite lists every test once', all.length);
for (const n of [2, 5, 9]) {
  const parts = Array.from({ length: n }, (_, i) => names(`${i + 1}/${n}`));
  check([...parts.flat()].sort().join() === [...all].sort().join(), `${n} parts together are the whole unit and browser suite, no test twice`);
}
const { weight } = await load('run-unit-tests.mjs');
const load5 = Array.from({ length: 5 }, (_, i) => names(`${i + 1}/5`).reduce((s, n) => s + weight(n), 0));
check(Math.max(...load5) - Math.min(...load5) < 15, 'five parts carry about the same work', load5);

const runner = readFileSync('supabase/tests/run.sh', 'utf8');
const leaves = readFileSync('supabase/tests/sql-leaf-files.txt', 'utf8').trim().split('\n');
check(new Set(leaves).size === leaves.length && leaves.every(l => runner.split(`supabase/tests/${l}.sql`).length === 2), 'every database file that may run beside the others is one file of run.sh', leaves);

const api = await load('api-part.mjs');
const source = readFileSync('supabase/tests/api_integration.test.ts', 'utf8');
const { lines, blocks } = api.blocksOf(source);
check(blocks.length > 150, 'the API test has its feature blocks', blocks.length);
for (const n of [2, 4, 7]) {
  const part: number[] = api.split(blocks, n);
  check(part.length === blocks.length && new Set(part).size === n && part.every(p => p >= 1 && p <= n), `each API block is in exactly one of ${n} parts, and no part is empty`);
}
const runs = Array.from({ length: 4 }, (_, i) => api.partOf(source, i + 1, 4).text.split('\n'));
check(runs.every(t => t.length === lines.length), 'a part keeps the line numbers of the file');
const beginning = lines.slice(0, blocks[0].from).join('\n');
check(runs.every(t => t.slice(0, blocks[0].from).join('\n') === beginning), 'every part runs the whole shared beginning');
check(blocks.every((b: any) => runs.some(t => t[b.from] !== 'if (false) {')), 'every API block runs in some part');
const needs = api.needsOf(lines, blocks);
check(runs.every(t => blocks.every((b: any, i: number) => t[b.from] === 'if (false) {' || [...needs[i]].every((n: any) => t[blocks[n].from] !== 'if (false) {'))), 'a block never runs without the earlier blocks it needs');
const small = api.blocksOf("start();\n{\n  // first\n  tokens.set('x', 1);\n}\n{\n  api('x', 'GET', '/a');\n  check(1, 'second: works');\n}\n{\n  // third\n  // needs: second: w\n}\nend();\n");
check(JSON.stringify(api.needsOf(small.lines, small.blocks).map((s: Set<number>) => [...s])) === '[[],[0],[1]]', 'people are followed to the block that made them, and "needs:" to the block it names');
console.log(`=== ${passed} CI PART CHECKS PASSED ===`);

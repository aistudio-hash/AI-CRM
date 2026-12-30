// Runs the unit and browser tests that run-unit.sh lists: `node supabase/tests/run-unit-tests.mjs <name> <name> ...`.
//   UNIT_SHARD=2/4   only the second of four parts (CI runs the parts beside each other). Every test is in exactly one part, whatever the number.
//   UNIT_JOBS=2      this many tests at a time (default 1, as before). The output of a test is printed whole when it ends, never mixed.
//   UNIT_LIST=1      print the names of the part and stop.
// The parts are balanced with unit-durations.json (seconds in CI, tests of 2 s or more; a test it does not know counts as 1.5 s). It only balances: a
// name missing from it still runs. A failing test does not stop the others; the run then fails and names them at the end.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { build } from 'esbuild';

const seconds = JSON.parse(readFileSync(new URL('./unit-durations.json', import.meta.url), 'utf8'));
export const weight = name => seconds[name] ?? 1.5;

/** The longest first, each to the part with the least work so far: the same answer on every machine for the same names and count. */
export function partOf(names, index, count) {
  const parts = Array.from({ length: count }, () => ({ sum: 0, names: [] }));
  for (const n of [...new Set(names)].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1))) {
    const p = parts.reduce((x, y) => (y.sum < x.sum ? y : x)); p.sum += weight(n); p.names.push(n);
  }
  return parts[index - 1].names;
}

/** The browser API client and what imports it read Vite's import.meta.env (empty in Node). */
const VITE_ENV = new Set(['api_client_cache', 'realtime_shared', 'chat_live', 'field_visit_tracking', 'field_visit_timeline', 'ai_website_onboarding', 'session_persistence', 'sample_sheets', 'sales_head_nav', 'client_meetings', 'task_tracker',
  'notification_open', 'crocodial_runtime', 'incentive_claims_client', 'environment_banner', 'telecaller_ba_sync']);

async function run(name) {
  const page = `supabase/tests/${name}.test.mjs`, logic = `supabase/tests/${name}.test.ts`, started = Date.now();
  let file = page, out = '';
  if (!existsSync(page)) {
    // the bundle runs from the repository root, so that package imports resolve
    file = `./.unit_${name}.tmp.mjs`;
    try {
      await build({ entryPoints: [logic], bundle: true, platform: 'node', format: 'esm', packages: 'external', outfile: file, logLevel: 'warning', define: VITE_ENV.has(name) ? { 'import.meta.env': '{}' } : {} });
    } catch (e) { return { name, ok: false, out: `${e?.message ?? e}\n`, s: (Date.now() - started) / 1000 }; }
  }
  const code = await new Promise(done => {
    const p = spawn(process.execPath, [file], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d));
    p.on('error', e => { out += String(e); done(1); }); p.on('close', c => done(c ?? 1));
  });
  if (file !== page) rmSync(file, { force: true });
  return { name, ok: code === 0, out, s: (Date.now() - started) / 1000 };
}

if (process.argv[1]?.endsWith('run-unit-tests.mjs')) {
  const all = process.argv.slice(2).filter(n => existsSync(`supabase/tests/${n}.test.ts`) || existsSync(`supabase/tests/${n}.test.mjs`));
  const m = /^(\d+)\/(\d+)$/.exec(process.env.UNIT_SHARD || '1/1');
  if (!m || +m[1] < 1 || +m[1] > +m[2]) { console.error(`UNIT_SHARD must look like 2/4, not ${process.env.UNIT_SHARD}`); process.exit(2); }
  const names = +m[2] === 1 ? [...new Set(all)] : partOf(all, +m[1], +m[2]);
  if (process.env.UNIT_LIST) { console.log(names.join('\n')); process.exit(0); }
  const jobs = Math.max(1, Number(process.env.UNIT_JOBS) || 1), done = [], queue = [...names], from = Date.now();
  await Promise.all(Array.from({ length: jobs }, async () => {
    for (let n = queue.shift(); n; n = queue.shift()) {
      const r = await run(n); done.push(r);
      process.stdout.write(`=== ${r.name} (${r.s.toFixed(1)} s)${r.ok ? '' : ' FAILED'}\n${r.out}${r.out.endsWith('\n') ? '' : '\n'}`);
    }
  }));
  const failed = done.filter(r => !r.ok).map(r => r.name);
  console.log(`\n${done.length} test files (part ${m[1]} of ${m[2]}, ${jobs} at a time) in ${((Date.now() - from) / 1000).toFixed(0)} s. Slowest: ${[...done].sort((a, b) => b.s - a.s).slice(0, 8).map(r => `${r.name} ${r.s.toFixed(0)} s`).join(', ')}`);
  if (failed.length || done.length !== names.length) { console.error(`FAILED TEST FILES: ${failed.join(', ')}`); process.exit(1); }
}

/**
 * src/lib/sharedLoad.ts: several parts of a screen that ask for the same list at the same moment share one download; nothing is kept
 * once it ends; a "fresh" request never joins a download that started before it; different keys never share; a failed download is not
 * handed to the next request. Also: the ticket and task hooks go through it, and a reload after the person's own change is fresh.
 */
import { readFileSync } from 'node:fs';
import { sharedLoad } from '../../src/lib/sharedLoad.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
const later = <T>(v: T, ms = 20) => new Promise<T>(r => setTimeout(() => r(v), ms));

{
  let calls = 0;
  const load = () => { calls += 1; return later({ n: calls }); };
  const [a, b, c] = await Promise.all([sharedLoad('k', load), sharedLoad('k', load), sharedLoad('k', load)]);
  check(calls === 1 && a === b && b === c, 'three requests for the same key at the same moment make one download', calls);
  const d = await sharedLoad('k', load);
  check(calls === 2 && d.n === 2, 'nothing is kept after it ends: the next request downloads again', calls);
}
{
  let calls = 0;
  const load = () => { calls += 1; return later(calls); };
  const [a, b] = await Promise.all([sharedLoad('x', load), sharedLoad('y', load)]);
  check(calls === 2 && a !== b, 'different keys never share');
}
{
  // a download is under way; the person changes something; the reload that follows must not get the older download
  let calls = 0;
  const load = () => { calls += 1; const mine = calls; return later(mine, mine === 1 ? 60 : 10); };
  const before = sharedLoad('f', load);
  const afterChange = sharedLoad('f', load, true);
  const joiner = sharedLoad('f', load);
  const [x, y, z] = await Promise.all([before, afterChange, joiner]);
  check(x === 1 && y === 2, 'a fresh request starts its own download instead of joining an older one', [x, y]);
  check(z === 2, 'and a request made after it joins the fresh one, not the older one', z);
  check(calls === 2, 'two downloads in all', calls);
  const again = await sharedLoad('f', load);
  check(again === 3, 'the older download ending did not disturb the bookkeeping');
}
{
  let calls = 0;
  const load = () => { calls += 1; return calls === 1 ? Promise.reject(new Error('down')) : later('ok'); };
  const [a, b] = await Promise.allSettled([sharedLoad('e', load), sharedLoad('e', load)]);
  check(a.status === 'rejected' && b.status === 'rejected' && calls === 1, 'everybody who shared a failed download hears about it');
  check((await sharedLoad('e', load)) === 'ok', 'and the next request tries again');
}

const support = readFileSync('src/lib/support.ts', 'utf8');
check(/sharedLoad\(`tickets:\$\{teamKey \?\? '\*'\}`, \(\) => fetchTickets\(teamIds\), fresh\)/.test(support), 'the tickets hook shares its download per team selection');
check(/const reload = useCallback\(\(\): Promise<void> => run\(true\)/.test(support), 'a reload the screen asks for after an action is fresh');
check(/useRealtime\('support_ticket_reads', \(\) => void reloadReads\(\)\)/.test(support), 'marking a ticket read re-reads the read markers only');
const tasks = readFileSync('src/lib/workTasks.ts', 'utf8');
check(/sharedLoad\(`work-tasks:\$\{changeCount\}`, fetchWorkTasks\)/.test(tasks), 'the tasks hook shares its download');
check(/if \(fresh\) changeCount \+= 1;/.test(tasks) && /changeCount \+= 1;\n\s*window\.dispatchEvent\(new Event\(WORK_TASKS_CHANGED_EVENT\)\)/.test(tasks),
  'a change made in this tab is never answered with a download that started before it');

console.log(`=== ${passed} SHARED LOAD CHECKS PASSED ===`);

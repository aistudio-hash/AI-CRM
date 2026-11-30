/**
 * Demo pipeline, phase 4 (20270318000100): the language gap CSV (every row of the period, headings, escaping, and no spreadsheet formula
 * from a value), the performance query's paging, and recording a language nobody speaks when a telecaller searches. Run: npm run test:unit
 */
import { DemoPipelineService } from '../../server/services/DemoPipelineService.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
const LEAD = '11111111-1111-4111-8111-111111111111';
const calls: any[] = [];
const repo = {
  languageGap: async (from: string | null, to: string | null, offset: number, limit: number) => {
    calls.push({ gap: [from, to, offset, limit] });
    return { from: '2026-11-03', to: '2026-11-30', previousFrom: '2026-10-06', previousTo: '2026-11-02', total: 2,
      rows: [{ language: 'ml', country: 'IN', interpretedDemos: 4, interpretedBefore: 1, unmetRequests: 7, unmetBefore: 2, leadsWaiting: 12, baSpeakers: 0, need: 23 },
             { language: '=cmd', country: null, interpretedDemos: 0, interpretedBefore: 0, unmetRequests: 1, unmetBefore: 0, leadsWaiting: 0, baSpeakers: 0, need: 1 }] };
  },
  performance: async (...a: unknown[]) => { calls.push({ perf: a }); return { rows: [] }; },
  candidates: async () => ['ba1'],
  slots: async () => ({ slots: [] }),
  logLanguageRequest: async (...a: unknown[]) => { calls.push({ log: a }); throw new Error('database busy'); }
};
const svc = new DemoPipelineService(repo as never, async () => ({}), async () => undefined);

console.log('--- the language gap CSV');
{
  const f = await svc.languageGapCsv({ from: '2026-11-03', to: '2026-11-30' });
  const lines = f.csv.trim().split('\r\n');
  check(f.fileName === 'language-gap-2026-11-03-to-2026-11-30.csv', 'the file is named after the period', f.fileName);
  check(lines[0].startsWith('Language,Country,Demos with an interpreter') && lines.length === 3, 'a heading row and every row of the period', lines);
  check(lines[1] === 'ml,IN,4,1,7,2,12,0', 'the figures, the period before beside each', lines[1]);
  check(lines[2].startsWith(`"'=cmd"`), 'a value that would start a spreadsheet formula is quoted and made text', lines[2]);
  check(calls.some(c => c.gap && c.gap[2] === 0 && c.gap[3] === 1000), 'the export asks for all rows, not one page');
}
console.log('--- paging and the hiring signal');
{
  await svc.performance({ role: 'BA', page: '3', pageSize: '20' });
  check(calls.some(c => c.perf && c.perf[0] === 'BA' && c.perf[3] === 40 && c.perf[4] === 20), 'page 3 of 20 starts at 40');
  let err: unknown = null;
  try { await svc.performance({ role: 'EVERYONE' }); } catch (e) { err = e; }
  check(err !== null, 'an unknown role is refused');
  const r = await svc.slots(LEAD, { serviceCode: 'STARTER', language: 'ml', clientTimezone: 'Asia/Kolkata' });
  check(calls.some(c => c.log && c.log[2] === 'ml') && Array.isArray(r.slots), 'a search in a language is recorded, and a recording failure never fails the search');
}
console.log(`=== ALL DEMO PERFORMANCE UNIT TESTS PASSED (${passed}) ===`);

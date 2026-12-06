/**
 * Lead tag counts in one query (API-02, migration 20270410000100): the list's filters are handed to public.lead_tag_counts as the list
 * query uses them; the queue filters, and a database where the function is not there yet, are counted tag by tag as before; a database
 * error is not hidden. The numbers themselves, against the list: supabase/tests/api_integration.test.ts ("lead tag counts").
 */
import { PipelineRepository, tagCountFilters } from '../../server/repositories/PipelineRepository.js';
import { PipelineService } from '../../server/services/PipelineService.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const ME = '11111111-1111-4111-8111-111111111111';
const T1 = '22222222-2222-4222-8222-222222222222';
const T2 = '33333333-3333-4333-8333-333333333333';
const DEPT = '44444444-4444-4444-8444-444444444444';
const TEAM = '55555555-5555-4555-8555-555555555555';
const base = { stage: 'LEAD', sort: 'newest' } as const;

// ---- the filters, as the list query uses them
check(same(tagCountFilters({ ...base }, ME), { stage: 'LEAD' }), 'no filter: the stage only');
const all = tagCountFilters({
  ...base, mine: true, ownerId: ME, search: '50%_off\\', service: 'BLUE_TICK', source: 'Instagram', leadStatus: 'NEW',
  leadStatuses: ['INTERESTED', 'READY_TO_BUY'], crocStatuses: ['Follow-Up', 'follow-up', 'Interested'], crocConnectionId: T1, crocBranchId: 121,
  createdFrom: '2026-12-01', createdTo: '2026-12-31', teamId: TEAM, noFollowUp: true, followUpFrom: '2026-12-01T00:00:00.000Z',
  followUpTo: '2026-12-02T00:00:00.000Z', payment: 'OVERDUE', accounts: 'RETURNED'
} as any, ME, undefined, '2026-12-06');
check(same(all, {
  stage: 'LEAD', mineId: ME, ownerId: ME, searchPattern: '%50\\%\\_off\\\\%', service: 'BLUE_TICK', source: 'Instagram', leadStatus: 'NEW',
  leadStatuses: ['INTERESTED', 'READY_TO_BUY'], crocStatuses: ['Follow-Up', 'follow-up', 'Interested', 'interested'], crocConnectionId: T1, crocBranchId: 121,
  createdFrom: '2026-12-01T00:00:00+05:30', createdTo: '2027-01-01T00:00:00+05:30', teamId: TEAM, noFollowUp: true,
  followUpFrom: '2026-12-01T00:00:00.000Z', followUpTo: '2026-12-02T00:00:00.000Z', payment: 'OVERDUE', today: '2026-12-06', accounts: 'RETURNED'
}), 'every filter: the same values as the list (escaped search, India days, statuses as stored and in lower case, the payment day)', all);
check(same(tagCountFilters({ ...base, departmentId: DEPT } as any, ME), { stage: 'LEAD', departmentId: DEPT }), 'a department');
check(same(tagCountFilters({ ...base, departmentId: DEPT, division: 'SALES' } as any, ME, [TEAM]), { stage: 'LEAD', teamIds: [TEAM] }),
  'a division: its teams (looked up once by the service), not the department');
check(tagCountFilters({ ...base, departmentId: DEPT, division: 'SALES' } as any, ME) === null, 'a division whose teams were not looked up: not grouped');
for (const k of ['onboarding', 'review', 'forwarded', 'intake', 'addons', 'handover', 'handoverMine']) {
  check(tagCountFilters({ ...base, [k]: k === 'forwarded' || k === 'intake' || k === 'addons' ? true : 'X' } as any, ME) === null, `queue filter ${k}: counted tag by tag`);
}

// ---- the repository: the function's answer, a database without it, a real error
const fakeDb = (answer: { data?: unknown; error?: { code?: string; message: string } }) => {
  const calls: { fn: string; args: any }[] = [];
  return { calls, db: { rpc: async (fn: string, args: unknown) => { calls.push({ fn, args }); return { data: answer.data ?? null, error: answer.error ?? null }; } } as any };
};
{
  const f = fakeDb({ data: { [T1]: '4' } });
  const out = await new PipelineRepository(f.db).tagCountsGrouped({ ...base } as any, ME, [T1, T2]);
  check(same(out, { [T1]: 4, [T2]: 0 }), 'every tag asked for is answered, in order, with 0 for a tag no lead has', out);
  check(f.calls.length === 1 && f.calls[0].fn === 'lead_tag_counts' && same(f.calls[0].args, { p_tags: [T1, T2], p: { stage: 'LEAD' } }), 'one call for all the tags', f.calls);
}
for (const error of [{ code: 'PGRST202', message: 'Could not find the function public.lead_tag_counts' }, { code: '42883', message: 'function does not exist' }]) {
  const out = await new PipelineRepository(fakeDb({ error }).db).tagCountsGrouped({ ...base } as any, ME, [T1]);
  check(out === null, `before the migration (${error.code}): null, so the service counts tag by tag`);
}
{
  const f = fakeDb({});
  const out = await new PipelineRepository(f.db).tagCountsGrouped({ ...base, onboarding: 'GET_STARTED' } as any, ME, [T1]);
  check(out === null && f.calls.length === 0, 'a queue filter: the database is not asked');
}
{
  let thrown: any = null;
  try { await new PipelineRepository(fakeDb({ error: { code: '42501', message: 'permission denied for function lead_tag_counts' } }).db).tagCountsGrouped({ ...base } as any, ME, [T1]); }
  catch (e) { thrown = e; }
  check(thrown && thrown.code === 'FORBIDDEN', 'any other database error is not hidden (no silent fall-back)', thrown);
}

// ---- the service: grouped first, tag by tag only when it cannot be
const fakeRepo = (grouped: Record<string, number> | null, teams?: string[]) => {
  const calls: string[] = [];
  const repo = {
    divisionTeamIds: async () => { calls.push('teams'); return teams ?? []; },
    tagCountsGrouped: async () => { calls.push('grouped'); return grouped; },
    list: async (q: any) => { calls.push(`list:${q.leadTagIds[0]}`); return { items: [], page: 1, pageSize: 1, total: q.leadTagIds[0] === T1 ? 2 : 0 }; }
  };
  return { calls, svc: new PipelineService(repo as any, {} as any, {} as any) };
};
const actor = { id: ME } as any;
{
  const f = fakeRepo({ [T1]: 7, [T2]: 0 });
  const out = await f.svc.tagCounts(actor, { stage: 'LEAD', countTags: `${T1},${T2}` });
  check(same(out, { [T1]: 7, [T2]: 0 }) && same(f.calls, ['grouped']), 'grouped: one query, no count per tag', f.calls);
}
{
  const f = fakeRepo(null);
  const out = await f.svc.tagCounts(actor, { stage: 'LEAD', countTags: `${T1},${T2}` });
  check(same(out, { [T1]: 2, [T2]: 0 }) && same(f.calls, ['grouped', `list:${T1}`, `list:${T2}`]), 'not grouped: one count per tag, as before', f.calls);
}
{
  const f = fakeRepo({ [T1]: 1 }, []);
  const out = await f.svc.tagCounts(actor, { stage: 'LEAD', departmentId: DEPT, division: 'SALES', countTags: `${T1},${T2}` });
  check(same(out, { [T1]: 0, [T2]: 0 }) && same(f.calls, ['teams']), 'a division with no team: 0 for every tag, nothing else asked', f.calls);
}

console.log(`=== ${passed} LEAD TAG COUNTS CHECKS PASSED ===`);

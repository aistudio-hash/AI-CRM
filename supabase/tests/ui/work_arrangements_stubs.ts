// A stand-in Supabase client for the Work arrangements browser test: the functions of migration 20270413000100 over an in-page list,
// with the rules the screen depends on (HR cannot set their own, a dry run writes nothing, a batch is all or nothing and keyed by its id).
import { arrangementProblems, cleanDraft } from '../../../src/lib/workArrangementRules';

const calls: { fn: string; args: any }[] = [];
(window as any).__calls = calls;
const cfg = () => (window as any).__wa ?? { installed: true };
const TODAY = '2026-12-07';
const offices = [
  { id: 'o-pune', code: 'PUNE', name: 'Digitree Pune Office', ready: true },
  { id: 'o-ulwe', code: 'ULWE', name: 'Amuwa Ulwe Head Office', ready: false }
];
const depts = { wab: { id: 'd-wab', name: 'Wabastore', slug: 'wabastore' }, dig: { id: 'd-dig', name: 'Digitree Infotech', slug: 'digitree' }, hr: { id: 'd-hr', name: 'HR', slug: 'hr' } };
const people = [
  { profileId: 'me', name: 'Hema HR Assistant', designation: 'HR Assistant', department: depts.hr },
  { profileId: 'p1', name: 'Aarti Sales', designation: 'Sales Executive', department: depts.wab },
  { profileId: 'p2', name: 'Bina Developer', designation: 'Developer', department: depts.dig },
  { profileId: 'p3', name: 'Chetan Designer', designation: 'Designer', department: depts.dig },
  { profileId: 'p4', name: 'Deepak Tester', designation: 'Tester', department: depts.dig }
];
const versions: Record<string, any[]> = {};
const batches: Record<string, any> = {};
const office = (id: string | null) => offices.find(o => o.id === id) ?? null;
const live = (pid: string) => (versions[pid] ?? []).filter(v => !v.supersededAt);
const current = (pid: string) => live(pid).filter(v => v.effectiveFrom <= TODAY && (!v.effectiveTo || v.effectiveTo >= TODAY)).pop() ?? null;
const next = (pid: string) => live(pid).filter(v => v.effectiveFrom > TODAY)[0] ?? null;
const fail = (message: string, code = 'P0001') => ({ data: null, error: { message, code } });
const ok = (data: any) => ({ data: JSON.parse(JSON.stringify(data)), error: null });
const shape = (a: any) => JSON.stringify([a.p_arrangement, a.p_primary_office, [...(a.p_extra_offices ?? [])].sort(), a.p_remote_days, a.p_field_punch_out_allowed]);
const vShape = (v: any) => JSON.stringify([v.arrangement, v.primaryOffice?.id ?? null, v.extraOffices.map((o: any) => o.id).sort(), v.remoteDays, v.fieldPunchOutAllowed]);
const problems = (a: any) => arrangementProblems(cleanDraft({ arrangement: a.p_arrangement, primaryOffice: a.p_primary_office, extraOffices: a.p_extra_offices ?? [],
  remoteDays: a.p_remote_days ?? [], fieldPunchOutAllowed: a.p_field_punch_out_allowed, effectiveFrom: a.p_effective_from, reason: a.p_reason }), TODAY);
function apply(pid: string, a: any, batch: string | null) {
  const cur = live(pid).filter(v => v.effectiveFrom <= a.p_effective_from).pop();
  if (cur && vShape(cur) === shape(a) && !cur.effectiveTo && !live(pid).some(v => v.effectiveFrom > a.p_effective_from)) return { outcome: 'UNCHANGED', policy: cur };
  const list = (versions[pid] ??= []);
  const v = {
    id: `v-${pid}-${list.length + 1}`, version: list.length + 1, arrangement: a.p_arrangement, primaryOffice: office(a.p_primary_office),
    extraOffices: (a.p_extra_offices ?? []).map(office), remoteDays: a.p_remote_days ?? [], fieldPunchOutAllowed: a.p_field_punch_out_allowed,
    enforcement: 'SHADOW', remoteLocationVerification: false, effectiveFrom: a.p_effective_from, effectiveTo: null, reason: a.p_reason,
    setBy: { id: 'me', name: 'Hema HR Assistant' }, setAt: '2026-12-07T06:00:00Z', supersededAt: null, batchId: batch
  };
  for (const o of live(pid)) {
    if (o.effectiveFrom >= v.effectiveFrom) o.supersededAt = '2026-12-07T06:00:00Z';
    else if (!o.effectiveTo || o.effectiveTo >= v.effectiveFrom) o.effectiveTo = '2026-12-06';
  }
  list.push(v);
  return { outcome: 'CREATED', policy: v };
}

async function rpc(fn: string, args: any = {}) {
  calls.push({ fn, args });
  await new Promise(r => setTimeout(r, 30));
  const c = cfg();
  if (!c.installed) return fail(`Could not find the function public.${fn} in the schema cache`, 'PGRST202');
  if (c.forbidden) return fail('FORBIDDEN: Only company HR and the Managing Director can see or set work arrangements.', '42501');
  switch (fn) {
    case 'attendance_policies_list': {
      const rows = people.map(p => ({ ...p, current: current(p.profileId), next: next(p.profileId) }));
      const q = (args.p_search ?? '').toLowerCase();
      const scoped = rows.filter(r => (!args.p_department || r.department.id === args.p_department)
        && (!q || r.name.toLowerCase().includes(q) || (r.designation ?? '').toLowerCase().includes(q)));
      const f = args.p_filter;
      const filtered = scoped.filter(r => f === 'ALL' || (f === 'UNCONFIGURED' && !r.current) || (f === 'CONFIGURED' && !!r.current) || r.current?.arrangement === f);
      return ok({ today: TODAY, me: 'me', counts: { total: scoped.length, configured: scoped.filter(r => r.current).length, unconfigured: scoped.filter(r => !r.current).length },
        total: filtered.length, rows: filtered.slice(args.p_offset, args.p_offset + args.p_limit), offices, departments: Object.values(depts) });
    }
    case 'attendance_policy_history': return ok([...(versions[args.p_profile] ?? [])].reverse());
    case 'attendance_policy_set': {
      if (args.p_profile === 'me') return fail('FORBIDDEN: Another HR member must set your own work arrangement.', '42501');
      const p = problems(args); if (p.length) return fail(`VALIDATION_ERROR: ${p[0]}`);
      const done = live(args.p_profile).find(v => v.requestId === args.p_request);
      if (done) return ok({ outcome: 'CREATED', policy: done, repeated: true });
      const r = apply(args.p_profile, args, null);
      (r.policy as any).requestId = args.p_request;
      return ok(r);
    }
    case 'attendance_policy_clear': {
      const had = live(args.p_profile).length;
      for (const o of live(args.p_profile)) { if (o.effectiveFrom >= args.p_effective_from) o.supersededAt = 'x'; else o.effectiveTo = '2026-12-06'; }
      return ok({ outcome: had ? 'CLEARED' : 'UNCHANGED' });
    }
    case 'attendance_policies_bulk_set': {
      const p = problems(args); if (p.length) return fail(`VALIDATION_ERROR: ${p[0]}`);
      const refuse: string[] = c.refuse ?? [];
      const ids: string[] = [...new Set<string>(args.p_profiles)];
      if (args.p_dry_run) {
        const rows = ids.map(id => {
          const person = people.find(x => x.profileId === id);
          const problem = refuse.includes(id) ? 'Not found or not active.' : id === 'me' ? 'Another HR member must set your own work arrangement.' : null;
          const cur = current(id);
          const change = problem ? 'REFUSED' : cur && vShape(cur) === shape(args) ? 'UNCHANGED' : 'NEW';
          return { profileId: id, name: person?.name ?? null, problem, before: cur, change };
        });
        return ok({ dryRun: true, rows, new: rows.filter(r => r.change === 'NEW').length, unchanged: rows.filter(r => r.change === 'UNCHANGED').length,
          refused: rows.filter(r => r.change === 'REFUSED').length });
      }
      if (batches[args.p_batch]) return ok({ ...batches[args.p_batch], repeated: true });
      const bad = ids.find(id => refuse.includes(id));
      if (bad) return fail('NOT_FOUND: That employee was not found or is not active.', 'P0002');
      const results = ids.map(id => apply(id, args, args.p_batch));
      const res = { dryRun: false, batchId: args.p_batch, created: results.filter(r => r.outcome === 'CREATED').length, unchanged: results.filter(r => r.outcome === 'UNCHANGED').length };
      batches[args.p_batch] = res;
      return ok(res);
    }
  }
  return fail(`unexpected ${fn}`);
}

export const getSupabase = () => ({ rpc });
export const isSupabaseConfigured = () => true;
export default { getSupabase };

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Users } from 'lucide-react';
import type { DailyReportHierarchy as Hierarchy, DailyReportPerson } from '../../../../shared/contracts';
import { ApiError } from '../../../lib/api/client';
import { workReportsApi } from '../../../lib/api/workReports';
import { ErrorBanner, inputCls, Spinner } from '../../team-member/pipeline/shared';
import { dateLabel, todayIso } from '../reportUi';
import { ReportSection } from './dailyReportUi';
import { DateFilter, FilterField, FilterSelect, ReportFilterBar, ReportSummary, STATUS_OPTIONS } from './ReportFilterBar';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');

type Level = 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' | 'SUPER_ADMIN';
/** scope: the hierarchy filter of the role (Operations Head: a department; Department Head: a team / Team Lead; Team Lead: one Team Member). */
interface Filters { date: string; scope: string; search: string; status: '' | 'SUBMITTED' | 'PENDING' }
const initialFilters = (): Filters => ({ date: todayIso(), scope: '', search: '', status: '' });

/** Every person once (a member with no Team Lead is in its team and in directMembers). */
const uniq = (people: DailyReportPerson[]) => { const seen = new Set<string>(); return people.filter(p => (seen.has(p.id) ? false : (seen.add(p.id), true))); };

/**
 * (Daily Reports redesign) The Daily Reports dashboard of every higher authority, one layout for all of them:
 *   heading, filter bar, compact summary, a section per designation, a card per employee, the report opening inside its card.
 *   Operations Head / Super Admin: Department filter; Department Head Reports, Team Lead Reports, Team Member Reports.
 *   Department Head: Team Lead / Team filter (the Team Lead's own report and their members); Team Lead Reports, Team Member Reports.
 *   Team Lead: Team Member filter; Team Member Reports.
 * The people and reports come from daily_reports_hierarchy (20270401000100): every authorised employee, whether or not they submitted, every
 * report the moment it is submitted, with or without assigned tasks, whatever its review. The database decides who may be seen.
 */
export const DailyReportHierarchy: React.FC<{ level: Level; reloadKey?: number; onReview?: (id: string) => void }> = ({ level, reloadKey = 0, onReview }) => {
  const uid = useId();
  const [f, setF] = useState<Filters>(initialFilters);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Hierarchy | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // the Team Leads of each team and a Team Lead's members, remembered across loads so a filter never empties its own dropdown
  const [leadsOf, setLeadsOf] = useState<Record<string, string[]>>({});
  const [members, setMembers] = useState<Record<string, string>>({});
  const isOps = level === 'OPERATIONS_HEAD' || level === 'SUPER_ADMIN';

  useEffect(() => { const t = setTimeout(() => setF(x => (x.search === search.trim() ? x : { ...x, search: search.trim() })), 350); return () => clearTimeout(t); }, [search]);

  const load = useCallback(() => {
    let live = true;
    setError('');
    setLoading(true);
    workReportsApi.hierarchy({
      from: f.date, to: f.date,
      // the Team Lead's member filter narrows the cards on screen (the list is already only their team)
      ...(isOps && f.scope ? { departmentId: f.scope } : {}), ...(level === 'DEPARTMENT_HEAD' && f.scope ? { teamId: f.scope } : {}),
      ...(f.search ? { search: f.search } : {}), ...(f.status ? { status: f.status } : {})
    }).then(d => {
      if (!live) return;
      setData(d);
      setLeadsOf(m => {
        const next = { ...m };
        d.departments.forEach(dep => dep.teams.forEach(t => { if (t.leads.length) next[t.id] = t.leads.map(l => l.name); }));
        return next;
      });
      setMembers(m => {
        const next = { ...m };
        d.departments.forEach(dep => uniq([...dep.teams.flatMap(t => t.members), ...dep.directMembers]).forEach(p => { next[p.id] = p.name; }));
        return next;
      });
    }, e => { if (live) setError(errText(e)); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [f.date, f.scope, f.search, f.status, isOps, level]);
  useEffect(load, [load, reloadKey]);

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF(x => ({ ...x, [k]: v }));
  const canClear = f.date !== todayIso() || !!f.scope || !!f.search || !!f.status || !!search;

  const groups = useMemo(() => {
    const deps = data?.departments ?? [];
    let tms = uniq(deps.flatMap(d => [...d.teams.flatMap(t => t.members), ...d.directMembers]));
    if (level === 'TEAM_LEAD' && f.scope) tms = tms.filter(p => p.id === f.scope);
    return {
      heads: uniq(deps.flatMap(d => d.departmentHeads)),
      leads: uniq(deps.flatMap(d => d.teamLeads)),
      members: tms
    };
  }, [data, level, f.scope]);
  const shown = [...(isOps ? groups.heads : []), ...(level !== 'TEAM_LEAD' ? groups.leads : []), ...groups.members];
  const submitted = shown.filter(p => p.submitted > 0).length;
  const pending = shown.filter(p => p.submitted === 0 && p.expected > 0).length;

  const scopeFilter = isOps ? (
    <FilterField label="Department" htmlFor={`${uid}-scope`}>
      <FilterSelect id={`${uid}-scope`} value={f.scope} onChange={v => set('scope', v)}
        options={[{ value: '', label: 'All Assigned Departments' }, ...(data?.options.departments ?? []).map(d => ({ value: d.id, label: d.name }))]} />
    </FilterField>
  ) : level === 'DEPARTMENT_HEAD' ? (
    <FilterField label="Team Lead / Team" htmlFor={`${uid}-scope`}>
      <FilterSelect id={`${uid}-scope`} value={f.scope} onChange={v => set('scope', v)}
        options={[{ value: '', label: 'All Teams' }, ...(data?.options.teams ?? []).map(t => ({ value: t.id, label: leadsOf[t.id]?.length ? `${leadsOf[t.id].join(', ')} (${t.name})` : `${t.name} (no Team Lead)` }))]} />
    </FilterField>
  ) : (
    <FilterField label="Team Member" htmlFor={`${uid}-scope`}>
      <FilterSelect id={`${uid}-scope`} value={f.scope} onChange={v => set('scope', v)}
        options={[{ value: '', label: 'All Team Members' }, ...Object.entries(members).sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => ({ value: id, label: name }))]} />
    </FilterField>
  );

  const empty = (what: string) => (f.search || f.status || f.scope ? `No ${what} match these filters.` : `No ${what} in your scope.`);

  return (
    <div className="space-y-3" data-testid="daily-report-hierarchy">
      <h2 className="text-base font-bold text-slate-900">{level === 'TEAM_LEAD' ? 'Team Member Reports' : 'Department Reports'}</h2>
      <ReportFilterBar canClear={canClear} onClear={() => { setF(initialFilters()); setSearch(''); }}
        note={<>Reports of {dateLabel(f.date)}. Every report is visible here as soon as it is submitted, with or without assigned tasks; no approval is needed.</>}>
        {scopeFilter}
        <FilterField label="Date" htmlFor={`${uid}-date`}><DateFilter id={`${uid}-date`} value={f.date} onChange={v => set('date', v)} /></FilterField>
        {level !== 'TEAM_LEAD' ? (
          <FilterField label="Employee Name" htmlFor={`${uid}-q`} grow>
            <input id={`${uid}-q`} type="search" className={`${inputCls} !py-1.5`} placeholder="Search by name" value={search} maxLength={100} onChange={e => setSearch(e.target.value)} />
          </FilterField>
        ) : null}
        <FilterField label="Report Submission Status" htmlFor={`${uid}-st`}>
          <FilterSelect id={`${uid}-st`} value={f.status} onChange={v => set('status', v as Filters['status'])} options={STATUS_OPTIONS} />
        </FilterField>
      </ReportFilterBar>
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {!data && !error ? <Spinner label="Loading the daily reports..." /> : null}
      {data ? (
        <div className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <ReportSummary total={shown.length} submitted={submitted} pending={pending} />
          {shown.length === 0 && !(f.search || f.status || f.scope) ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <Users className="mx-auto w-6 h-6 text-slate-300" aria-hidden="true" />
              <p className="mt-2 text-sm text-slate-600">{level === 'TEAM_LEAD' ? 'No Team Members report to you yet.' : 'No one reports to you yet.'}</p>
            </div>
          ) : (
            <>
              {isOps ? <ReportSection title="Department Head Reports" testId="section-department-heads" people={groups.heads} empty={empty('Department Heads')} showDepartment onReview={onReview} refreshKey={reloadKey} /> : null}
              {level !== 'TEAM_LEAD' ? <ReportSection title="Team Lead Reports" testId="section-team-leads" people={groups.leads} empty={empty('Team Leads')} showDepartment={isOps} onReview={onReview} refreshKey={reloadKey} /> : null}
              <ReportSection title="Team Member Reports" testId="section-team-members" people={groups.members} empty={empty('Team Members')} showDepartment={isOps} onReview={onReview} refreshKey={reloadKey} />
            </>
          )}
        </div>
      ) : null}
    </div>
  );
};

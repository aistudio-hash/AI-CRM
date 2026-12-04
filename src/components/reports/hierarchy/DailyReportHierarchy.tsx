import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { RotateCcw, Users } from 'lucide-react';
import type { DailyReportCounts, DailyReportDepartment, DailyReportHierarchy as Hierarchy, DailyReportTeam } from '../../../../shared/contracts';
import { dailyReportRange, type DailyReportRangePreset } from '../../../../shared/validation';
import { ApiError } from '../../../lib/api/client';
import { workReportsApi } from '../../../lib/api/workReports';
import { Card, ErrorBanner, inputCls, selectCls, Spinner } from '../../team-member/pipeline/shared';
import { Box, Chip, pctLabel, periodLabel, Stat, todayIso } from '../reportUi';
import { DailyReportDetail } from './DailyReportDetail';
import { PersonGrid } from './dailyReportUi';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');

type Level = 'TEAM_LEAD' | 'DEPARTMENT_HEAD' | 'OPERATIONS_HEAD' | 'SUPER_ADMIN';
const PRESETS: { id: DailyReportRangePreset; label: string }[] = [
  { id: 'TODAY', label: 'Today' }, { id: 'YESTERDAY', label: 'Yesterday' }, { id: 'DATE', label: 'Specific date' },
  { id: 'THIS_WEEK', label: 'Current week' }, { id: 'LAST_WEEK', label: 'Previous week' }, { id: 'CUSTOM', label: 'Custom date range' }
];

interface Filters { preset: DailyReportRangePreset; date: string; from: string; to: string; departmentId: string; teamId: string; designation: string; search: string; status: '' | 'SUBMITTED' | 'PENDING' }
const initialFilters = (): Filters => {
  const t = todayIso();
  return { preset: 'TODAY', date: t, from: t, to: t, departmentId: '', teamId: '', designation: '', search: '', status: '' };
};

const countChips = (c: { expected: number; submitted: number; pending: number }) => (
  <>
    <Chip label="expected" value={c.expected} />
    <Chip label="submitted" value={c.submitted} tone="good" />
    <Chip label="pending" value={c.pending} tone={c.pending ? 'warn' : 'neutral'} />
  </>
);

const Summary: React.FC<{ s: DailyReportCounts; level: Level }> = ({ s, level }) => (
  <div className={`grid gap-2 grid-cols-2 sm:grid-cols-3 ${level === 'TEAM_LEAD' ? 'lg:grid-cols-5' : level === 'DEPARTMENT_HEAD' ? 'lg:grid-cols-6' : 'lg:grid-cols-7'}`} data-testid="daily-report-summary">
    {level === 'OPERATIONS_HEAD' || level === 'SUPER_ADMIN' ? <Stat label="Department Heads" value={s.departmentHeads} /> : null}
    {level !== 'TEAM_LEAD' ? <Stat label="Team Leads" value={s.teamLeads} /> : null}
    <Stat label="Team Members" value={s.teamMembers} />
    <Stat label="Expected reports" value={s.expected} />
    <Stat label="Reports submitted" value={s.submitted} tone="good" />
    <Stat label="Reports pending" value={s.pending} tone={s.pending ? 'warn' : 'neutral'} />
    <Stat label="Submission" value={pctLabel(s.percent)} tone="info" />
  </div>
);

/** A team: its Team Lead(s) and every member, each card opening on its own. */
const TeamBox: React.FC<{ team: DailyReportTeam; single: boolean; onOpen: (id: string) => void; level?: 2 | 3; withLeads?: boolean; open?: boolean }> = ({ team, single, onOpen, level = 2, withLeads = true, open = false }) => (
  <Box level={level} title={team.name} defaultOpen={open}
    subtitle={team.leads.length ? `Team Lead: ${team.leads.map(l => l.name).join(', ')}` : 'No Team Lead: the members report to the Department Head'}
    chips={<><Chip label="members" value={team.summary.teamMembers} />{countChips(team.summary)}</>}>
    <div className="space-y-3" data-testid="daily-report-team" data-team={team.id}>
      {withLeads && team.leads.length ? (
        <div>
          <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">Team Lead</h4>
          <PersonGrid people={team.leads} single={single} onOpen={onOpen} empty="" />
        </div>
      ) : null}
      <div>
        <h4 className="text-[11px] font-bold uppercase tracking-wide text-slate-500 mb-1.5">Team Members</h4>
        <PersonGrid people={team.members} single={single} onOpen={onOpen} empty="No Team Members match the filters." />
      </div>
    </div>
  </Box>
);

/** The Team Member section of a department: one expandable box per team, and the members who report to the Department Head directly. */
const MemberTeams: React.FC<{ dept: DailyReportDepartment; single: boolean; onOpen: (id: string) => void; level: 2 | 3; focus?: boolean }> = ({ dept, single, onOpen, level, focus = false }) => {
  const direct = dept.directMembers.filter(m => !m.teamId);
  if (dept.teams.length === 0 && direct.length === 0) return <p className="text-sm text-slate-500">No teams match the filters.</p>;
  return (
    <div className="space-y-2">
      {/* while a name, designation or status filter narrows the list, the teams open so the matches are on screen (the key re-opens them) */}
      {dept.teams.map(t => <TeamBox key={`${t.id}-${focus}`} team={t} single={single} onOpen={onOpen} level={level} open={focus} />)}
      {direct.length ? (
        <Box key={`direct-${focus}`} level={level} title="Reporting to the Department Head" subtitle="Team Members with no team" defaultOpen={focus}>
          <PersonGrid people={direct} single={single} onOpen={onOpen} empty="" />
        </Box>
      ) : null}
    </div>
  );
};

/**
 * (20270401000100) The Daily Report dashboard of every higher authority. Every report is shown the moment it is submitted (the database decides
 * the hierarchy from the actual relationships, whatever the report's review status, with or without assigned tasks):
 *   Team Lead: a card per Team Member of their team.
 *   Department Head: Team Lead Reports and Team Member Reports (a box per team), with the department summary.
 *   Operations Head / Super Admin: a box per assigned department: Department Head Reports, Team Lead Reports, Team Member Reports (a box per team).
 * Filters run in the database. A card opens the report in full (DailyReportDetail); reviewing it is optional (onReview).
 */
export const DailyReportHierarchy: React.FC<{ level: Level; reloadKey?: number; onReview?: (id: string) => void }> = ({ level, reloadKey = 0, onReview }) => {
  const uid = useId();
  const [f, setF] = useState<Filters>(initialFilters);
  const [search, setSearch] = useState('');
  const [data, setData] = useState<Hierarchy | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [memberTab, setMemberTab] = useState<'leads' | 'members'>('leads');

  const range = useMemo(() => dailyReportRange(f.preset, todayIso(), f.date, { from: f.from, to: f.to }), [f.preset, f.date, f.from, f.to]);
  const single = range.from === range.to;

  // the name search waits until typing stops
  useEffect(() => { const t = setTimeout(() => setF(x => (x.search === search ? x : { ...x, search })), 350); return () => clearTimeout(t); }, [search]);

  const load = useCallback(() => {
    if (range.to < range.from) { setError('The end date must be on or after the start date.'); return; }
    setError('');
    setLoading(true);
    workReportsApi.hierarchy({
      from: range.from, to: range.to,
      ...(f.departmentId ? { departmentId: f.departmentId } : {}), ...(f.teamId ? { teamId: f.teamId } : {}),
      ...(f.designation ? { designation: f.designation } : {}), ...(f.search.trim() ? { search: f.search.trim() } : {}),
      ...(f.status ? { status: f.status } : {})
    }).then(setData, e => setError(errText(e))).finally(() => setLoading(false));
  }, [range.from, range.to, f.departmentId, f.teamId, f.designation, f.search, f.status]);
  useEffect(load, [load, reloadKey]);

  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF(x => ({ ...x, [k]: v, ...(k === 'departmentId' ? { teamId: '' } : {}) }));
  const teams = (data?.options.teams ?? []).filter(t => !f.departmentId || t.departmentId === f.departmentId);
  const filtered = !!(f.departmentId || f.teamId || f.designation || f.search || f.status);
  const focus = !!(f.designation || f.search || f.status);
  const isOps = level === 'OPERATIONS_HEAD' || level === 'SUPER_ADMIN';

  const filterBar = (
    <Card className="p-3 sm:p-4">
      <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Daily report filters" data-testid="daily-report-filters">
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-p`}>Period</label>
          <select id={`${uid}-p`} className={selectCls} value={f.preset} onChange={e => set('preset', e.target.value as DailyReportRangePreset)}>
            {PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </div>
        {f.preset === 'DATE' ? (
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-d`}>Date</label>
            <input id={`${uid}-d`} type="date" className={`${inputCls} !py-1.5 !w-auto`} value={f.date} max={todayIso()} onChange={e => e.target.value && set('date', e.target.value)} />
          </div>
        ) : null}
        {f.preset === 'CUSTOM' ? (
          <>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-f`}>From</label>
              <input id={`${uid}-f`} type="date" className={`${inputCls} !py-1.5 !w-auto`} value={f.from} max={f.to} onChange={e => e.target.value && set('from', e.target.value)} />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-t`}>To</label>
              <input id={`${uid}-t`} type="date" className={`${inputCls} !py-1.5 !w-auto`} value={f.to} min={f.from} max={todayIso()} onChange={e => e.target.value && set('to', e.target.value)} />
            </div>
          </>
        ) : null}
        {isOps && (data?.options.departments.length ?? 0) > 1 ? (
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-dep`}>Department</label>
            <select id={`${uid}-dep`} className={selectCls} value={f.departmentId} onChange={e => set('departmentId', e.target.value)}>
              <option value="">All departments</option>
              {data?.options.departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        ) : null}
        {level !== 'TEAM_LEAD' ? (
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-team`}>Team</label>
            <select id={`${uid}-team`} className={selectCls} value={f.teamId} onChange={e => set('teamId', e.target.value)}>
              <option value="">All teams</option>
              {teams.map(t => <option key={t.id} value={t.id}>{t.name}{isOps && !f.departmentId ? ` (${data?.options.departments.find(d => d.id === t.departmentId)?.name ?? ''})` : ''}</option>)}
            </select>
          </div>
        ) : null}
        {(data?.options.designations.length ?? 0) > 1 ? (
          <div>
            <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-des`}>Designation</label>
            <select id={`${uid}-des`} className={selectCls} value={f.designation} onChange={e => set('designation', e.target.value)}>
              <option value="">All designations</option>
              {data?.options.designations.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        ) : null}
        <div>
          <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-st`}>Reports</label>
          <select id={`${uid}-st`} className={selectCls} value={f.status} onChange={e => set('status', e.target.value as Filters['status'])}>
            <option value="">Submitted and pending</option>
            <option value="SUBMITTED">Submitted reports</option>
            <option value="PENDING">Pending reports</option>
          </select>
        </div>
        <div className="min-w-40 flex-1">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1" htmlFor={`${uid}-q`}>Employee name</label>
          <input id={`${uid}-q`} type="search" className={`${inputCls} !py-1.5`} placeholder="Search by name" value={search} maxLength={100} onChange={e => setSearch(e.target.value)} />
        </div>
        {filtered || f.preset !== 'TODAY' ? (
          <button type="button" className="inline-flex items-center gap-1 pb-2 text-xs font-semibold text-indigo-700 hover:underline" onClick={() => { setF(initialFilters()); setSearch(''); }}>
            <RotateCcw className="w-3 h-3" aria-hidden="true" /> Reset
          </button>
        ) : null}
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        {periodLabel(range.from, range.to)} - every report is visible here as soon as it is submitted; no approval is needed.
      </p>
    </Card>
  );

  const body = () => {
    if (!data) return null;
    if (data.departments.length === 0) {
      return (
        <Card className="p-8 text-center" >
          <Users className="mx-auto w-6 h-6 text-slate-300" aria-hidden="true" />
          <p className="mt-2 text-sm text-slate-600">{filtered ? 'Nobody matches these filters.' : level === 'TEAM_LEAD' ? 'No Team Members report to you yet.' : 'No one reports to you in this period yet.'}</p>
        </Card>
      );
    }
    if (level === 'TEAM_LEAD') {
      const members = data.departments.flatMap(d => [...d.teams.flatMap(t => t.members), ...d.directMembers.filter(m => !m.teamId)]);
      return (
        <section aria-label="Team Member reports" className="space-y-2">
          <h2 className="text-sm font-bold text-slate-800">{data.departments[0].teams[0]?.name ?? 'My team'} - Team Members</h2>
          <PersonGrid people={members} single={single} onOpen={setOpenId} empty="No Team Members match the filters." />
        </section>
      );
    }
    if (level === 'DEPARTMENT_HEAD') {
      const many = data.departments.length > 1;
      return (
        <div className="space-y-3">
          <div role="tablist" aria-label="Report sections" className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            {([['leads', 'Team Lead Reports'], ['members', 'Team Member Reports']] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={memberTab === id} onClick={() => setMemberTab(id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${memberTab === id ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>{label}</button>
            ))}
          </div>
          {data.departments.map(d => {
            const inner = memberTab === 'leads'
              ? <PersonGrid people={d.teamLeads} single={single} onOpen={setOpenId} empty="No Team Leads match the filters." />
              : <MemberTeams dept={d} single={single} onOpen={setOpenId} level={2} focus={focus} />;
            return many ? (
              <Box key={d.id} title={d.name} defaultOpen chips={<><Chip label="Team Leads" value={d.summary.teamLeads} /><Chip label="members" value={d.summary.teamMembers} />{countChips(d.summary)}</>}>{inner}</Box>
            ) : <div key={d.id}>{inner}</div>;
          })}
        </div>
      );
    }
    return (
      <div className="space-y-2.5">
        {data.departments.map(d => (
          <Box key={`${d.id}-${focus}`} defaultOpen={focus} title={d.name}
            subtitle={`Department Head: ${d.departmentHeads.map(h => h.name).join(', ') || 'not assigned'}`}
            chips={<><Chip label="Team Leads" value={d.summary.teamLeads} /><Chip label="Team Members" value={d.summary.teamMembers} />{countChips(d.summary)}
              <Chip label="submission" value={pctLabel(d.summary.percent)} tone="info" /></>}>
            <div className="space-y-2" data-testid="daily-report-department" data-department={d.id}>
              <Box level={2} defaultOpen={focus} title="Department Head Reports" chips={<Chip label="Department Heads" value={d.departmentHeads.length} />}>
                <PersonGrid people={d.departmentHeads} single={single} onOpen={setOpenId} empty="No Department Head matches the filters." />
              </Box>
              <Box level={2} defaultOpen={focus} title="Team Lead Reports" chips={<Chip label="Team Leads" value={d.teamLeads.length} />}>
                <PersonGrid people={d.teamLeads} single={single} onOpen={setOpenId} empty="No Team Leads match the filters." />
              </Box>
              <Box level={2} defaultOpen={focus} title="Team Member Reports" chips={<><Chip label="teams" value={d.teams.length} /><Chip label="Team Members" value={d.summary.teamMembers} /></>}>
                <MemberTeams dept={d} single={single} onOpen={setOpenId} level={3} focus={focus} />
              </Box>
            </div>
          </Box>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-4" data-testid="daily-report-hierarchy">
      {filterBar}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {!data && !error ? <Spinner label="Loading the daily reports..." /> : null}
      {data ? (
        <div className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <Summary s={data.summary} level={level} />
          {body()}
        </div>
      ) : null}
      {openId ? <DailyReportDetail id={openId} refreshKey={reloadKey} onClose={() => setOpenId(null)} onReview={onReview ? id => { setOpenId(null); onReview(id); } : undefined} /> : null}
    </div>
  );
};

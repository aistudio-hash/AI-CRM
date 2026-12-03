import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { UnifiedSupervision, UnifiedSupervisionOverviewRow, UnifiedSupervisionSection } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { employeesApi } from '../../lib/api/endpoints';
import { attendanceApi, istClock, istToday, type TeamAttendanceRow } from '../../lib/attendance';
import { TeamStatusBadge } from '../attendance/TeamAttendance';
import { Paged } from '../common/Paged';
import { btn, ErrorBanner, longDateTime, Pill, Spinner } from '../team-member/pipeline/shared';

/**
 * International and Reseller (the unified Sales + Support departments) on the supervisor's own dashboard: one department selector for every tab,
 * "All Assigned Departments" being the consolidated view. Everything is read from the database (`unified_supervision`, `attendance_team_overview`),
 * which decides the departments the signed-in person supervises; nothing is hard-coded here and nothing can be changed from this page.
 */
type Tab = 'OVERVIEW' | 'ATTENDANCE' | UnifiedSupervisionSection;
const TABS: { id: Tab; label: string }[] = [
  { id: 'OVERVIEW', label: 'Overview' }, { id: 'ATTENDANCE', label: 'Attendance' }, { id: 'TEAM', label: 'Team Members' }, { id: 'SALES', label: 'Sales' },
  { id: 'SUPPORT', label: 'Support' }, { id: 'TASKS', label: 'Assigned Tasks' }, { id: 'REPORTS', label: 'Daily & Weekly Reports' },
  { id: 'PERFORMANCE', label: 'Performance' }, { id: 'MEETINGS', label: 'Meetings' }
];
const ALL = 'All Assigned Departments';
const field = 'h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm';
const dash = (v: unknown) => (v === null || v === undefined || v === '' ? '-' : String(v));
const label = (v: unknown) => String(v ?? '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, c => c.toUpperCase());
const dayOf = (iso: unknown) => (typeof iso === 'string' ? iso.slice(0, 10) : '-');
const hours = (m: number | null) => (m === null || m === undefined ? '-' : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`);
const ago = (n: number) => { const d = new Date(`${istToday()}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };

const Card: React.FC<{ label: string; value: number | string; tone?: string; testId?: string }> = ({ label: l, value, tone, testId }) => (
  <div className="bg-white rounded-2xl border border-slate-200/80 p-4" data-testid={testId}>
    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{l}</div>
    <div className={`text-2xl font-extrabold mt-1 ${tone ?? 'text-slate-900'}`}>{value}</div>
  </div>
);

interface Column<T> { head: string; cell: (r: T) => React.ReactNode }
function DataTable<T>({ rows, columns, empty, noun = 'rows', testId }: { rows: T[]; columns: Column<T>[]; empty: string; noun?: string; testId?: string }) {
  if (!rows.length) return <p className="text-sm text-slate-500 bg-white rounded-2xl border border-slate-200/80 p-6 text-center">{empty}</p>;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto" data-testid={testId}>
      <Paged items={rows} noun={noun}>{page => (
        <table className="w-full min-w-[720px] text-xs">
          <thead><tr className="text-left text-slate-500 border-b border-slate-100">{columns.map(c => <th key={c.head} scope="col" className="p-3 font-semibold whitespace-nowrap">{c.head}</th>)}</tr></thead>
          <tbody>{page.map((r, i) => <tr key={i} className="border-b border-slate-50">{columns.map(c => <td key={c.head} className="p-3 text-slate-700 align-top">{c.cell(r)}</td>)}</tr>)}</tbody>
        </table>
      )}</Paged>
    </div>
  );
}

type Row = Record<string, unknown>;
const statusTone = (s: unknown) => (s === 'COMPLETED' || s === 'APPROVED' || s === 'RESOLVED' || s === 'CLOSED' ? 'green' : s === 'RETURNED' || s === 'REJECTED' || s === 'REVISION_REQUIRED' ? 'red' : s === 'PENDING' || s === 'OPEN' || s === 'ASSIGNED' ? 'orange' : 'indigo') as 'green' | 'red' | 'orange' | 'indigo';
const StatusPill: React.FC<{ s: unknown }> = ({ s }) => <Pill tone={statusTone(s)}>{label(s)}</Pill>;

export const UnifiedSupervisionPage: React.FC = () => {
  const [tab, setTab] = useState<Tab>('OVERVIEW');
  const [departmentId, setDepartmentId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [personId, setPersonId] = useState('');
  const [from, setFrom] = useState(() => ago(29));
  const [to, setTo] = useState(() => istToday());
  const [options, setOptions] = useState<UnifiedSupervision | null>(null);
  const [data, setData] = useState<UnifiedSupervision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const section: UnifiedSupervisionSection = tab === 'ATTENDANCE' ? 'OVERVIEW' : tab;
  const load = useCallback(() => {
    setLoading(true);
    employeesApi.unifiedSupervision({ section, departmentId: departmentId || undefined, teamId: teamId || undefined, personId: personId || undefined, from, to })
      .then(d => { setData(d); setOptions(o => o ?? d); setError(null); }, e => { setError(errorMessage(e)); setData(null); })
      .finally(() => setLoading(false));
  }, [section, departmentId, teamId, personId, from, to]);
  useEffect(load, [load]);
  // activity elsewhere (a new lead, a punch in, a report) shows when the page is next looked at
  useEffect(() => {
    window.addEventListener('focus', load);
    window.addEventListener('crm:pipeline-changed', load);
    return () => { window.removeEventListener('focus', load); window.removeEventListener('crm:pipeline-changed', load); };
  }, [load]);

  const departments = options?.departments ?? data?.departments ?? [];
  const teams = (options?.teams ?? []).filter(t => !departmentId || t.departmentId === departmentId);
  const people = (options?.people ?? []).filter(p => (!departmentId || p.departmentId === departmentId) && (!teamId || p.teamId === teamId));

  return (
    <div className="space-y-5" data-testid="unified-supervision">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">{departments.length ? departments.map(d => d.name).join(' & ') : 'International & Reseller'}</h2>
          <p className="text-xs text-slate-500">Sales and Support of the departments assigned to you. Read only: tasks, reports and approvals stay with the people and the steps they already follow.</p>
        </div>
        <button type="button" className={btn.secondary} onClick={load}><RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh</button>
      </div>

      <div className="flex flex-wrap items-end gap-2" role="group" aria-label="Filters">
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Department
          <select className={`${field} min-w-[14rem]`} value={departmentId} onChange={e => { setDepartmentId(e.target.value); setTeamId(''); setPersonId(''); }} data-testid="unified-department-filter">
            <option value="">{ALL}</option>
            {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Team
          <select className={field} value={teamId} onChange={e => { setTeamId(e.target.value); setPersonId(''); }}>
            <option value="">All teams</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Employee
          <select className={`${field} min-w-[12rem]`} value={personId} onChange={e => setPersonId(e.target.value)} disabled={tab === 'ATTENDANCE'}>
            <option value="">All employees</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
        {tab !== 'ATTENDANCE' && <>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">From
            <input type="date" className={field} value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">To
            <input type="date" className={field} value={to} min={from} max={istToday()} onChange={e => e.target.value && setTo(e.target.value)} /></label>
        </>}
      </div>

      <div role="tablist" aria-label="Sections" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map(t => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`unified-tab-${t.id.toLowerCase()}`}
            className={`px-3 py-2 text-xs font-semibold whitespace-nowrap border-b-2 -mb-px ${tab === t.id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>{t.label}</button>
        ))}
      </div>

      {error && <ErrorBanner message={error} onRetry={load} />}
      {!error && tab === 'ATTENDANCE' && <AttendanceTab departments={departments} departmentId={departmentId} teamId={teamId} />}
      {!error && tab !== 'ATTENDANCE' && !data && <Spinner label="Loading…" />}
      {!error && tab !== 'ATTENDANCE' && data && data.section === section && <Section tab={tab} data={data} departmentId={departmentId} />}
    </div>
  );
};

// ---- Overview --------------------------------------------------------------------------------------------------------------------------
const OverviewTab: React.FC<{ data: UnifiedSupervision }> = ({ data }) => {
  const rows = data.rows as unknown as UnifiedSupervisionOverviewRow[];
  const sum = (f: (r: UnifiedSupervisionOverviewRow) => number) => rows.reduce((n, r) => n + f(r), 0);
  return (
    <>
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3" data-testid="unified-cards">
        <Card label="Total Departments" value={rows.length} testId="card-departments" />
        <Card label="Total Employees" value={sum(r => r.employees)} testId="card-employees" />
        <Card label="Employees Present" value={sum(r => r.present)} tone="text-emerald-700" testId="card-present" />
        <Card label="Employees Absent" value={sum(r => r.absent)} tone="text-rose-700" testId="card-absent" />
        <Card label="Late Arrivals" value={sum(r => r.late)} tone="text-amber-700" testId="card-late" />
        <Card label="Total Assigned Tasks" value={sum(r => r.tasksAssigned)} testId="card-tasks" />
        <Card label="Completed Tasks" value={sum(r => r.tasksCompleted)} tone="text-emerald-700" testId="card-completed" />
        <Card label="Pending Tasks" value={sum(r => r.tasksPending)} tone="text-amber-700" testId="card-pending" />
        <Card label="Daily Reports Submitted" value={sum(r => r.reportsSubmitted)} testId="card-reports" />
        <Card label="Daily Reports Pending" value={sum(r => r.reportsPending)} tone="text-amber-700" testId="card-reports-pending" />
        <Card label="Sales Activities" value={sum(r => r.salesActivities)} testId="card-sales" />
        <Card label="Support Activities" value={sum(r => r.supportActivities)} testId="card-support" />
      </div>
      <p className="text-[11px] text-slate-500">
        Present, absent and late are today's attendance (late = punched in after 10:30). Tasks, reports and activities are those created between {data.from} and {data.to}; pending = not completed.
        Sales activities = leads added + appointments and demos; Support activities = tickets raised.
      </p>
      <DataTable<UnifiedSupervisionOverviewRow> rows={rows} empty="No department is assigned to you." testId="unified-department-table" columns={[
        { head: 'Department', cell: r => <span className="font-semibold text-slate-900">{r.name}</span> },
        { head: 'Employees', cell: r => r.employees }, { head: 'Present', cell: r => r.present }, { head: 'Absent', cell: r => r.absent }, { head: 'Late', cell: r => r.late },
        { head: 'Tasks (done / pending / overdue)', cell: r => `${r.tasksCompleted} / ${r.tasksPending} / ${r.tasksOverdue}` },
        { head: 'Daily reports (submitted / pending)', cell: r => `${r.reportsSubmitted} / ${r.reportsPending}` },
        { head: 'Sales (leads / appointments)', cell: r => `${r.leads} / ${r.appointments}` },
        { head: 'Support tickets (open / resolved)', cell: r => `${r.ticketsOpen} / ${r.ticketsResolved}` }
      ]} />
    </>
  );
};

// ---- Attendance: the existing team attendance of the database, one call per department so "All Assigned Departments" never includes another one --------
const AttendanceTab: React.FC<{ departments: { id: string; name: string }[]; departmentId: string; teamId: string }> = ({ departments, departmentId, teamId }) => {
  const [date, setDate] = useState(istToday());
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState<TeamAttendanceRow[] | null>(null);
  const [lateAfter, setLateAfter] = useState('10:30');
  const [error, setError] = useState<string | null>(null);
  const ids = useMemo(() => (departmentId ? [departmentId] : departments.map(d => d.id)), [departmentId, departments]);
  const load = useCallback(() => {
    if (!ids.length) return;
    Promise.all(ids.map(id => attendanceApi.teamOverview({ date, departmentId: id, teamId: teamId || null, status: status || null })))
      .then(all => {
        const seen = new Set<string>();
        setRows(all.flatMap(a => a.rows).filter(r => !seen.has(r.profileId) && !!seen.add(r.profileId)));
        setLateAfter(all[0]?.lateAfter ?? '10:30');
        setError(null);
      }, e => setError(errorMessage(e)));
  }, [ids, date, teamId, status]);
  useEffect(() => { setRows(null); load(); }, [load]);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  const late = rows?.filter(r => r.late).length ?? 0;
  const present = rows?.filter(r => r.punchInAt).length ?? 0;
  return (
    <div className="space-y-3" data-testid="unified-attendance">
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Date (any day up to today: the attendance history)
          <input type="date" className={field} value={date} max={istToday()} onChange={e => e.target.value && setDate(e.target.value)} /></label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-slate-600">Status
          <select className={field} value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">Every status</option><option value="PUNCHED_IN">Present (punched in)</option><option value="LATE_ARRIVALS">Late arrivals</option>
            <option value="ABSENT">Absent</option><option value="NOT_PUNCHED_IN">Not punched in</option><option value="APPROVED_LEAVE">On leave</option>
          </select></label>
        {rows && <span className="text-xs text-slate-600 pb-2" data-testid="unified-attendance-count">{rows.length} employees · {present} present · {late} late (after {lateAfter})</span>}
      </div>
      {!rows ? <Spinner label="Loading attendance…" /> : (
        <DataTable<TeamAttendanceRow> rows={rows} noun="employees" empty="No employee matches these filters." testId="unified-attendance-table" columns={[
          { head: 'Employee', cell: r => <span className="font-semibold text-slate-900">{r.name}</span> },
          { head: 'Designation', cell: r => dash(r.designation || label(r.role)) }, { head: 'Department', cell: r => dash(r.department) }, { head: 'Team', cell: r => dash(r.team) },
          { head: 'Punch In', cell: r => istClock(r.punchInAt) }, { head: 'Punch Out', cell: r => istClock(r.punchOutAt) },
          { head: 'Total working hours', cell: r => hours(r.workedMinutes) },
          { head: 'Status', cell: r => <TeamStatusBadge status={r.status} /> },
          { head: 'Late arrival', cell: r => (r.late ? <Pill tone="orange">Late by {r.lateMinutes} min</Pill> : 'On time') },
          { head: 'Punch-out reason', cell: r => dash(r.earlyOutReason) }
        ]} />
      )}
    </div>
  );
};

// ---- The other sections ---------------------------------------------------------------------------------------------------------------
const Section: React.FC<{ tab: Tab; data: UnifiedSupervision; departmentId: string }> = ({ tab, data }) => {
  const rows = data.rows as Row[];
  if (tab === 'OVERVIEW') return <OverviewTab data={data} />;
  if (tab === 'TEAM') {
    return <DataTable<Row> rows={rows} noun="people" empty="No employee in this department yet." testId="unified-team-table" columns={[
      { head: 'Name', cell: r => <span className="font-semibold text-slate-900">{dash(r.name)}</span> }, { head: 'Designation', cell: r => dash(r.designation) },
      { head: 'Role', cell: r => (r.role === 'DEPARTMENT_HEAD' ? 'Department Head' : r.role === 'TEAM_HEAD' ? 'Team Lead' : 'Team Member') },
      { head: 'Department', cell: r => dash(r.department) }, { head: 'Team', cell: r => dash(r.team) }, { head: 'Team Lead', cell: r => dash(r.teamLead) }, { head: 'E-mail', cell: r => dash(r.email) }
    ]} />;
  }
  if (tab === 'SALES') {
    const stages = Object.entries(data.stages ?? {});
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">{stages.length ? stages.map(([s, n]) => <Pill key={s} tone="indigo">{label(s)}: {n}</Pill>) : <span className="text-xs text-slate-500">No lead yet.</span>}</div>
        <h3 className="text-sm font-bold text-slate-900">Leads</h3>
        <DataTable<Row> rows={rows} noun="leads" empty="No lead in the selected departments." testId="unified-sales-table" columns={[
          { head: 'Lead', cell: r => <span className="font-semibold text-slate-900">{dash(r.name)}</span> }, { head: 'Stage', cell: r => label(r.stage) }, { head: 'Status', cell: r => label(r.status) },
          { head: 'Assigned to', cell: r => dash(r.owner) }, { head: 'Department', cell: r => dash(r.department) }, { head: 'Team', cell: r => dash(r.team) },
          { head: 'Next follow-up', cell: r => longDateTime(r.nextFollowUpAt as string | null) }, { head: 'Updated', cell: r => longDateTime(r.updatedAt as string) }
        ]} />
        <h3 className="text-sm font-bold text-slate-900">Appointments and demos</h3>
        <DataTable<Row> rows={(data.appointments ?? []) as Row[]} empty="No appointment or demo in this period." columns={[
          { head: 'Title', cell: r => dash(r.title) }, { head: 'Type', cell: r => label(r.kind) }, { head: 'When', cell: r => longDateTime(r.startsAt as string) },
          { head: 'Host', cell: r => dash(r.host) }, { head: 'Department', cell: r => dash(r.department) }, { head: 'Status', cell: r => <StatusPill s={r.status} /> }
        ]} />
      </div>
    );
  }
  if (tab === 'SUPPORT') {
    const statuses = Object.entries(data.statuses ?? {});
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Pill tone="indigo">Customers: {data.customers ?? 0}</Pill>
          {statuses.map(([s, n]) => <Pill key={s} tone={statusTone(s)}>{label(s)}: {n}</Pill>)}
        </div>
        <h3 className="text-sm font-bold text-slate-900">Support tickets</h3>
        <DataTable<Row> rows={rows} noun="tickets" empty="No support ticket in the selected departments." testId="unified-support-table" columns={[
          { head: 'Ticket', cell: r => <span className="font-semibold text-slate-900">{dash(r.ticketNo)}</span> }, { head: 'Subject', cell: r => dash(r.subject) }, { head: 'Customer', cell: r => dash(r.customer) },
          { head: 'Status', cell: r => <StatusPill s={r.status} /> }, { head: 'Priority', cell: r => label(r.priority) }, { head: 'Assigned to', cell: r => dash(r.assignee) },
          { head: 'Department', cell: r => dash(r.department) }, { head: 'Raised', cell: r => longDateTime(r.createdAt as string) }
        ]} />
      </div>
    );
  }
  if (tab === 'TASKS') {
    return <DataTable<Row> rows={rows} noun="tasks" empty="No task was assigned in this period." testId="unified-tasks-table" columns={[
      { head: 'Task', cell: r => <span className="font-semibold text-slate-900">{dash(r.title)}</span> }, { head: 'Assigned to', cell: r => dash(r.assignee) }, { head: 'Assigned by', cell: r => dash(r.assignedBy) },
      { head: 'Department', cell: r => dash(r.department) }, { head: 'Status', cell: r => <StatusPill s={r.status} /> }, { head: 'Progress', cell: r => `${dash(r.progress)}%` },
      { head: 'Due', cell: r => (r.overdue ? <Pill tone="red">Overdue · {dayOf(r.dueDate)}</Pill> : dayOf(r.dueDate)) }
    ]} />;
  }
  if (tab === 'REPORTS') {
    return (
      <div className="space-y-4">
        <h3 className="text-sm font-bold text-slate-900">Daily reports</h3>
        <DataTable<Row> rows={(data.daily ?? []) as Row[]} noun="reports" empty="No daily report in this period." testId="unified-daily-table" columns={[
          { head: 'Date', cell: r => dayOf(r.date) }, { head: 'Employee', cell: r => <span className="font-semibold text-slate-900">{dash(r.author)}</span> },
          { head: 'Role', cell: r => (r.authorRole === 'DEPARTMENT_HEAD' ? 'Department Head' : r.authorRole === 'TEAM_HEAD' ? 'Team Lead' : 'Team Member') },
          { head: 'Department', cell: r => dash(r.department) }, { head: 'Task', cell: r => dash(r.task) }, { head: 'Approval status', cell: r => <StatusPill s={r.status} /> },
          { head: 'Reviewed by', cell: r => dash(r.reviewedBy) }
        ]} />
        <h3 className="text-sm font-bold text-slate-900">Weekly reports</h3>
        <p className="text-[11px] text-slate-500">A weekly report appears here once the Department Head has submitted it up the reporting chain; drafts are not shown. Open Reports in the menu to review one.</p>
        <DataTable<Row> rows={(data.weekly ?? []) as Row[]} noun="reports" empty="No weekly report has been submitted in this period." testId="unified-weekly-table" columns={[
          { head: 'Report', cell: r => <span className="font-semibold text-slate-900">{dash(r.title)}</span> }, { head: 'Department', cell: r => dash(r.department) },
          { head: 'Week', cell: r => `${dayOf(r.periodStart)} to ${dayOf(r.periodEnd)}` }, { head: 'Status', cell: r => <StatusPill s={r.status} /> },
          { head: 'Submitted by', cell: r => dash(r.submittedBy) }, { head: 'Reviewed by', cell: r => dash(r.reviewedBy) }
        ]} />
      </div>
    );
  }
  if (tab === 'PERFORMANCE') {
    return (
      <div className="space-y-2">
        <p className="text-[11px] text-slate-500">Counted from the real tasks, daily reports and attendance between {data.from} and {data.to}. Late = punched in after 10:30. The ratings of the Team Lead and Department Head review are in Performance Management.</p>
        <DataTable<Row> rows={rows} noun="people" empty="No employee in the selected departments." testId="unified-performance-table" columns={[
          { head: 'Employee', cell: r => <span className="font-semibold text-slate-900">{dash(r.name)}</span> },
          { head: 'Role', cell: r => (r.role === 'DEPARTMENT_HEAD' ? 'Department Head' : r.role === 'TEAM_HEAD' ? 'Team Lead' : 'Team Member') },
          { head: 'Department', cell: r => dash(r.department) }, { head: 'Team', cell: r => dash(r.team) },
          { head: 'Tasks (done / assigned)', cell: r => `${r.tasksCompleted} / ${r.tasksAssigned}` }, { head: 'Pending', cell: r => String(r.tasksPending) },
          { head: 'Overdue', cell: r => (Number(r.tasksOverdue) > 0 ? <Pill tone="red">{String(r.tasksOverdue)}</Pill> : '0') },
          { head: 'Reports (approved / submitted)', cell: r => `${r.reportsApproved} / ${r.reportsSubmitted}` },
          { head: 'Days present', cell: r => String(r.daysPresent) }, { head: 'Days late', cell: r => String(r.daysLate) }
        ]} />
      </div>
    );
  }
  return <DataTable<Row> rows={rows} noun="meetings" empty="No meeting in this period." testId="unified-meetings-table" columns={[
    { head: 'Reference', cell: r => dash(r.reference) }, { head: 'Title', cell: r => <span className="font-semibold text-slate-900">{dash(r.title)}</span> }, { head: 'Type', cell: r => label(r.kind) },
    { head: 'When', cell: r => longDateTime(r.startsAt as string) }, { head: 'Host', cell: r => dash(r.host) }, { head: 'Department', cell: r => dash(r.department) }, { head: 'Status', cell: r => <StatusPill s={r.status} /> }
  ]} />;
};

export default UnifiedSupervisionPage;

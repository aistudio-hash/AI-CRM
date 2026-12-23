import React, { useCallback, useEffect, useState } from 'react';
import type { ReportContext, WorkReportDetail } from '../../../shared/contracts';
import type { ReportKind } from '../../../shared/reportFields';
import { ApiError } from '../../lib/api/client';
import { workReportsApi } from '../../lib/api/workReports';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { BaDailyDemoReport } from './BaDailyDemoReport';
import { DailyReportForm } from './DailyReportForm';
import { DailySummary } from './DailySummary';
import { DailyReportHierarchy } from './hierarchy/DailyReportHierarchy';
import { MyDailyReports } from './hierarchy/MyDailyReports';
import { MemberApprovals } from './MemberApprovals';
import { MyReports } from './MyReports';
import { OperationsReports, ReportingOverview } from './OperationsReports';
import { ReportDetailDialog } from './ReportDetailDialog';
import { WeeklyApprovals } from './WeeklyApprovals';
import { WeeklyDepartmentReport } from './WeeklyDepartmentReport';
import { OPEN_REPORTS_EVENT, notifyReportsChanged, takePendingReport, useReportsLive } from './reportEvents';
import { ReviewInbox } from './ReviewInbox';
import { TeamCollectiveBox } from './TeamLeadReports';
import { Tabs } from './reportUi';
import { TaskReports } from './TaskReports';
import { PreviousReports } from './previous/PreviousReports';
import { useAuth } from '../../context/AuthContext';
import { useDswAccess } from '../../lib/designStudioWeeklyAccess';
import { DesignStudioWeekly } from './dsWeekly/DesignStudioWeekly';
import { DSW_OPEN_EVENT, peekDswForward } from './dsWeekly/dswEvents';

const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : 'Something went wrong. Please try again.');

// (20270401000100) a submitted report is visible at once to every higher authority; reviewing is optional and never needed to see it
const SUBTITLE: Record<ReportContext['level'], string> = {
  MEMBER: 'Write your daily report, with or without assigned tasks. Once submitted, your Team Lead, Department Head and Operations Head see it at once.',
  TEAM_LEAD: 'Every daily report of your team, as soon as it is submitted. Your own report reaches your Department Head and Operations Head at once.',
  DEPARTMENT_HEAD: 'Every Team Lead and Team Member report of your department, as soon as it is submitted (no approval needed), and the weekly report.',
  OPERATIONS_HEAD: 'Every daily report of your departments, from the Department Head down to each Team Member, as soon as it is submitted.',
  SUPER_ADMIN: 'Every department\'s daily reports, from the Department Head down to each Team Member.'
};

/**
 * The Reports page, one for every dashboard in the reporting chain. What it shows follows the person's place in the chain (the database
 * says which: nothing here trusts a role chosen in the browser):
 *   Team Member: submit report, my reports.
 *   Team Lead: team member reports (every submitted report at once), the optional review queue, my individual report.
 *   Department Head: department reports (Team Lead and Team Member reports at once, a box per team), the optional review queue,
 *   my individual report, the weekly report.
 *   Operations Head: one box per department, opening down to every Department Head, Team Lead and Team Member report (20270401000100),
 *   and the weekly department view.
 * Every form is the same standard daily form (DailyReportForm); the weekly cycle (Department Head -> Operations Head) has its own tabs.
 * Everything refreshes by itself when a report changes (useReportsLive): only the section on screen is read again.
 */
const ReportsWorkspace: React.FC = () => {
  const [ctx, setCtx] = useState<ReportContext | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [liveKey, setLiveKey] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  // the report dialog without Download and History (a Team Lead's own submission screen)
  const [openSimple, setOpenSimple] = useState(false);
  const [editing, setEditing] = useState<WorkReportDetail | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [banner, setBanner] = useState('');
  // (20270328000100) Weekly Reports: the Department Head of Amuwa Design Studio (the database decides; every call is checked again)
  const { user, profile } = useAuth();
  const dsw = useDswAccess(user?.id);

  const isBa = profile?.salesSubRole === 'BUSINESS_ASSOCIATE';

  const loadCtx = useCallback(() => {
    setError('');
    workReportsApi.context().then(c => { setCtx(c); setTab(t => t || (c.level === 'MEMBER' ? (isBa ? 'demoReport' : 'submit') : c.level === 'OPERATIONS_HEAD' || c.level === 'SUPER_ADMIN' ? 'departments' : 'team')); }, e => setError(errText(e)));
  }, [isBa]);
  useEffect(loadCtx, [loadCtx]);

  // a reviewed weekly report (a notification) opens Weekly Reports > Forwarded Reports
  useEffect(() => {
    const on = () => setTab('dsWeekly');
    if (peekDswForward()) on();
    window.addEventListener(DSW_OPEN_EVENT, on);
    return () => window.removeEventListener(DSW_OPEN_EVENT, on);
  }, []);

  // a notification can ask for one report, whether the page is already open or not
  useEffect(() => {
    const take = () => { const id = takePendingReport(); if (id) { setOpenSimple(false); setOpenId(id); } };
    take();
    window.addEventListener(OPEN_REPORTS_EVENT, take);
    return () => window.removeEventListener(OPEN_REPORTS_EVENT, take);
  }, []);

  // a report changed for this person (submitted, approved, sent back...): read the section on screen and the counts again
  useReportsLive(useCallback(() => { setLiveKey(k => k + 1); loadCtx(); }, [loadCtx]));
  const refresh = reloadKey + liveKey;
  const openReport = (id: string) => { setOpenSimple(false); setOpenId(id); };
  const openOwn = (id: string) => { setOpenSimple(true); setOpenId(id); };

  const changed = useCallback(() => { setReloadKey(k => k + 1); notifyReportsChanged(); loadCtx(); }, [loadCtx]);
  const mineTab = ctx?.level === 'MEMBER' ? 'mine' : 'own';
  const formTab = ctx?.level === 'MEMBER' ? 'submit' : 'own';

  const startEdit = (id: string) => {
    workReportsApi.get(id).then(r => { setEditing(r); setFormKey(k => k + 1); setBanner(''); setTab(formTab); }, e => setBanner(errText(e)));
  };
  const onFormDone = (r: WorkReportDetail, submitted: boolean) => {
    setReloadKey(k => k + 1);
    loadCtx();
    if (submitted) {
      setEditing(null);
      setFormKey(k => k + 1);
      // (20270319000100) the success message is shown only once the database confirmed the submission (onDone runs after work_report_submit answered)
      // (20270401000100) the report is visible to the whole hierarchy at once: no approval is needed for anyone to see it
      const seen = (ctx?.visibleTo?.length ? ctx.visibleTo : ctx?.reportsTo ?? []).map(x => x.name).join(', ');
      setBanner(`Daily report submitted successfully.${seen ? ` It is now visible to ${seen}.` : ''}`);
      if (ctx?.level === 'MEMBER') setTab('mine');
    } else {
      setEditing(r);
      setBanner('');
    }
  };

  if (error) return <div className="p-6"><ErrorBanner message={error} onRetry={loadCtx} /></div>;
  if (!ctx) return <Spinner />;

  const kind: ReportKind | null = ctx.level === 'MEMBER' ? 'MEMBER' : ctx.level === 'TEAM_LEAD' ? 'TEAM_LEAD' : ctx.level === 'DEPARTMENT_HEAD' ? 'DEPARTMENT_HEAD' : null;
  const reportsTo = ctx.reportsTo.map(r => r.name);
  const tabs =
    // (20270326000100) every level that writes daily reports has Previous Reports: its own submitted reports, preview, edit and resubmit
    ctx.level === 'MEMBER' ? [...(isBa ? [{ id: 'demoReport', label: 'Daily Demo Report' }] : []), { id: 'submit', label: 'Daily Report' }, { id: 'previous', label: 'Previous Reports' }, { id: 'mine', label: 'My Reports', badge: ctx.needsRevision }, { id: 'taskReports', label: 'Task Reports' }]
    // (20270401000100) Team Member Reports / Department Reports show every submitted report at once (DailyReportHierarchy); the optional reviews
    // moved to a Review Queue tab
    : ctx.level === 'TEAM_LEAD' ? [{ id: 'own', label: 'My Daily Reports', badge: ctx.needsRevision }, { id: 'previous', label: 'Previous Reports' }, { id: 'team', label: 'Team Member Reports' }, { id: 'review', label: 'Review Queue', badge: ctx.pendingReview }, { id: 'overview', label: 'Team Reporting Overview' }, { id: 'taskReports', label: 'Task Reports' }]
    : ctx.level === 'DEPARTMENT_HEAD' ? [{ id: 'own', label: 'My Daily Reports', badge: ctx.needsRevision }, { id: 'previous', label: 'Previous Reports' }, { id: 'team', label: 'Department Reports' }, { id: 'approvals', label: 'Review Queue', badge: ctx.pendingReview },
        { id: 'summary', label: 'Daily Department Summary' }, { id: 'weekly', label: 'Weekly Department Report', badge: ctx.weeklyPending },
        // (20270328000100) Amuwa Design Studio's Department Head: the weekly reports built from the daily reports, forwarded to HR / the Superadmin
        ...(dsw.head ? [{ id: 'dsWeekly', label: 'Weekly Reports' }] : []), { id: 'taskReports', label: 'Task Reports' }]
    : [{ id: 'departments', label: 'Department Reports' }, { id: 'weeklyDepartments', label: 'Weekly Department View' }, { id: 'weeklyApprovals', label: 'Weekly Approvals', badge: ctx.level === 'OPERATIONS_HEAD' ? ctx.weeklyPending : 0 }, { id: 'overview', label: 'Reporting Overview' }];

  return (
    <div className="p-4 sm:p-6 space-y-4 max-w-6xl mx-auto" data-testid="reports-workspace">
      <header>
        <h1 className="text-xl font-bold text-slate-900">Daily Reports</h1>
        <p className="text-sm text-slate-500">{SUBTITLE[ctx.level]}</p>
      </header>
      <Tabs tabs={tabs} value={tab} onChange={t => { setTab(t); setBanner(''); }} />
      {banner ? <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{banner}</div> : null}

      {tab === 'taskReports' && (ctx.level === 'MEMBER' || ctx.level === 'TEAM_LEAD' || ctx.level === 'DEPARTMENT_HEAD') ? <TaskReports level={ctx.level} /> : null}

      {tab === 'demoReport' && isBa && ctx.level === 'MEMBER' ? <BaDailyDemoReport reportsTo={reportsTo} visibleTo={(ctx.visibleTo ?? []).map(v => v.name)} reloadKey={refresh} onSent={changed} /> : null}

      {tab === formTab && kind ? (
        <div className="space-y-4">
          <DailyReportForm key={`${kind}-${formKey}`} kind={kind} reportsTo={reportsTo} visibleTo={(ctx.visibleTo ?? []).map(v => v.name)} initial={editing} businessAssociate={isBa} onDone={onFormDone} onCancel={editing ? () => { setEditing(null); setFormKey(k => k + 1); } : undefined} />
          {ctx.level !== 'MEMBER' ? <MyReports reportsTo={reportsTo} reloadKey={refresh} onOpen={ctx.level === 'TEAM_LEAD' ? openOwn : openReport} onEdit={startEdit} kind={kind} /> : null}
        </div>
      ) : null}
      {/* (Daily Reports redesign) the member's own reports in the same card layout as the managers' view */}
      {tab === mineTab && ctx.level === 'MEMBER' ? <MyDailyReports reloadKey={refresh} onSubmitNew={() => { setEditing(null); setFormKey(k => k + 1); setTab(formTab); }} onPrevious={() => setTab('previous')} onEditDraft={startEdit} onChanged={changed} onOpenFull={openReport} /> : null}

      {tab === 'previous' && kind ? <PreviousReports source="WORK_REPORT" reloadKey={refresh} onChanged={changed} /> : null}

      {tab === 'team' && ctx.level === 'TEAM_LEAD' ? <DailyReportHierarchy level="TEAM_LEAD" reloadKey={refresh} onReview={openReport} /> : null}
      {tab === 'review' && ctx.level === 'TEAM_LEAD' ? <ReviewInbox member title="Review Queue (optional)" emptyText="No team member report is waiting for your review. Reviews are optional: every report is already visible to your Department Head and Operations Head." reloadKey={refresh} onOpen={openReport} /> : null}
      {tab === 'overview' && ctx.level === 'TEAM_LEAD' ? <TeamCollectiveBox reloadKey={refresh} onOpen={openReport} /> : null}
      {tab === 'summary' && ctx.level === 'DEPARTMENT_HEAD' ? <DailySummary reloadKey={refresh} /> : null}
      {tab === 'dsWeekly' && ctx.level === 'DEPARTMENT_HEAD' && dsw.head ? <DesignStudioWeekly reloadKey={refresh} /> : null}
      {tab === 'weekly' && ctx.level === 'DEPARTMENT_HEAD' ? <WeeklyDepartmentReport reloadKey={refresh} /> : null}
      {tab === 'team' && ctx.level === 'DEPARTMENT_HEAD' ? <DailyReportHierarchy level="DEPARTMENT_HEAD" reloadKey={refresh} onReview={openReport} /> : null}
      {tab === 'approvals' && ctx.level === 'DEPARTMENT_HEAD' ? (
        <div className="space-y-4">
          <MemberApprovals reloadKey={refresh} onOpen={openReport} />
          <ReviewInbox title="Team Lead reports" emptyText="No Team Lead report is waiting for you." reloadKey={refresh} onOpen={openReport} />
        </div>
      ) : null}
      {tab === 'departments' && (ctx.level === 'OPERATIONS_HEAD' || ctx.level === 'SUPER_ADMIN') ? <DailyReportHierarchy level={ctx.level} reloadKey={refresh} onReview={openReport} /> : null}
      {tab === 'weeklyDepartments' && (ctx.level === 'OPERATIONS_HEAD' || ctx.level === 'SUPER_ADMIN') ? <OperationsReports reloadKey={refresh} onOpen={openReport} canDecide={ctx.level === 'OPERATIONS_HEAD'} withInbox={false} /> : null}
      {tab === 'weeklyApprovals' && ctx.level === 'OPERATIONS_HEAD' ? (
        <div className="space-y-4">
          <WeeklyApprovals reloadKey={refresh} />
          <ReviewInbox title="Department Head daily reports" emptyText="No Department Head daily report is waiting for you." reloadKey={refresh} onOpen={openReport} />
        </div>
      ) : null}
      {tab === 'weeklyApprovals' && ctx.level === 'SUPER_ADMIN' ? <p className="text-sm text-slate-500">Weekly approvals are decided by the CEO.</p> : null}
      {tab === 'overview' && (ctx.level === 'OPERATIONS_HEAD' || ctx.level === 'SUPER_ADMIN') ? <ReportingOverview reloadKey={refresh} /> : null}

      {openId ? (
        <ReportDetailDialog
          id={openId}
          simple={openSimple}
          refreshKey={liveKey}
          onClose={() => setOpenId(null)}
          onChanged={changed}
          onEdit={r => { setOpenId(null); setEditing(r); setFormKey(k => k + 1); setTab(formTab); }}
        />
      ) : null}
    </div>
  );
};

export default ReportsWorkspace;

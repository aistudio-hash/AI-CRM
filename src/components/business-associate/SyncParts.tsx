import React from 'react';
import {
  DEMO_WORKFLOW_LABEL, QUALIFICATION_LABEL, type BaDashboardMetrics, type DemoWorkflowStatus, type LeadTemperature, type TelecallerDemoMetrics
} from '../../../shared/contracts';
import { StatCard, TEMPERATURE_DOT, TEMPERATURE_STYLE, chip } from '../telecaller/ui';

/** Small pieces both dashboards use for a synchronised lead: the same words, colours and times on the Telecaller's and the Business Associate's screens. */

const DEMO_STYLE: Record<DemoWorkflowStatus, string> = {
  DEMO_REQUIRED: 'bg-rose-50 text-rose-700',
  DEMO_PENDING: 'bg-amber-50 text-amber-700',
  DEMO_PROPOSED: 'bg-sky-50 text-sky-700',
  DEMO_SCHEDULED: 'bg-blue-50 text-blue-700',
  DEMO_CONFIRMED: 'bg-indigo-50 text-indigo-700',
  DEMO_RESCHEDULED: 'bg-amber-50 text-amber-800',
  DEMO_COMPLETED: 'bg-emerald-50 text-emerald-700',
  DEMO_CANCELLED: 'bg-slate-100 text-slate-600',
  CLIENT_NO_SHOW: 'bg-rose-50 text-rose-700',
  FOLLOW_UP_REQUIRED: 'bg-orange-50 text-orange-800'
};

// a booked demo whose time is over but nobody recorded how it went: the Business Associate still has to mark it Done / No-show (Appointo › To schedule)
const outcomePending = (status: DemoWorkflowStatus | null | undefined, endsAt?: string | null) =>
  !!endsAt && (status === 'DEMO_SCHEDULED' || status === 'DEMO_CONFIRMED' || status === 'DEMO_RESCHEDULED') && new Date(endsAt) < new Date();
export const DemoWorkflowBadge: React.FC<{ status: DemoWorkflowStatus | null | undefined; endsAt?: string | null }> = ({ status, endsAt }) =>
  outcomePending(status, endsAt) ? <span data-demo-status="OUTCOME_PENDING" className={`${chip} bg-amber-50 text-amber-800 border border-amber-200`} title="The demo time is over: mark it Done or No-show">Outcome pending</span>
  : status ? <span data-demo-status={status} className={`${chip} ${DEMO_STYLE[status]}`}>{DEMO_WORKFLOW_LABEL[status]}</span> : <span className="text-slate-400">No demo</span>;

/** Hot / Mediocre / Cold (the database stores HOT / WARM / COLD). */
export const QualificationBadge: React.FC<{ value: LeadTemperature | null | undefined }> = ({ value }) =>
  value ? (
    <span data-qualification={value} className={`${chip} items-center gap-1.5 ${TEMPERATURE_STYLE[value]}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${TEMPERATURE_DOT[value]}`} aria-hidden="true" />
      {QUALIFICATION_LABEL[value]}
    </span>
  ) : (
    <span className="text-slate-400">-</span>
  );

export const dayText = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '-');
export const clockText = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }) : '-');
export const stampText = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '-';

/** The Business Associate's overview cards. The numbers come from one database function that counts the rows the tables list. */
export const BaMetricCards: React.FC<{ metrics: BaDashboardMetrics | null; onOpen?: (target: 'leads' | 'demos' | 'follow-ups') => void }> = ({ metrics: m, onOpen }) => {
  const v = (n: number | undefined) => (m ? n ?? 0 : '…');
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3" data-testid="ba-metrics" aria-busy={!m}>
      <StatCard label="Total Assigned Leads" value={v(m?.totalAssignedLeads)} onClick={onOpen ? () => onOpen('leads') : undefined} />
      <StatCard label="Hot Leads" value={v(m?.hotLeads)} tone="red" />
      <StatCard label="Mediocre Leads" value={v(m?.mediocreLeads)} tone="amber" />
      <StatCard label="Cold Leads" value={v(m?.coldLeads)} tone="sky" />
      <StatCard label="Pending Demos" value={v(m?.pendingDemos)} tone="amber" onClick={onOpen ? () => onOpen('demos') : undefined} />
      <StatCard label="Upcoming Demos" value={v(m?.upcomingDemos)} onClick={onOpen ? () => onOpen('demos') : undefined} />
      <StatCard label="Today's Demos" value={v(m?.todaysDemos)} />
      <StatCard label="Completed Demos" value={v(m?.completedDemos)} tone="green" />
      <StatCard label="Cancelled Demos" value={v(m?.cancelledDemos)} />
      <StatCard label="Pending Follow-ups" value={v(m?.pendingFollowUps)} tone="amber" onClick={onOpen ? () => onOpen('follow-ups') : undefined} />
    </div>
  );
};

/** The Telecaller's two cards the request asks for, plus the demo split. */
export const TelecallerDemoCards: React.FC<{ metrics: TelecallerDemoMetrics | null; onOpen?: () => void; hideTotal?: boolean }> = ({ metrics: m, onOpen, hideTotal }) => {
  const v = (n: number | undefined) => (m ? n ?? 0 : '…');
  return (
    <div className={`grid grid-cols-2 ${hideTotal ? 'md:grid-cols-4' : 'md:grid-cols-5'} gap-3`} data-testid="tc-demo-metrics" aria-busy={!m}>
      {/* Home already shows Total Leads in its summary */}
      {!hideTotal && <StatCard label="Total Leads" value={v(m?.totalLeads)} />}
      <StatCard label="My Demos" value={v(m?.myDemos)} onClick={onOpen} />
      <StatCard label="Waiting for the BA" value={v(m?.demosRequired)} tone="amber" />
      {/* every booked demo not closed yet, past ones waiting for the BA's outcome included (telecaller_demo_metrics) */}
      <StatCard label="Booked, not closed" value={v(m?.demosScheduled)} tone="blue" />
      <StatCard label="Completed" value={v(m?.demosCompleted)} tone="green" />
    </div>
  );
};

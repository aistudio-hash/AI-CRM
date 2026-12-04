import React, { useState } from 'react';
import { ChevronDown, FileText } from 'lucide-react';
import type { DailyReportPerson } from '../../../../shared/contracts';
import { dateLabel, timeLabel } from '../reportUi';

/** (20270401000100) The primary status of a daily report: Submitted or Pending Submission (never an approval stage). */
export const SubmittedPill: React.FC<{ submitted: boolean; partial?: string }> = ({ submitted, partial }) => (
  <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 whitespace-nowrap ${
    partial ? 'bg-sky-50 text-sky-700 ring-sky-200' : submitted ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200'}`}>
    {partial ?? (submitted ? 'Submitted' : 'Pending Submission')}
  </span>
);

/** Reviewed / Not reviewed: information only, it never limits who can read the report. */
export const ReviewChip: React.FC<{ reviewed: boolean; by?: string | null; compact?: boolean }> = ({ reviewed, by, compact }) => (
  <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${reviewed ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-500'}`}
    title="Review status is for information only">
    {reviewed ? (compact || !by ? 'Reviewed' : `Reviewed by ${by}`) : 'Not reviewed'}
  </span>
);

const LEVEL: Record<DailyReportPerson['level'], string> = { DEPARTMENT_HEAD: 'Department Head', TEAM_LEAD: 'Team Lead', MEMBER: 'Team Member' };

/**
 * One employee's card: name, designation, team, report date, Submitted / Pending Submission, submission time and View Report. A card with one
 * report opens it; with several (a longer range) it expands to list them, each opening on its own. Cards expand independently.
 */
export const PersonCard: React.FC<{ person: DailyReportPerson; single: boolean; onOpen: (reportId: string) => void; showDepartment?: boolean }> = ({ person: p, single, onOpen, showDepartment }) => {
  const [open, setOpen] = useState(false);
  const latest = p.reports[0];
  const submitted = p.submitted > 0;
  const partial = !single && submitted && p.pending > 0 ? `${p.submitted} of ${p.expected} submitted` : undefined;
  const click = () => { if (p.reports.length === 1) onOpen(p.reports[0].id); else if (p.reports.length > 1) setOpen(o => !o); };
  return (
    <div className={`rounded-xl border bg-white shadow-xs transition-colors ${submitted ? 'border-slate-200 hover:border-indigo-300' : p.expected === 0 ? 'border-slate-200' : 'border-amber-200 bg-amber-50/30'}`}
      data-testid="daily-report-person" data-person={p.id} data-status={p.status}>
      <button type="button" onClick={click} disabled={!submitted} aria-expanded={p.reports.length > 1 ? open : undefined}
        aria-label={submitted ? `View ${p.name}'s daily report` : `${p.name}: report pending`}
        className="w-full text-left px-3 py-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 disabled:cursor-default">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0">
            <span className="block text-sm font-bold text-slate-900 break-words">{p.name}</span>
            <span className="block text-[11px] text-slate-500">{p.designation ?? LEVEL[p.level]}{p.team ? ` - ${p.team}` : ''}{showDepartment ? ` - ${p.department}` : ''}</span>
          </span>
          {!submitted && p.expected === 0
            ? <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 whitespace-nowrap bg-slate-50 text-slate-500 ring-slate-200">No report due</span>
            : <SubmittedPill submitted={submitted && p.pending === 0} partial={partial} />}
        </span>
        <span className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
          <span>Report date: <b className="text-slate-800">{latest ? dateLabel(latest.reportDate) : '-'}</b></span>
          <span>Submitted: <b className="text-slate-800">{latest?.firstSubmittedAt ? timeLabel(latest.firstSubmittedAt) : '-'}</b></span>
          {p.level === 'MEMBER' && p.reportingTo ? <span className="col-span-2">Reports to: {p.reportingTo}</span> : null}
        </span>
        {submitted ? (
          <span className="mt-2 flex items-center justify-between gap-2">
            {latest ? <ReviewChip reviewed={latest.reviewed} compact /> : <span />}
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-700">
              {p.reports.length > 1 ? <>{p.reports.length} reports <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" /></> : <><FileText className="w-3.5 h-3.5" aria-hidden="true" /> View Report</>}
            </span>
          </span>
        ) : <span className={`mt-2 block text-[11px] ${p.expected === 0 ? 'text-slate-500' : 'text-amber-800'}`}>{p.expected === 0 ? 'No working day in this period (leave, holiday or joined later).' : 'No report submitted for this period yet.'}</span>}
      </button>
      {open && p.reports.length > 1 ? (
        <ul className="border-t border-slate-100 px-2 py-1.5 space-y-1">
          {p.reports.map(r => (
            <li key={r.id}>
              <button type="button" onClick={() => onOpen(r.id)} className="w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
                <span className="font-semibold text-slate-800">{dateLabel(r.reportDate)}</span>
                <span className="text-slate-500">{timeLabel(r.firstSubmittedAt)}</span>
                <ReviewChip reviewed={r.reviewed} compact />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
};

export const PersonGrid: React.FC<{ people: DailyReportPerson[]; single: boolean; onOpen: (id: string) => void; empty: string; showDepartment?: boolean }> = ({ people, single, onOpen, empty, showDepartment }) =>
  people.length === 0 ? <p className="text-sm text-slate-500 py-2">{empty}</p> : (
    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
      {people.map(p => <PersonCard key={p.id} person={p} single={single} onOpen={onOpen} showDepartment={showDepartment} />)}
    </div>
  );

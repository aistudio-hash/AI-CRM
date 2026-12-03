import React from 'react';
import type { DswApproval, DswPerson, DswReport, DswSubmission, DswSummary } from '../../../../shared/contracts';

/**
 * How an Amuwa Design Studio weekly report reads on screen (20270328000100): the same content as the PDF, from the database's report (built from
 * the daily reports, or the copy saved when it was forwarded). Used by the Department Head, HR and the Super Admin.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dswDay = (iso: string | null | undefined) => {
  if (!iso) return '-';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return `${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
};
export const dswWeekday = (iso: string) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${iso.slice(0, 10)}T00:00:00Z`).getUTCDay()];
export const dswPeriod = (from: string, to: string) => `${dswDay(from)} - ${dswDay(to)}`;
const TIME = new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const dswTime = (iso: string | null | undefined) => (iso ? TIME.format(new Date(iso)) : '-');

type Tone = 'green' | 'amber' | 'red' | 'grey' | 'blue';
const TONE: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200', amber: 'bg-amber-50 text-amber-800 ring-amber-200', red: 'bg-rose-50 text-rose-700 ring-rose-200',
  grey: 'bg-slate-100 text-slate-600 ring-slate-200', blue: 'bg-sky-50 text-sky-700 ring-sky-200'
};
export const Badge: React.FC<{ tone: Tone; children: React.ReactNode; testId?: string }> = ({ tone, children, testId }) => (
  <span data-testid={testId} className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${TONE[tone]}`}>{children}</span>
);
export const APPROVAL: Record<DswApproval, { label: string; tone: Tone }> = {
  APPROVED: { label: 'Approved', tone: 'green' }, PENDING: { label: 'Pending approval', tone: 'amber' }, RETURNED: { label: 'Returned', tone: 'red' },
  REJECTED: { label: 'Rejected', tone: 'red' }, MIXED: { label: 'Partly approved', tone: 'amber' }, NOT_SUBMITTED: { label: 'No report', tone: 'grey' }
};
export const SUBMISSION: Record<DswSubmission, { label: string; tone: Tone }> = {
  SUBMITTED: { label: 'All submitted', tone: 'green' }, PARTIAL: { label: 'Some missing', tone: 'amber' }, MISSING: { label: 'Missing', tone: 'red' },
  NOT_EXPECTED: { label: 'Not expected', tone: 'grey' }
};
const DAY: Record<string, { label: string; tone: Tone }> = {
  APPROVED: { label: 'Approved', tone: 'green' }, PENDING: { label: 'Pending approval', tone: 'amber' }, RETURNED: { label: 'Returned', tone: 'red' }, REJECTED: { label: 'Rejected', tone: 'red' }
};

export const SummaryCards: React.FC<{ s: DswSummary; forwarded?: number }> = ({ s, forwarded }) => {
  const cards: { label: string; value: number; hint?: string; tone?: string }[] = [
    { label: 'Total employees', value: s.employees, hint: `${s.teamLeads} Team Lead${s.teamLeads === 1 ? '' : 's'}, ${s.members} member${s.members === 1 ? '' : 's'}` },
    { label: 'Reports submitted', value: s.submitted, hint: `of ${s.expected} expected` },
    { label: 'Reports missing', value: s.missing, hint: `${s.peopleWithoutReport} with no report`, tone: s.missing ? 'text-rose-700' : undefined },
    { label: 'Pending approval', value: s.pending, tone: s.pending ? 'text-amber-700' : undefined },
    { label: 'Reports approved', value: s.approved, tone: 'text-emerald-700', hint: s.returned ? `${s.returned} returned / rejected` : undefined },
    ...(forwarded === undefined ? [] : [{ label: 'Reports forwarded', value: forwarded, tone: 'text-sky-700' }])
  ];
  return (
    <div className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${forwarded === undefined ? 'lg:grid-cols-5' : 'lg:grid-cols-6'}`} data-testid="dsw-summary">
      {cards.map(c => (
        <div key={c.label} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{c.label}</p>
          <p className={`text-2xl font-bold ${c.tone ?? 'text-slate-900'}`} data-testid={`dsw-card-${c.label.toLowerCase().replace(/\s+/g, '-')}`}>{c.value}</p>
          {c.hint ? <p className="text-[11px] text-slate-500">{c.hint}</p> : null}
        </div>
      ))}
    </div>
  );
};

const Text: React.FC<{ label: string; text: string | null | undefined }> = ({ label, text }) => (
  <div className="grid gap-1 sm:grid-cols-[8rem_1fr]">
    <dt className="text-xs font-semibold text-slate-500">{label}</dt>
    <dd className="text-sm text-slate-800 whitespace-pre-wrap break-words">{text?.trim() ? text : <span className="text-slate-400">-</span>}</dd>
  </div>
);

/** One employee's week: who, the counts, the missing days, and each day's three fields with its approval. */
export const PersonWeek: React.FC<{ p: DswPerson }> = ({ p }) => (
  <article className="rounded-xl border border-slate-200 bg-white" data-testid="dsw-person" data-id={p.id}>
    <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5">
      <div>
        <h4 className="text-sm font-bold text-slate-900">{p.name}{!p.active ? <span className="ml-1 text-xs font-normal text-slate-500">(no longer active)</span> : null}</h4>
        <p className="text-xs text-slate-500">{p.designation ?? (p.kind === 'TEAM_LEAD' ? 'Team Lead' : 'Team Member')} · {p.team}{p.kind === 'MEMBER' ? ` · Team Lead: ${p.lead ?? 'not assigned'}` : ' · Team Lead'}</p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Badge tone={SUBMISSION[p.submission].tone}>{p.submittedDays}/{p.expectedDays} · {SUBMISSION[p.submission].label}</Badge>
        <Badge tone={APPROVAL[p.approval].tone}>{p.approvalLevel === 'TEAM_LEAD' ? 'Team Lead' : 'Department Head'}: {APPROVAL[p.approval].label}</Badge>
      </div>
    </header>
    <div className="space-y-3 px-4 py-3">
      {p.missingDates.length ? (
        <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-800" data-testid="dsw-missing">
          <b>Missing reports ({p.missingDates.length}):</b> {p.missingDates.map(d => `${dswWeekday(d)} ${dswDay(d)}`).join(', ')}. Missing days are not counted as work.
        </p>
      ) : null}
      <dl className="space-y-1.5">
        <Text label="Assigned tasks" text={p.assignedTasks.length ? p.assignedTasks.join('; ') : 'No assigned task'} />
        <Text label="Completed tasks" text={p.completedTasks.length ? p.completedTasks.join('; ') : '-'} />
      </dl>
      {p.days.length === 0 ? <p className="text-sm text-slate-500">No daily report was submitted in this period.</p> : (
        <ol className="space-y-3">
          {p.days.map(d => (
            <li key={d.reportId} className="rounded-lg border border-slate-100 p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-slate-900">{dswWeekday(d.date)}, {dswDay(d.date)}</span>
                <Badge tone={DAY[d.approval]?.tone ?? 'grey'}>{DAY[d.approval]?.label ?? d.approval}{d.reviewer && d.approval !== 'PENDING' ? ` · ${d.reviewer}` : ''}</Badge>
              </div>
              <dl className="space-y-1.5">
                <Text label="Work Completed" text={d.workCompleted} />
                <Text label="Work Pending" text={d.pendingWork} />
                <Text label="Additional Note" text={d.remarks} />
                {d.reviewComment && d.approval !== 'APPROVED' ? <Text label="Reviewer remarks" text={d.reviewComment} /> : null}
              </dl>
            </li>
          ))}
        </ol>
      )}
    </div>
  </article>
);

/** A whole report: the summary, then team by team (the team's figures and each person). */
export const DswReportBody: React.FC<{ r: DswReport }> = ({ r }) => (
  <div className="space-y-4" data-testid="dsw-report">
    <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      <div className="flex gap-2"><dt className="w-32 text-slate-500">Department</dt><dd className="font-medium text-slate-900">{r.department}</dd></div>
      <div className="flex gap-2"><dt className="w-32 text-slate-500">Department Head</dt><dd className="font-medium text-slate-900">{r.departmentHeads.join(', ') || '-'}</dd></div>
      <div className="flex gap-2"><dt className="w-32 text-slate-500">Reporting week</dt><dd className="font-medium text-slate-900">{dswPeriod(r.periodStart, r.periodEnd)}</dd></div>
      <div className="flex gap-2"><dt className="w-32 text-slate-500">Built</dt><dd className="font-medium text-slate-900">{dswTime(r.generatedAt)}</dd></div>
    </dl>
    <SummaryCards s={r.summary} />
    {r.teams.map(t => {
      const people = r.people.filter(p => (p.teamId ?? null) === (t.teamId ?? null));
      if (!people.length) return null;
      return (
        <section key={t.teamId ?? 'none'} className="space-y-2">
          <h3 className="text-sm font-bold text-slate-900">Team: {t.team}{t.leads.length ? <span className="font-normal text-slate-500"> · Team Lead: {t.leads.join(', ')}</span> : null}</h3>
          {people.map(p => <PersonWeek key={p.id} p={p} />)}
        </section>
      );
    })}
    {r.people.length === 0 ? <p className="text-sm text-slate-500">Nobody of this department reported or was expected to report in this period.</p> : null}
  </div>
);

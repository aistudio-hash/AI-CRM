import React, { useMemo, useState } from 'react';
import type { AiStudioPerson, AiStudioProject, AiStudioRole, AiStudioWorkSummaryPeriod } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Card, fieldCls } from '../tasks/head/headParts';
import { dateText, todayIso, useLoad } from './ui';
import { kindsText } from './reportEntryText';
import { summaryChoices, summaryPeriodError, summaryReportsText, type SummaryChoice } from './workSummaryText';

/**
 * Phase 7d (20270415002200): a read-only summary of the work recorded in a period, for the reader themselves, a Team Lead's team, a person
 * or a project. Who may read whose is decided by the database (anything else is "not found"); the choices offered here only follow the
 * reader's role. Tickets are counts only (D8). Nothing here is a score.
 */
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

export const WorkSummaries: React.FC<{ role: AiStudioRole; people?: AiStudioPerson[]; projects?: AiStudioProject[] }> = ({ role, people = [], projects = [] }) => {
  const today = todayIso();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const choices = useMemo(() => summaryChoices(role, people, projects), [role, people, projects]);
  const [choice, setChoice] = useState<string>(() => choices[0]?.key ?? 'PERSON:');
  const picked: SummaryChoice = choices.find(c => c.key === choice) ?? choices[0];
  const periodError = summaryPeriodError(from, to, today);
  const load = useLoad<AiStudioWorkSummaryPeriod | null>(
    () => (periodError || !picked ? Promise.resolve(null) : aiStudioApi.workSummary({ scope: picked.scope, id: picked.id ?? undefined, from, to })),
    [picked?.key, from, to, periodError]
  );
  const s = periodError ? null : load.data;
  return (
    <div data-testid="work-summaries"><Card label="Work summaries" className="p-5 space-y-4">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <label className="block text-xs font-semibold text-slate-600">Summary of
          <select className={`${fieldCls} mt-1`} value={picked?.key} onChange={e => setChoice(e.target.value)} aria-label="Summary of">
            {groupsOf(choices).map(g => (
              <optgroup key={g.label} label={g.label}>
                {g.items.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="block text-xs font-semibold text-slate-600">From
          <input type="date" className={`${fieldCls} mt-1`} value={from} max={to} onChange={e => setFrom(e.target.value)} aria-label="From" />
        </label>
        <label className="block text-xs font-semibold text-slate-600">To
          <input type="date" className={`${fieldCls} mt-1`} value={to} min={from} max={today} onChange={e => setTo(e.target.value)} aria-label="To" />
        </label>
      </div>
      {periodError && <p className="text-sm font-semibold text-rose-700" role="alert" data-testid="summary-period-error">{periodError}</p>}
      {!periodError && load.error && <ErrorBanner message={load.error} onRetry={load.reload} />}
      {!periodError && load.loading && !load.data && <Spinner label="Adding up the work…" />}
      {!periodError && !load.loading && !load.error && load.data === null && (
        <p className="text-sm text-slate-500" data-testid="summary-off">Work summaries are not switched on yet.</p>
      )}
      {s && <SummaryView s={s} />}
    </Card></div>
  );
};

const groupsOf = (choices: SummaryChoice[]) => {
  const out: { label: string; items: SummaryChoice[] }[] = [];
  for (const c of choices) {
    const g = out.find(x => x.label === c.group);
    if (g) g.items.push(c); else out.push({ label: c.group, items: [c] });
  }
  return out;
};

const SummaryView: React.FC<{ s: AiStudioWorkSummaryPeriod }> = ({ s }) => {
  const kinds = kindsText({ byKind: s.totals.byKind });
  const tiles: [string, number | null][] = [
    ['People', s.scope === 'PERSON' ? null : s.totals.people], ['Work updates', s.totals.entries], ['Tasks worked on', s.totals.tasksWorked],
    ['Completed', s.totals.completed], ['Approved reports', s.totals.approvedReports], ['Ticket updates', s.totals.ticketUpdates]
  ];
  const shown = tiles.filter((t): t is [string, number] => t[1] !== null && t[1] !== undefined);
  return (
    <div className="space-y-3" data-testid="summary-view">
      <h3 className="text-sm font-extrabold text-slate-900" data-testid="summary-title">
        {s.title ?? '-'} · {dateText(s.from)} to {dateText(s.to)}
      </h3>
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2" data-testid="summary-totals">
        {shown.map(([k, v]) => (
          <div key={k} className="rounded-lg border border-slate-200 px-2.5 py-2">
            <dt className="text-[11px] text-slate-500">{k}</dt>
            <dd className="text-base font-extrabold text-slate-900">{v}</dd>
          </div>
        ))}
      </dl>
      {kinds && <p className="text-xs text-slate-600" data-testid="summary-kinds">Work updates: {kinds}</p>}
      {s.people.length === 0 || s.totals.entries + s.totals.completed + (s.totals.approvedReports ?? 0) + (s.totals.ticketUpdates ?? 0) === 0 ? (
        <p className="text-sm text-slate-500" data-testid="summary-empty">No work was recorded in this period.</p>
      ) : s.scope !== 'PERSON' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[40rem] text-sm" data-testid="summary-table">
            <caption className="sr-only">Work by person</caption>
            <thead className="bg-slate-50 text-left text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-3 py-2">Person</th>
                <th scope="col" className="px-3 py-2 text-right">Work updates</th>
                <th scope="col" className="px-3 py-2 text-right">Tasks</th>
                <th scope="col" className="px-3 py-2 text-right">Helped on</th>
                <th scope="col" className="px-3 py-2 text-right">Completed</th>
                {s.scope !== 'PROJECT' && <th scope="col" className="px-3 py-2">Reports</th>}
                {s.scope !== 'PROJECT' && <th scope="col" className="px-3 py-2 text-right">Ticket updates</th>}
              </tr>
            </thead>
            <tbody>
              {s.people.map(p => (
                <tr key={p.profileId} className="border-t border-slate-100" data-testid="summary-row">
                  <th scope="row" className="px-3 py-2 text-left font-semibold text-slate-900">{p.name}</th>
                  <td className="px-3 py-2 text-right">{p.entries}</td>
                  <td className="px-3 py-2 text-right">{p.tasksWorked}</td>
                  <td className="px-3 py-2 text-right">{p.helpedTasks}</td>
                  <td className="px-3 py-2 text-right">{p.completed}</td>
                  {s.scope !== 'PROJECT' && <td className="px-3 py-2 text-xs text-slate-600">{summaryReportsText(p.reports)}</td>}
                  {s.scope !== 'PROJECT' && <td className="px-3 py-2 text-right">{p.ticketUpdates ?? '-'}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.scope === 'PERSON' && s.people[0] && (
        <p className="text-xs text-slate-600" data-testid="summary-person-reports">
          Daily reports: {summaryReportsText(s.people[0].reports)} · helped on {s.people[0].helpedTasks} task{s.people[0].helpedTasks === 1 ? '' : 's'} of other people
          {s.people[0].tickets !== null && ` · ${s.people[0].ticketUpdates} ticket update${s.people[0].ticketUpdates === 1 ? '' : 's'} on ${s.people[0].tickets} ticket${s.people[0].tickets === 1 ? '' : 's'}`}
        </p>
      )}
      <p className="text-[11px] text-slate-400">Counted from what was recorded on the tasks, the tickets and the daily reports. These are counts, not a score.</p>
    </div>
  );
};

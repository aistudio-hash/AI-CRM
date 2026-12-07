import React, { useEffect, useState } from 'react';
import type { AiStudioCapacity, AiStudioCapacityPerson } from '../../../shared/contracts';
import { aiStudioWorkloadSettingsSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, primaryBtn } from '../tasks/head/headParts';
import { StageBadge } from './TaskStages';
import { dateText, useLoad } from './ui';
import {
  LOAD_LABEL, LOAD_TONE, WORKLOAD_WINDOWS, capacityText, effortText, indiaToday, isCapacity, loadReason, openFacts, workloadSummary, workloadWindow,
  type WorkloadWindowKey
} from './workloadText';

/**
 * Phase 4c (20270414001100): workload and capacity. Whom the reader sees is the database's: a Team Member themselves, a Team Lead their
 * team, the Managing Director and the Department Head everyone of AI Studio. Each person: their open work, the next deadlines the reader
 * may open, the effort due in the window against the hours they have left (working days, minus approved leave). The load is judged only
 * when enough of the work is estimated. Before the migration the API answers null and the card is not shown.
 */

const PersonRow: React.FC<{ p: AiStudioCapacityPerson; hoursPerDay: number }> = ({ p, hoursPerDay }) => (
  <li className="px-4 py-3" data-testid="workload-person" data-load={p.load}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="font-semibold text-slate-800">{p.name}{p.self && <span className="ml-1.5 text-xs font-normal text-slate-500">(you)</span>}</p>
        <p className="text-xs text-slate-500">{p.role === 'TEAM_HEAD' ? 'Team Lead' : p.role === 'TEAM_MEMBER' ? (p.team ?? 'Team Member') : 'Managing Director'}</p>
      </div>
      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${LOAD_TONE[p.load]}`} data-testid="workload-load">{LOAD_LABEL[p.load]}</span>
    </div>
    <p className="mt-1 text-xs text-slate-600" data-testid="workload-reason">{loadReason(p)}</p>
    <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-3">
      <div><dt className="text-slate-500">Open work</dt><dd className="text-slate-800">{openFacts(p).join(' · ')}</dd></div>
      <div><dt className="text-slate-500">Due in the window</dt><dd className="text-slate-800">{effortText(p)}</dd></div>
      <div><dt className="text-slate-500">Available</dt><dd className="text-slate-800">{capacityText(p, hoursPerDay)}</dd></div>
    </dl>
    {p.nextDeadlines.length > 0 && (
      <ul className="mt-2 space-y-1 text-xs" aria-label={`Next deadlines of ${p.name}`}>
        {p.nextDeadlines.map(d => (
          <li key={d.id} className="flex flex-wrap items-center gap-2" data-testid="workload-deadline">
            <span className={d.overdue ? 'font-semibold text-rose-700' : 'text-slate-600'}>{d.overdue ? 'Overdue since' : 'Due'} {dateText(d.dueDate)}</span>
            {d.taskKey && <span className="font-mono text-slate-500">{d.taskKey}</span>}
            <span className="min-w-0 truncate text-slate-800">{d.title}</span>
            <StageBadge stage={d.devStage} />
          </li>
        ))}
      </ul>
    )}
  </li>
);

export const WorkloadCard: React.FC = () => {
  const [windowKey, setWindowKey] = useState<WorkloadWindowKey>('2W');
  const range = workloadWindow(windowKey, indiaToday());
  const w = useLoad<AiStudioCapacity | null>(() => aiStudioApi.workload(range.from, range.to), [range.from, range.to]);
  const [hoursDraft, setHoursDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const data = isCapacity(w.data) ? w.data : null;
  const savedHours = data?.hoursPerDay;
  useEffect(() => { if (savedHours != null) setHoursDraft(String(savedHours)); }, [savedHours]);
  if (w.data === null && !w.error && !w.loading) return null;

  const saveHours = async () => {
    const parsed = aiStudioWorkloadSettingsSchema.safeParse({ hoursPerDay: Number(hoursDraft) });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the hours.'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.saveWorkloadSettings(parsed.data.hoursPerDay);
      toast.success('The hours of a working day are saved.');
      w.reload();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };

  return (
    <Card label="Workload and capacity">
      <CardHead title="Workload and capacity"
        hint="The work due against the hours left: working days, minus approved leave. The load is judged only when most of the work has an estimate."
        right={(
          <label className="text-xs text-slate-600">
            <span className="sr-only">Window</span>
            <select className={`${fieldCls} w-40`} value={windowKey} onChange={e => setWindowKey(e.target.value as WorkloadWindowKey)} data-testid="workload-window">
              {WORKLOAD_WINDOWS.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
            </select>
          </label>
        )} />
      {w.error && <div className="p-4"><ErrorBanner message={w.error} onRetry={w.reload} /></div>}
      {error && <div className="px-4 pt-3"><ErrorBanner message={error} /></div>}
      {w.loading && !data && <Spinner label="Loading the workload…" />}
      {data && (
        <div className="pb-4" data-testid="workload-card">
          <p className="px-4 pt-3 text-xs text-slate-600" data-testid="workload-summary">
            {dateText(data.from)} to {dateText(data.to)}. {workloadSummary(data)}
          </p>
          {data.people.length === 0
            ? <p className="px-4 py-6 text-center text-sm text-slate-500">Nobody to show for this window.</p>
            : <ul className="mt-2 divide-y divide-slate-100">{data.people.map(p => <PersonRow key={p.id} p={p} hoursPerDay={data.hoursPerDay} />)}</ul>}
          {data.canEditSettings ? (
            <div className="mt-2 flex flex-wrap items-end gap-3 px-4" data-testid="workload-settings">
              <label className="text-xs text-slate-600" htmlFor="workload-hours">Hours of a working day</label>
              <input id="workload-hours" type="number" min={1} max={12} step={0.5} className={`${fieldCls} w-24`} value={hoursDraft} disabled={saving}
                onChange={e => setHoursDraft(e.target.value)} />
              <button type="button" className={primaryBtn} disabled={saving || Number(hoursDraft) === data.hoursPerDay} onClick={() => void saveHours()}>
                {saving ? 'Saving…' : 'Save the hours'}
              </button>
            </div>
          ) : (
            <p className="mt-2 px-4 text-xs text-slate-500">A working day counts {data.hoursPerDay} hours (set by the Managing Director).</p>
          )}
        </div>
      )}
    </Card>
  );
};

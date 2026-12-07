import React, { useEffect, useState } from 'react';
import type { DevBugSlaSettings, DevBugSlaTarget } from '../../../shared/contracts';
import { bugSlaSettingsSchema } from '../../../shared/validation';
import { bugsApi } from '../../lib/api/bugs';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, primaryBtn } from '../tasks/head/headParts';
import { SLA_TARGET_LABEL, slaDayMinutes, slaMinutes } from '../bugs/ticketSlaText';
import { useLoad } from './ui';

/**
 * Phase 3c (20270414000800): the developer tickets' reply targets and the hours that count (D6). The Managing Director changes them and
 * reads numbers only (D8: no title or reference of a ticket); developers read them. Anyone else gets null from the database and sees nothing,
 * as before the migration runs. The database checks every value again and audits the change.
 */
type Draft = { coverageStart: string; coverageEnd: string; urgentAllDays: boolean; enabled: boolean; targets: Record<string, { r: string; e: string; z: string }> };

const toDraft = (s: DevBugSlaSettings): Draft => ({
  coverageStart: s.coverageStart, coverageEnd: s.coverageEnd, urgentAllDays: s.urgentAllDays, enabled: s.enabled,
  targets: Object.fromEntries(s.targets.map(t => [t.targetKey, { r: String(t.responseMinutes), e: t.escalateAfterMinutes == null ? '' : String(t.escalateAfterMinutes), z: t.resolutionMinutes == null ? '' : String(t.resolutionMinutes) }]))
});
const num = (v: string): number | null => (v.trim() === '' ? null : Number(v));

export const TicketSlaCard: React.FC = () => {
  const s = useLoad<DevBugSlaSettings | null>(() => bugsApi.slaSettings(), []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (s.data) setDraft(toDraft(s.data)); }, [s.data]);
  if (s.data === null && !s.error) return null;
  const data = s.data;
  const edit = !!data?.canEdit && !!draft;
  const setTarget = (k: string, f: 'r' | 'e' | 'z', v: string) => setDraft(d => (d ? { ...d, targets: { ...d.targets, [k]: { ...d.targets[k], [f]: v } } } : d));
  const save = async () => {
    if (!draft || !data) return;
    const body = {
      coverageStart: draft.coverageStart, coverageEnd: draft.coverageEnd, urgentAllDays: draft.urgentAllDays, enabled: draft.enabled,
      targets: data.targets.map(t => ({ targetKey: t.targetKey, responseMinutes: num(draft.targets[t.targetKey].r), escalateAfterMinutes: num(draft.targets[t.targetKey].e), resolutionMinutes: num(draft.targets[t.targetKey].z) }))
    };
    const parsed = bugSlaSettingsSchema.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the values.'); return; }
    setSaving(true);
    setError('');
    try {
      await bugsApi.saveSlaSettings(parsed.data);
      toast.success('The reply targets are saved.');
      s.reload();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  const day = data ? slaDayMinutes(data.coverageStart, data.coverageEnd) : 540;
  const row = (t: DevBugSlaTarget) => (
    <tr key={t.targetKey}>
      <td className="px-4 py-2 font-semibold text-slate-800">{SLA_TARGET_LABEL[t.targetKey] ?? t.targetKey}</td>
      {edit ? (
        <>
          <td className="px-4 py-2"><input type="number" min={1} step={1} className={`${fieldCls} w-24`} value={draft.targets[t.targetKey]?.r ?? ''} disabled={saving}
            onChange={e => setTarget(t.targetKey, 'r', e.target.value)} aria-label={`${SLA_TARGET_LABEL[t.targetKey]}: reply target in working minutes`} /></td>
          <td className="px-4 py-2"><input type="number" min={1} step={1} className={`${fieldCls} w-24`} value={draft.targets[t.targetKey]?.e ?? ''} disabled={saving} placeholder="never"
            onChange={e => setTarget(t.targetKey, 'e', e.target.value)} aria-label={`${SLA_TARGET_LABEL[t.targetKey]}: tell the Managing Director after, in working minutes`} /></td>
          <td className="px-4 py-2"><input type="number" min={1} step={1} className={`${fieldCls} w-24`} value={draft.targets[t.targetKey]?.z ?? ''} disabled={saving} placeholder="none"
            onChange={e => setTarget(t.targetKey, 'z', e.target.value)} aria-label={`${SLA_TARGET_LABEL[t.targetKey]}: resolution target in working minutes`} /></td>
        </>
      ) : (
        <>
          <td className="px-4 py-2">{slaMinutes(t.responseMinutes)}{t.responseMinutes >= day && day > 0 && t.responseMinutes % day === 0 ? ` (${t.responseMinutes / day} working day${t.responseMinutes / day === 1 ? '' : 's'})` : ''}</td>
          <td className="px-4 py-2">{t.escalateAfterMinutes == null ? 'Never' : slaMinutes(t.escalateAfterMinutes)}</td>
          <td className="px-4 py-2">{t.resolutionMinutes == null ? 'None yet' : slaMinutes(t.resolutionMinutes)}</td>
        </>
      )}
    </tr>
  );
  return (
    <Card label="Developer ticket reply targets">
      <CardHead title="Developer ticket reply targets"
        hint={data?.canEdit ? 'How soon the Developer Team replies to a raised issue, in working time. Past the target the team lead is told; past the escalation time, you are told how many.'
                            : 'How soon the Developer Team replies to a raised issue, in working time (set by the Managing Director).'} />
      {s.error && <div className="p-4"><ErrorBanner message={s.error} onRetry={s.reload} /></div>}
      {error && <div className="px-4 pt-3"><ErrorBanner message={error} /></div>}
      {s.loading && !data && <Spinner label="Loading the targets…" />}
      {data && (
        <div className="space-y-3 pb-4" data-testid="ticket-sla-card">
          <ul className="flex flex-wrap gap-2 px-4 pt-3 text-xs" aria-label="Developer tickets now" data-testid="ticket-sla-summary">
            <li className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1"><b>{data.summary.open}</b> open</li>
            <li className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1"><b>{data.summary.urgent}</b> urgent</li>
            <li className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1"><b>{data.summary.untriaged}</b> to triage</li>
            <li className={`rounded-full border px-2.5 py-1 ${data.summary.pastReplyTarget ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-slate-200 bg-slate-50'}`}><b>{data.summary.pastReplyTarget}</b> past the reply target</li>
            <li className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1"><b>{data.summary.escalated}</b> escalated</li>
          </ul>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead><tr className="border-b border-slate-100 text-left text-[12px] uppercase tracking-[0.04em] text-slate-500">
                <th className="px-4 py-2">Priority</th><th className="px-4 py-2">Reply within</th><th className="px-4 py-2">Tell the Managing Director after</th><th className="px-4 py-2">Resolve within</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{data.targets.map(row)}</tbody>
            </table>
          </div>
          {edit ? (
            <div className="flex flex-wrap items-end gap-3 px-4">
              <label className="text-xs text-slate-600">From <input type="time" className={`${fieldCls} w-28`} value={draft.coverageStart} disabled={saving}
                onChange={e => setDraft(d => (d ? { ...d, coverageStart: e.target.value } : d))} /></label>
              <label className="text-xs text-slate-600">To <input type="time" className={`${fieldCls} w-28`} value={draft.coverageEnd} disabled={saving}
                onChange={e => setDraft(d => (d ? { ...d, coverageEnd: e.target.value } : d))} /></label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" className="h-4 w-4" checked={draft.urgentAllDays} disabled={saving}
                onChange={e => setDraft(d => (d ? { ...d, urgentAllDays: e.target.checked } : d))} /> Urgent tickets count on holidays and Sundays too</label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" className="h-4 w-4" checked={draft.enabled} disabled={saving}
                onChange={e => setDraft(d => (d ? { ...d, enabled: e.target.checked } : d))} /> Escalate late tickets</label>
              <button type="button" className={primaryBtn} disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save the targets'}</button>
            </div>
          ) : (
            <p className="px-4 text-xs text-slate-500">
              Counted from {data.coverageStart} to {data.coverageEnd} India time on working days{data.urgentAllDays ? ' (Urgent tickets every day)' : ''}.
              {data.enabled ? '' : ' Escalation is switched off.'} These are targets, not promises.
            </p>
          )}
          {edit && <p className="px-4 text-xs text-slate-500">Minutes of working time: a working day of {data.coverageStart} to {data.coverageEnd} is {day} minutes. Leave a box empty for none.</p>}
        </div>
      )}
    </Card>
  );
};

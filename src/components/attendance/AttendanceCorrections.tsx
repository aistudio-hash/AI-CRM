import React, { useCallback, useEffect, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { BottomSheet } from '../common/BottomSheet';
import {
  attendanceApi, CORRECTION_KIND_LABEL, CORRECTION_TIMED, istClock, istLongDate, istToday, newPunchRequestId, shiftDate,
  type AttendanceCorrection, type CorrectionKind, type CorrectionRecorded
} from '../../lib/attendance';

/**
 * Attendance corrections (Task 02, migration 20270205000200; every type is back in 20270510000100): the employee asks, never edits. HR and the Developers
 * Team Lead receive every request at the same time and either may decide it (the database decides who: this screen only shows what it returns); approving
 * applies the correction in the database, which keeps the original record, the change, who decided, when and why.
 */
const STATUS_TONE: Record<AttendanceCorrection['status'], string> = {
  PENDING: 'bg-amber-50 text-amber-800', APPROVED: 'bg-emerald-50 text-emerald-800', REJECTED: 'bg-rose-50 text-rose-700', CANCELLED: 'bg-slate-100 text-slate-600'
};
const btn = 'inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold disabled:opacity-50';
const field = 'h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm';

const hm = (t: string | null | undefined) => (t ? t : '-');
const describe = (c: AttendanceCorrection) => {
  const label = CORRECTION_KIND_LABEL[c.kind] ?? c.kind;
  if (c.kind === 'LUNCH_EXCEEDED') return `${label}: ${lunchText(c.lunchMinutes)}`;
  if (c.kind === 'RESUME_DAY' || c.kind === 'OTHER') return label;
  return `${label}: ${hm(c.requestedTime)}${c.kind === 'MISSED_LUNCH_BREAK' ? ` to ${hm(c.requestedEndTime)}` : ''}`;
};
/** The recorded time a type is about ("existing recorded time, where applicable"). */
const recordedText = (kind: CorrectionKind, o: CorrectionRecorded | null): string | null => {
  if (!o) return null;
  switch (kind) {
    case 'SET_PUNCH_IN': case 'INCORRECT_PUNCH_IN': return `Punch In ${istClock(o.punchInAt)}`;
    case 'MISSED_PUNCH_OUT': case 'SET_PUNCH_OUT': return `Punch Out ${istClock(o.punchOutAt)}`;
    case 'MISSED_LUNCH_BREAK': case 'MISSED_RESUME_WORK': case 'INCORRECT_LUNCH_BREAK_TIME': case 'INCORRECT_RESUME_WORK_TIME':
      return o.lunchStartAt ? `Lunch ${istClock(o.lunchStartAt)} to ${o.lunchEndAt ? istClock(o.lunchEndAt) : 'not resumed'}` : 'No lunch break recorded';
    case 'LUNCH_EXCEEDED': return `Lunch ${lunchText(o.lunchMinutes ?? null)}`;
    case 'RESUME_DAY': return `Punch Out ${istClock(o.punchOutAt)}`;
    default: return `Punch In ${istClock(o.punchInAt)} · Punch Out ${istClock(o.punchOutAt)}`;
  }
};

const MAX_PROOF = 4 * 1024 * 1024;
const readBase64 = (f: File) => new Promise<string>((ok, no) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(',')[1] ?? '');
  r.onerror = () => no(new Error('The screenshot could not be read.'));
  r.readAsDataURL(f);
});
const lunchText = (m: number | null) => (m == null ? '-' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`);

/** The request form: the fields follow the type; the reason and a screenshot are mandatory (the database checks everything again). */
export const CorrectionRequestForm: React.FC<{ date?: string; onClose: () => void; onSent: (c: AttendanceCorrection) => void }> = ({ date: initialDate, onClose, onSent }) => {
  const today = istToday();
  const [date, setDate] = useState(initialDate ?? today);
  const [kind, setKind] = useState<CorrectionKind>('SET_PUNCH_IN');
  const [time, setTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [recorded, setRecorded] = useState<CorrectionRecorded | null>(null);
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // one request id per form: a second press or a retry is the same request
  const [request] = useState(newPunchRequestId);
  const timed = CORRECTION_TIMED.includes(kind);
  const valid = reason.trim().length >= 5 && !!date && !!file && (!timed || !!time) && (kind !== 'MISSED_LUNCH_BREAK' || !!endTime);
  useEffect(() => {
    let alive = true;
    setRecorded(null);
    if (date) attendanceApi.correctionContext(date).then(r => { if (alive) setRecorded(r); }, () => undefined);
    return () => { alive = false; };
  }, [date]);
  const pick = (f: File | null) => {
    setError(null);
    if (f && !/^image\/(jpeg|png)$/.test(f.type)) { setFile(null); setError('The screenshot must be a JPG, JPEG or PNG image.'); return; }
    if (f && f.size > MAX_PROOF) { setFile(null); setError('The screenshot is too large (4 MB at most).'); return; }
    setFile(f);
  };
  const send = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onSent(await attendanceApi.requestCorrection({ date, kind, time: timed ? time : null, endTime: kind === 'MISSED_LUNCH_BREAK' ? endTime : null, reason: reason.trim(), proofName: file.name,
        proofBase64: await readBase64(file) }, request));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the request.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <BottomSheet title="Request a correction" subtitle="HR and the Developers Team Lead both receive it. Nothing is changed until it is approved."
      onClose={onClose} dismissible={!busy} size="sm" testId="correction-form"
      footer={<>
        <button type="button" className={`${btn} border border-slate-200 bg-white text-slate-700`} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className={`${btn} bg-blue-600 text-white hover:bg-blue-700`} onClick={() => void send()} disabled={busy || !valid} data-testid="send-correction">
          {busy ? 'Sending…' : 'Send request'}</button>
      </>}>
      <div className="space-y-3">
        <label className="block text-xs font-semibold text-slate-600">Date of correction
          <input type="date" className={`${field} mt-1`} value={date} max={today} min={shiftDate(today, -30)} onChange={e => setDate(e.target.value)} /></label>
        <label className="block text-xs font-semibold text-slate-600">Type of correction
          <select className={`${field} mt-1`} value={kind} onChange={e => { setKind(e.target.value as CorrectionKind); setTime(''); setEndTime(''); }} data-testid="correction-kind">
            {(Object.keys(CORRECTION_KIND_LABEL) as CorrectionKind[]).map(k => <option key={k} value={k}>{CORRECTION_KIND_LABEL[k]}</option>)}
          </select></label>
        {recordedText(kind, recorded) ? (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="correction-recorded">Existing recorded time: <span className="font-semibold text-slate-800">{recordedText(kind, recorded)}</span></p>
        ) : null}
        {timed ? (
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-slate-600">{kind === 'MISSED_LUNCH_BREAK' ? 'Lunch started at' : 'Requested corrected time'}
              <input type="time" className={`${field} mt-1`} value={time} onChange={e => setTime(e.target.value)} data-testid="correction-time" /></label>
            {kind === 'MISSED_LUNCH_BREAK' ? (
              <label className="block text-xs font-semibold text-slate-600">Resumed work at
                <input type="time" className={`${field} mt-1`} value={endTime} onChange={e => setEndTime(e.target.value)} data-testid="correction-end-time" /></label>
            ) : null}
          </div>
        ) : null}
        <label className="block text-xs font-semibold text-slate-600">Reason (required)
          <textarea rows={3} maxLength={1000} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" value={reason} onChange={e => setReason(e.target.value)}
            placeholder="Explain what happened" /></label>
        <label className="block text-xs font-semibold text-slate-600">Screenshot proof (required, JPG or PNG)
          <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" className="mt-1 block w-full text-sm" data-testid="correction-proof"
            onChange={e => pick(e.target.files?.[0] ?? null)} /></label>
        {error ? <p role="alert" className="rounded-lg bg-rose-50 p-2.5 text-sm text-rose-700">{error}</p> : null}
      </div>
    </BottomSheet>
  );
};

/** Opens the screenshot in a new tab, through the database check of who may see it. */
const ProofButton: React.FC<{ id: string; name: string }> = ({ id, name }) => {
  const [err, setErr] = useState<string | null>(null);
  const open = async () => {
    setErr(null);
    try {
      const p = await attendanceApi.correctionProof(id);
      const bin = atob(p.data);
      const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
      window.open(URL.createObjectURL(new Blob([bytes], { type: p.mime })), '_blank', 'noopener');
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not open the screenshot.'); }
  };
  return <span><button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => void open()} data-testid="view-proof">View screenshot ({name})</button>
    {err ? <span role="alert" className="ml-2 text-xs text-rose-700">{err}</span> : null}</span>;
};

const CorrectionItem: React.FC<{ c: AttendanceCorrection; mine: boolean; onChanged: () => void }> = ({ c, mine, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  // the approver may correct the time while approving; left alone, the requested time is applied
  const [time, setTime] = useState(c.requestedTime ?? '');
  const [endTime, setEndTime] = useState(c.requestedEndTime ?? '');
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await fn(); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return (
    <li className="px-4 py-3 text-sm" data-testid="correction-item">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-slate-900">{mine ? istLongDate(c.date) : `${c.employee} · ${istLongDate(c.date)}`}</p>
          <p className="text-slate-600">{describe(c)}</p>
          <p className="text-xs text-slate-500">Reason: {c.reason}{c.details ? ` · ${c.details}` : ''}</p>
          <p className="text-xs text-slate-500">{c.employee}{c.department ? ` · ${c.department}` : ''}{c.proofName ? <> · <ProofButton id={c.id} name={c.proofName} /></> : null}</p>
          {recordedText(c.kind, c.original) ? <p className="text-xs text-slate-500">Recorded: {recordedText(c.kind, c.original)}</p> : null}
          {c.decidedAt ? <p className="text-xs text-slate-500">{c.status === 'APPROVED' ? 'Approved' : 'Rejected'} by {c.decidedBy ?? '-'} on {istLongDate(c.decidedAt.slice(0, 10))}{c.applied?.approvedTime && c.applied.approvedTime !== c.requestedTime ? ` (set to ${c.applied.approvedTime})` : ''}{c.decisionNote ? `: ${c.decisionNote}` : ''}</p> : null}
        </div>
        <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${STATUS_TONE[c.status]}`}>{c.status.charAt(0) + c.status.slice(1).toLowerCase()}</span>
      </div>
      {c.canDecide && !rejecting ? (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          {c.requestedTime ? (
            <label className="text-xs font-semibold text-slate-600">{c.kind === 'MISSED_LUNCH_BREAK' ? 'Lunch start' : 'Apply at'}
              <input type="time" className={`${field} mt-1 w-32`} value={time} onChange={e => setTime(e.target.value)} data-testid="decide-time" /></label>
          ) : null}
          {c.kind === 'MISSED_LUNCH_BREAK' ? (
            <label className="text-xs font-semibold text-slate-600">Resume work
              <input type="time" className={`${field} mt-1 w-32`} value={endTime} onChange={e => setEndTime(e.target.value)} /></label>
          ) : null}
          <button type="button" className={`${btn} bg-emerald-600 text-white hover:bg-emerald-700`} disabled={busy || (!!c.requestedTime && !time)}
            onClick={() => void act(() => attendanceApi.decideCorrection(c.id, true, null, time !== c.requestedTime ? time : null, c.kind === 'MISSED_LUNCH_BREAK' && endTime !== c.requestedEndTime ? endTime : null))} data-testid="approve-correction">
            <Check className="h-4 w-4" aria-hidden="true" /> Approve</button>
          <button type="button" className={`${btn} border border-slate-200 bg-white text-rose-700`} disabled={busy} onClick={() => setRejecting(true)}>
            <X className="h-4 w-4" aria-hidden="true" /> Reject</button>
        </div>
      ) : null}
      {rejecting ? (
        <div className="mt-2 space-y-2">
          <label className="block text-xs font-semibold text-slate-600">Reason for rejecting (the employee sees it)
            <input className={`${field} mt-1`} value={note} maxLength={1000} onChange={e => setNote(e.target.value)} /></label>
          <div className="flex gap-2">
            <button type="button" className={`${btn} bg-rose-600 text-white`} disabled={busy || note.trim().length < 3} onClick={() => void act(() => attendanceApi.decideCorrection(c.id, false, note.trim()))}>Reject</button>
            <button type="button" className={`${btn} border border-slate-200 bg-white text-slate-700`} onClick={() => setRejecting(false)}>Back</button>
          </div>
        </div>
      ) : null}
      {c.canCancel ? <button type="button" className="mt-2 text-xs font-semibold text-slate-600 hover:underline" disabled={busy} onClick={() => void act(() => attendanceApi.cancelCorrection(c.id))}>Withdraw request</button> : null}
      {error ? <p role="alert" className="mt-2 rounded-lg bg-rose-50 p-2 text-xs text-rose-700">{error}</p> : null}
    </li>
  );
};

/** Attendance → Corrections: my requests, and (for HR and the Developers Team Lead, whom the database names) every request waiting for or decided by them, with its history. */
export const AttendanceCorrections: React.FC = () => {
  const [mine, setMine] = useState<AttendanceCorrection[] | null>(null);
  const [decide, setDecide] = useState<AttendanceCorrection[] | null>(null);
  const [approver, setApprover] = useState(false);
  const [status, setStatus] = useState('PENDING');
  const [dept, setDept] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const load = useCallback(() => {
    attendanceApi.corrections('MINE').then(r => setMine(r.items), e => setError(e instanceof Error ? e.message : String(e)));
    // everyone asks: the database answers with nothing for a person who may not decide, and that person sees no queue
    attendanceApi.corrections('DECIDE', status || null).then(r => { setDecide(r.items); if (r.items.length) setApprover(true); }, () => setDecide([]));
  }, [status]);
  useEffect(load, [load]);
  const section = 'rounded-xl border border-slate-200 bg-white';
  const departments = [...new Set((decide ?? []).map(c => c.department).filter((d): d is string => !!d))].sort();
  const queue = (decide ?? []).filter(c => !dept || c.department === dept);
  return (
    <div className="space-y-4" data-testid="attendance-corrections">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">Something wrong with a punch or a lunch break? Send a correction request with a screenshot; HR and the Developers Team Lead both see it.</p>
        <button type="button" className={`${btn} bg-blue-600 text-white hover:bg-blue-700`} onClick={() => { setSent(null); setForm(true); }} data-testid="new-correction">
          <Plus className="h-4 w-4" aria-hidden="true" /> Request a correction</button>
      </div>
      {sent ? <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{sent}</p> : null}
      {error ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
      {approver ? (
        <section className={section} aria-label="Waiting for my decision">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
            <h3 className="text-sm font-semibold text-slate-900">Correction requests</h3>
            <div className="flex gap-2">
              <select className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs" aria-label="Status" value={status} onChange={e => setStatus(e.target.value)} data-testid="decide-status">
                <option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="">All (history)</option>
              </select>
              <select className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs" aria-label="Department" value={dept} onChange={e => setDept(e.target.value)}>
                <option value="">All departments</option>{departments.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
          </div>
          {decide === null ? <p className="px-4 py-3 text-xs text-slate-500" role="status">Loading…</p>
            : !queue.length ? <p className="px-4 py-3 text-sm text-slate-500">Nothing here.</p>
              : <ul className="divide-y divide-slate-100">{queue.map(c => <CorrectionItem key={c.id} c={c} mine={false} onChanged={load} />)}</ul>}
        </section>
      ) : null}
      <section className={section} aria-label="My correction requests">
        <h3 className="px-4 pt-3 text-sm font-semibold text-slate-900">My requests</h3>
        {mine === null ? <p className="px-4 py-3 text-xs text-slate-500" role="status">Loading…</p>
          : !mine.length ? <p className="px-4 py-3 text-sm text-slate-500">You have not asked for a correction.</p>
            : <ul className="divide-y divide-slate-100">{mine.map(c => <CorrectionItem key={c.id} c={c} mine onChanged={load} />)}</ul>}
      </section>
      {form ? <CorrectionRequestForm onClose={() => setForm(false)} onSent={() => { setForm(false); setSent('Correction requested. You are told when it is decided.'); load(); }} /> : null}
    </div>
  );
};

export default AttendanceCorrections;

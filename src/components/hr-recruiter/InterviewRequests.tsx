import React, { useState } from 'react';
import type { InterviewProposal, InterviewRequest } from '../../../shared/contracts';
import { INTERVIEW_MODES, INTERVIEW_ROUNDS, recruiterInterviewProposeSchema, recruiterInterviewReplySchema } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { recruiterApi } from '../../lib/api/recruiter';
import { btn, Card, ErrorBanner, Spinner, inputCls, selectCls } from '../team-member/pipeline/shared';
import { Empty, Field, MODE_LABEL, Modal, ROUND_LABEL, fmtDateTime, localToIso, useLoad } from './ui';

/** Interview times agreed back and forth with the candidate: ONE time is on the table at once, and the side that did not propose it answers. */

type ReplyKind = 'ACCEPT' | 'COUNTER' | 'DECLINE' | 'WITHDRAW';
const REPLY_TITLE: Record<ReplyKind, string> = { ACCEPT: 'Accept this time', COUNTER: 'Suggest another time', DECLINE: 'Decline this time', WITHDRAW: 'Withdraw this time' };

function useSubmit(onDone: () => void) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    if (saving) return; // a double click sends once
    setSaving(true); setError(null);
    try { await fn(); onDone(); } catch (e) { setError(errorMessage(e)); setSaving(false); }
  };
  return { saving, error, setError, run };
}

const Footer: React.FC<{ error: string | null; saving: boolean; onClose: () => void; label: string }> = ({ error, saving, onClose, label }) => (
  <>
    {error && <ErrorBanner message={error} />}
    <div className="flex justify-end gap-2 pt-2">
      <button type="button" className={btn.secondary} onClick={onClose}>Cancel</button>
      <button type="submit" className={btn.primary} disabled={saving}>{saving ? 'Saving…' : label}</button>
    </div>
  </>
);

const RoundField: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => (
  <Field label="Round">{id => <select id={id} className={selectCls} value={value} onChange={e => onChange(e.target.value)}>{INTERVIEW_ROUNDS.map(r => <option key={r} value={r}>{ROUND_LABEL[r]}</option>)}</select>}</Field>
);
const ModeField: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => (
  <Field label="Mode">{id => <select id={id} className={selectCls} value={value} onChange={e => onChange(e.target.value)}><option value="">Not specified</option>{INTERVIEW_MODES.map(m => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select>}</Field>
);

/** HR proposes one time for a candidate who is at the interview stage (shown on the candidate's profile). */
export const ProposeTimeDialog: React.FC<{ applicationId: string; onClose: () => void; onDone: () => void }> = ({ applicationId, onClose, onDone }) => {
  const [round, setRound] = useState('HR');
  const [when, setWhen] = useState('');
  const [mode, setMode] = useState('');
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  const s = useSubmit(onDone);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = recruiterInterviewProposeSchema.safeParse({ round, startsAt: localToIso(when), location, mode: mode || undefined, note: note || undefined });
    if (!parsed.success) return s.setError(parsed.error.issues[0]?.message ?? 'Check the form.');
    void s.run(() => recruiterApi.proposeInterviewTime(applicationId, parsed.data));
  };
  return (
    <Modal title="Propose an interview time" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" aria-label="Propose an interview time">
        <p className="text-xs text-slate-600">The candidate is asked to accept it or suggest another time. Interviews run Monday to Saturday, 10:00 to 18:00 India time.</p>
        <RoundField value={round} onChange={setRound} />
        <Field label="Date and time">{id => <input id={id} type="datetime-local" className={inputCls} value={when} onChange={e => setWhen(e.target.value)} required />}</Field>
        <ModeField value={mode} onChange={setMode} />
        <Field label="Location or meeting details">{id => <input id={id} className={inputCls} value={location} onChange={e => setLocation(e.target.value)} maxLength={1000} required placeholder="Office, room, or meeting link" />}</Field>
        <Field label="Note for the candidate (optional)">{id => <textarea id={id} className={`${inputCls} min-h-20`} value={note} onChange={e => setNote(e.target.value)} maxLength={500} />}</Field>
        <Footer error={s.error} saving={s.saving} onClose={onClose} label="Send proposal" />
      </form>
    </Modal>
  );
};

/** HR answers (or withdraws) one waiting proposal. */
const ReplyDialog: React.FC<{ req: InterviewRequest; kind: ReplyKind; onClose: () => void; onDone: () => void }> = ({ req, kind, onClose, onDone }) => {
  const [round, setRound] = useState<string>(req.round);
  const [when, setWhen] = useState('');
  const [mode, setMode] = useState<string>(req.mode ?? '');
  const [location, setLocation] = useState(req.location ?? '');
  const [note, setNote] = useState('');
  const s = useSubmit(onDone);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = kind === 'ACCEPT' ? { action: kind, round, location, mode: mode || undefined }
      : kind === 'COUNTER' ? { action: kind, startsAt: localToIso(when), round, location: location || undefined, mode: mode || undefined, note: note || undefined }
      : { action: kind, note: note || undefined };
    const parsed = recruiterInterviewReplySchema.safeParse(raw);
    if (!parsed.success) return s.setError(parsed.error.issues[0]?.message ?? 'Check the form.');
    void s.run(() => recruiterApi.replyInterviewProposal(req.id, parsed.data));
  };
  return (
    <Modal title={`${REPLY_TITLE[kind]} · ${req.candidate}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" aria-label={REPLY_TITLE[kind]}>
        <p className="text-xs text-slate-600">{req.side === 'CANDIDATE' ? 'The candidate asked for' : 'You proposed'} {fmtDateTime(req.startsAt)} (India time).</p>
        {kind === 'ACCEPT' && (<>
          <p className="text-xs text-slate-600">If this round already has an interview booked, this time replaces it. If that interview has taken place, close this and press Complete on it first.</p>
          <RoundField value={round} onChange={setRound} />
          <ModeField value={mode} onChange={setMode} />
          <Field label="Location or meeting details">{id => <input id={id} className={inputCls} value={location} onChange={e => setLocation(e.target.value)} maxLength={1000} required placeholder="Office, room, or meeting link" />}</Field>
        </>)}
        {kind === 'COUNTER' && (<>
          <Field label="Date and time">{id => <input id={id} type="datetime-local" className={inputCls} value={when} onChange={e => setWhen(e.target.value)} required />}</Field>
          <RoundField value={round} onChange={setRound} />
          <ModeField value={mode} onChange={setMode} />
          <Field label="Location or meeting details (optional)">{id => <input id={id} className={inputCls} value={location} onChange={e => setLocation(e.target.value)} maxLength={1000} />}</Field>
        </>)}
        {kind !== 'ACCEPT' && (
          <Field label={kind === 'DECLINE' ? 'Why (the candidate sees this)' : 'Note for the candidate (optional)'}>{id => <textarea id={id} className={`${inputCls} min-h-20`} value={note} onChange={e => setNote(e.target.value)} maxLength={500} required={kind === 'DECLINE'} />}</Field>
        )}
        <Footer error={s.error} saving={s.saving} onClose={onClose} label={REPLY_TITLE[kind]} />
      </form>
    </Modal>
  );
};

const who = (p: InterviewProposal) => (p.side === 'CANDIDATE' ? 'Proposed by the candidate' : 'Proposed by HR');

/** The waiting proposals, at the top of Interview Management. Hidden while there is nothing to show and nothing failed. */
export const InterviewRequests: React.FC<{ onChanged: () => void; go: (page: 'applications', p: { applicationId: string }) => void }> = ({ onChanged, go }) => {
  const { data, error, loading, reload } = useLoad(() => recruiterApi.interviewRequests(), []);
  const [dialog, setDialog] = useState<{ req: InterviewRequest; kind: ReplyKind } | null>(null);
  const items = data?.items ?? [];
  const done = () => { setDialog(null); reload(); onChanged(); };
  if (loading && !data) return <Spinner />;
  if (!error && items.length === 0) return <section aria-label="Interview requests" data-testid="interview-requests-empty"><Empty title="No interview times waiting" hint="When a candidate proposes a time, or HR proposes one, it appears here until it is answered." /></section>;
  return (
    <section aria-label="Interview requests" data-testid="interview-requests" className="space-y-3">
      <h2 className="text-sm font-bold text-slate-800">Interview requests ({items.length})</h2>
      {error && <ErrorBanner message={error} onRetry={reload} />}
      <ul className="space-y-3">{items.map(r => (
        <li key={r.id}><Card className="p-4" >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <button type="button" className="text-sm font-bold text-indigo-700 hover:underline" onClick={() => go('applications', { applicationId: r.applicationId })}>{r.candidate}</button>
              <p className="text-[11px] text-slate-500">{r.vacancy} · {who(r)}</p>
            </div>
            <span className="text-xs font-semibold text-slate-700">{fmtDateTime(r.startsAt)}</span>
          </div>
          {r.note && <p className="mt-1 text-xs text-slate-700">“{r.note}”</p>}
          <p className="mt-1 text-[11px] font-semibold text-slate-600">{r.awaiting === 'HR' ? 'Waiting for you to answer' : 'Waiting for the candidate to answer'}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {r.awaiting === 'HR' ? (<>
              <button type="button" className={btn.primary} onClick={() => setDialog({ req: r, kind: 'ACCEPT' })}>Accept</button>
              <button type="button" className={btn.secondary} onClick={() => setDialog({ req: r, kind: 'COUNTER' })}>Suggest another time</button>
              <button type="button" className={btn.danger} onClick={() => setDialog({ req: r, kind: 'DECLINE' })}>Decline</button>
            </>) : (
              <button type="button" className={btn.secondary} onClick={() => setDialog({ req: r, kind: 'WITHDRAW' })}>Withdraw</button>
            )}
          </div>
        </Card></li>
      ))}</ul>
      {dialog && <ReplyDialog req={dialog.req} kind={dialog.kind} onClose={() => setDialog(null)} onDone={done} />}
    </section>
  );
};

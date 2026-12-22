import React, { useState } from 'react';
import { Mic } from 'lucide-react';
import type { RecruiterVoiceTest, RecruiterVoiceTests, VoiceTestStatus } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { recruiterApi } from '../../lib/api/recruiter';
import { btn, inputCls, Spinner } from '../team-member/pipeline/shared';
import { confirmAction } from '../feedback/AppFeedback';
import { fmtDateTime, useLoad } from './ui';

const STATUS: Record<VoiceTestStatus, { text: string; tone: string }> = {
  REQUESTED: { text: 'Waiting for the candidate', tone: 'text-amber-700' },
  SUBMITTED: { text: 'Recording received: listen and record the result', tone: 'text-indigo-700' },
  PASSED: { text: 'Passed', tone: 'text-emerald-700' },
  FAILED: { text: 'Not passed', tone: 'text-rose-700' },
  CANCELLED: { text: 'Cancelled', tone: 'text-slate-500' }
};
const PROMPT_MIN = 10;
const PROMPT_MAX = 1000;

/**
 * Voice test for telecalling (migration 20270605000100): HR writes what the candidate should say, the candidate records it on the careers
 * website, HR listens here and records passed or not passed. It never moves the application's stage; the candidate never sees the result.
 * The database decides who may ask, listen and review.
 */
export const VoiceTests: React.FC<{ applicationId: string }> = ({ applicationId }) => {
  const { data, error, loading, reload } = useLoad<RecruiterVoiceTests>(() => recruiterApi.voiceTests(applicationId), [applicationId]);
  const [prompt, setPrompt] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [playing, setPlaying] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const act = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setProblem(null);
    try { await fn(); reload(); } catch (e) { setProblem(errorMessage(e)); } finally { setBusy(false); }
  };
  const ask = () => act(async () => { await recruiterApi.requestVoiceTest(applicationId, prompt.trim()); setPrompt(''); });
  const listen = async (t: RecruiterVoiceTest) => {
    setProblem(null);
    try { setPlaying({ id: t.id, url: (await recruiterApi.voiceTestAudioUrl(t.id)).url }); } catch (e) { setProblem(errorMessage(e)); }
  };
  const review = (t: RecruiterVoiceTest, action: 'PASSED' | 'FAILED') => act(() => recruiterApi.reviewVoiceTest(t.id, action, (notes[t.id] ?? '').trim()));
  const cancel = async (t: RecruiterVoiceTest) => {
    if (await confirmAction({ title: 'Cancel this voice test?', description: 'The candidate will no longer be asked to record it. You can ask again afterwards.', confirmLabel: 'Cancel the voice test', cancelLabel: 'Keep it', variant: 'destructive' })) {
      void act(() => recruiterApi.reviewVoiceTest(t.id, 'CANCEL'));
    }
  };

  const length = prompt.trim().length;
  return (
    <section className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3" data-testid="voice-tests" aria-label="Voice test">
      <p className="text-xs font-bold text-slate-700 flex items-center gap-1.5"><Mic className="w-3.5 h-3.5" aria-hidden />Voice test (for telecalling roles)</p>
      {loading && !data && <Spinner />}
      {/* Before the migration is run the server has no such function: say so quietly instead of breaking the tab. */}
      {error && <p className="text-xs text-slate-500" role="status">Voice tests are not available: {error} <button type="button" className="underline font-semibold" onClick={reload}>Retry</button></p>}
      {problem && <p className="text-xs font-semibold text-rose-700" role="alert">{problem}</p>}
      {data && (
        <>
          {data.items.length === 0 && <p className="text-xs text-slate-500">No voice test has been asked for yet.</p>}
          <ul className="space-y-2">{data.items.map(t => (
            <li key={t.id} className="rounded-lg border border-slate-200 bg-white p-2.5 text-sm space-y-1.5" data-testid="voice-test">
              <p className={`text-xs font-bold ${STATUS[t.status].tone}`}>{STATUS[t.status].text}</p>
              <p className="text-xs text-slate-700 whitespace-pre-wrap"><span className="font-semibold">Asked to say: </span>{t.prompt}</p>
              <p className="text-[11px] text-slate-500">Asked {fmtDateTime(t.requestedAt)}{t.submittedAt ? ` · recorded ${fmtDateTime(t.submittedAt)}` : ''}{t.reviewedAt ? ` · ${t.status === 'CANCELLED' ? 'cancelled' : 'reviewed'} ${fmtDateTime(t.reviewedAt)}` : ''}</p>
              {t.note && <p className="text-xs text-slate-700"><span className="font-semibold">Note: </span>{t.note}</p>}
              {t.hasAudio && (playing?.id === t.id
                // the link lasts two minutes: enough to load the recording, which is at most 3 MB
                ? <audio controls autoPlay src={playing.url} className="w-full" aria-label="The candidate's recording" />
                : <button type="button" className={btn.secondary} disabled={busy} onClick={() => void listen(t)}>Listen to the recording</button>)}
              {t.status === 'SUBMITTED' && (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-semibold text-slate-600" htmlFor={`voice-note-${t.id}`}>Note (optional, only HR sees it)</label>
                  <input id={`voice-note-${t.id}`} className={inputCls} maxLength={1000} value={notes[t.id] ?? ''} onChange={e => setNotes(n => ({ ...n, [t.id]: e.target.value }))} />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn.green} disabled={busy} onClick={() => void review(t, 'PASSED')}>Passed</button>
                    <button type="button" className={btn.danger} disabled={busy} onClick={() => void review(t, 'FAILED')}>Not passed</button>
                  </div>
                </div>
              )}
              {t.status === 'REQUESTED' && <button type="button" className={btn.secondary} disabled={busy} onClick={() => void cancel(t)}>Cancel this voice test</button>}
            </li>))}</ul>
          {data.canRequest && (
            <form className="space-y-1.5" onSubmit={e => { e.preventDefault(); void ask(); }}>
              <label className="block text-[11px] font-semibold text-slate-600" htmlFor="voice-prompt">What should the candidate say? (they record up to one minute on the careers website)</label>
              <textarea id="voice-prompt" className={inputCls} rows={3} maxLength={PROMPT_MAX} value={prompt} onChange={e => setPrompt(e.target.value)}
                placeholder="For example: Please introduce yourself and tell us why you want this role." />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">{length}/{PROMPT_MAX}</span>
                <button type="submit" className={btn.primary} disabled={busy || length < PROMPT_MIN}>{busy ? 'Sending…' : 'Ask for a voice test'}</button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
};

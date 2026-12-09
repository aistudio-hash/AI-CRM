import React from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { RecruiterAssessmentReview } from '../../../shared/contracts';
import { recruiterApi } from '../../lib/api/recruiter';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { fmtDateTime, useLoad } from './ui';

/** Warnings allowed before the test is submitted; the same number as the CRM function career_assessment_flag and the careers site. */
const WARNING_LIMIT = 2;
const EVENT_LABEL: Record<string, string> = { LEFT_FULLSCREEN: 'Left full screen', TAB_HIDDEN: 'Switched tab or minimised', WINDOW_BLUR: 'Moved to another window', NO_FULLSCREEN: 'Did not use full screen', BLOCKED_KEY: 'Pressed a blocked shortcut (new tab, switch tab, open file, print, screenshot...)' };
const letter = (i: number | null) => (i === null ? 'No answer' : String.fromCharCode(65 + i));

/** How the candidate ended the test: pressed Submit, ran out of time, or was submitted by the warning limit (suspected cheating). */
const ENDED: Record<NonNullable<RecruiterAssessmentReview['submittedBy']>, { text: string; tone: string }> = {
  MANUAL: { text: 'Submitted by the candidate', tone: 'text-emerald-700' },
  TIME_UP: { text: 'Submitted automatically: time ran out', tone: 'text-amber-700' },
  WARNINGS: { text: `Submitted automatically after ${WARNING_LIMIT} warnings (left the test screen)`, tone: 'text-rose-700' }
};

const One: React.FC<{ r: RecruiterAssessmentReview }> = ({ r }) => {
  const wrong = r.answers.filter(a => !a.isCorrect);
  return (
    <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2.5" data-testid="test-review">
      <p className="text-xs font-bold text-slate-700">Test review: {r.title}</p>
      <div className="grid sm:grid-cols-3 gap-2 text-xs">
        <div><span className="block text-[11px] text-slate-500">Warnings</span>
          <span className={`font-bold tabular-nums ${r.warnings > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{r.warnings} of {WARNING_LIMIT}</span></div>
        <div><span className="block text-[11px] text-slate-500">How it ended</span>
          {r.submittedBy ? <span className={`font-semibold ${ENDED[r.submittedBy].tone}`}>{ENDED[r.submittedBy].text}</span> : <span className="font-semibold text-slate-600">Still running</span>}</div>
        <div><span className="block text-[11px] text-slate-500">Result</span>
          {r.submittedAt ? <span className="font-semibold">{r.answers.length - wrong.length} of {r.questionCount} right · {r.score ?? 0}% ({r.passed ? 'passed' : 'not passed'}, pass mark {r.passPercent}%)</span> : <span className="font-semibold text-slate-600">Not finished</span>}</div>
      </div>
      {r.events.length > 0 && (
        <div>
          <p className="text-[11px] font-semibold text-slate-600 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 text-rose-600" aria-hidden />Warning log</p>
          <ul className="text-xs text-slate-700 mt-1 space-y-0.5">{r.events.map((e, i) => <li key={i}>{i + 1}. {EVENT_LABEL[e.kind] ?? e.kind} · {fmtDateTime(e.at)}</li>)}</ul>
        </div>
      )}
      {r.submittedAt && (
        <div>
          <p className="text-[11px] font-semibold text-slate-600">{wrong.length === 0 ? 'No wrong answers' : `Wrong or unanswered questions (${wrong.length})`}</p>
          {wrong.length > 0 && (
            <ol className="mt-1 space-y-2">{wrong.map(a => (
              <li key={a.number} className="text-xs">
                <p className="font-semibold text-slate-800"><XCircle className="w-3.5 h-3.5 text-rose-600 inline mr-1" aria-hidden />{a.number}. {a.prompt}</p>
                <p className="text-rose-700 pl-5">Candidate: {a.chosen === null ? 'did not answer' : `${letter(a.chosen)}. ${a.options[a.chosen]}`}</p>
                <p className="text-emerald-700 pl-5"><CheckCircle2 className="w-3 h-3 inline mr-1" aria-hidden />Correct: {letter(a.correct)}. {a.options[a.correct]}</p>
              </li>))}</ol>
          )}
        </div>
      )}
    </div>
  );
};

/** The Assessment Results tab's detail: one review block per test the candidate has started. */
export const TestReview: React.FC<{ applicationId: string }> = ({ applicationId }) => {
  const { data, error, loading, reload } = useLoad<RecruiterAssessmentReview[]>(() => recruiterApi.assessmentReview(applicationId), [applicationId]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBanner message={error} onRetry={reload} />;
  if (!data || data.length === 0) return null;
  return <div className="mt-3 space-y-3">{data.map(r => <One key={r.attemptId} r={r} />)}</div>;
};

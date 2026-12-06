// AI Studio Phase 8c (20270414002500, D12), without a database: the answer a Team Member sends (the same checks as the server), the words of
// My Performance, and its address (whose records are shown, and who may answer, is the database's: ai_studio_my_performance_test.sql).
import { aiStudioPerformanceAnswerSchema } from '../../shared/validation.js';
import { answerError, answerText, periodText, ratingWords } from '../../src/components/ai-studio/myPerformanceText.js';
import { parseAiStudioPage } from '../../src/components/ai-studio/aiStudioPages.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

const a = (v: unknown) => aiStudioPerformanceAnswerSchema.safeParse(v);
check(a({ decision: 'ACKNOWLEDGED' }).success && a({ decision: 'ACKNOWLEDGED', remarks: '', version: '2' }).success, 'an acknowledgement needs no remarks');
const ask = a({ decision: 'CORRECTION_REQUESTED', remarks: '  Two tasks were moved to me late.  ' });
check(ask.success && ask.data.remarks === 'Two tasks were moved to me late.', 'a correction with remarks, trimmed');
check(!a({ decision: 'CORRECTION_REQUESTED' }).success && !a({ decision: 'CORRECTION_REQUESTED', remarks: 'short' }).success, 'a correction says what (10 characters or more)');
check(!a({ decision: 'ACKNOWLEDGED', remarks: 'x'.repeat(2001) }).success, 'remarks of at most 2000 characters');
check(!a({ decision: 'APPROVED' }).success && !a({}).success, 'acknowledge or a correction, nothing else');
check(!a({ decision: 'ACKNOWLEDGED', score: 90 }).success && !a({ decision: 'ACKNOWLEDGED', subjectId: 'x' }).success, 'nothing else is sent (no score, no person)');
check(answerError('CORRECTION_REQUESTED', 'short') === 'Say what should be corrected (10 to 2000 characters).' && answerError('ACKNOWLEDGED', '') === null,
  'the form says the same as the server');

const day = (iso: string) => iso.slice(0, 10);
check(answerText({ answer: null, earlierAnswers: 0 }, day) === 'Waiting for your answer.', 'not answered yet');
check(answerText({ answer: { decision: 'ACKNOWLEDGED', remarks: null, at: '2026-12-05T06:00:00Z' }, earlierAnswers: 0 }, day) === 'You acknowledged it on 2026-12-05.', 'acknowledged');
check(answerText({ answer: { decision: 'CORRECTION_REQUESTED', remarks: 'x', at: '2026-12-05T06:00:00Z' }, earlierAnswers: 0 }, day)
  === 'You asked for a correction on 2026-12-05. Your reviewer was told.', 'a correction asked for');
check(answerText({ answer: null, earlierAnswers: 1 }, day) === 'Your reviewer changed this record after your answer. Please read it again and answer.', 'changed after the answer: asked again');
check(ratingWords(4) === '4 of 5 · Exceeds expectations' && ratingWords(null) === 'No rating', 'the rating in words');
check(periodText('2026-10-01', '2026-10-31', day) === '2026-10-01 to 2026-10-31', 'the period');
check(parseAiStudioPage('/ai-studio/dashboard/u1/my-performance') === 'my-performance', 'My Performance has its own address');

console.log(`=== ${passed} AI STUDIO MY PERFORMANCE UNIT CHECKS PASSED ===`);

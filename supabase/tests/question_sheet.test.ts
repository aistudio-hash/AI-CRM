import assert from 'node:assert/strict';
import { parseQuestionRows, QUESTION_SHEET_TEMPLATE, type SheetCell } from '../../shared/questionSheet';
import { recruiterQuestionSetSchema } from '../../shared/validation';

const H = ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Option E', 'Option F', 'Correct answer'];
const parse = (...rows: SheetCell[][]) => parseQuestionRows([H, ...rows]);

// the template itself: only the two sample rows, which are skipped
{
  const r = parseQuestionRows(QUESTION_SHEET_TEMPLATE);
  assert.equal(r.questions.length, 0);
  assert.match(r.errors.join(' '), /No questions found/);
}
// good rows: letters in any case, "Option B", numbers as choices, blank lines
{
  const r = parse(['What is 2+2?', 4, 5, '', '', '', '', 'a'], [], ['Capital of India?', 'Delhi', 'Pune', 'Goa', '', '', '', 'Option C'], ['Example: skip me', 'x', 'y', '', '', '', '', 'A']);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.questions, [{ prompt: 'What is 2+2?', options: ['4', '5'], correct: 0 }, { prompt: 'Capital of India?', options: ['Delhi', 'Pune', 'Goa'], correct: 2 }]);
  assert.ok(recruiterQuestionSetSchema.safeParse({ title: 'Set', durationMinutes: '20', passPercent: '60', questions: r.questions }).success);
}
// row-numbered refusals
const bad: [SheetCell[], RegExp][] = [
  [['', 'a', 'b', '', '', '', '', 'A'], /Row 2: the question is empty/],
  [['Q', 'only one', '', '', '', '', '', 'A'], /at least two choices/],
  [['Q', 'a', '', 'c', '', '', '', 'A'], /without leaving a gap/],
  [['Q', 'a', 'b', '', '', '', '', 'C'], /must be one of the filled choices \(A, B\)/],
  [['Q', 'a', 'b', '', '', '', '', ''], /must be one of the filled choices/],
  [['Q', 'Same', 'same', '', '', '', '', 'A'], /two choices are the same/]
];
for (const [row, re] of bad) assert.match(parse(row).errors.join(' '), re, `refused: ${JSON.stringify(row)}`);
// a good row next to a bad one still reads, and the bad one is reported with its row number
{
  const r = parse(['Good', 'a', 'b', '', '', '', '', 'B'], ['Bad', 'a', '', '', '', '', '', 'A']);
  assert.equal(r.questions.length, 1);
  assert.match(r.errors[0], /^Row 3:/);
}
// headings: any order, "A"/"Answer" spellings, missing columns
{
  const r = parseQuestionRows([['Answer', 'Question', 'A', 'B'], ['B', 'Pick', 'x', 'y']]);
  assert.deepEqual(r.questions, [{ prompt: 'Pick', options: ['x', 'y'], correct: 1 }]);
  assert.match(parseQuestionRows([['Nothing here']]).errors[0], /no "Question" heading/);
  assert.match(parseQuestionRows([['Question', 'Option A']]).errors.join(' '), /Option A" and "Option B/);
}
// more than 100 questions
{
  const rows = Array.from({ length: 101 }, (_, i) => [`Q${i}`, 'a', 'b', '', '', '', '', 'A']);
  assert.match(parse(...rows).errors.join(' '), /at most 100/);
}
// the server schema refuses what the database refuses
for (const q of [{ prompt: 'Q', options: ['a'], correct: 0 }, { prompt: '', options: ['a', 'b'], correct: 0 }, { prompt: 'Q', options: ['a', 'b'], correct: 6 }])
  assert.ok(!recruiterQuestionSetSchema.safeParse({ title: 'Set', durationMinutes: 10, passPercent: 50, questions: [q] }).success);
assert.ok(!recruiterQuestionSetSchema.safeParse({ title: 'Set', durationMinutes: 500, passPercent: 50, questions: [{ prompt: 'Q', options: ['a', 'b'], correct: 0 }] }).success);
console.log('Question sheet checks passed');

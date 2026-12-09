// Question bank: reads the rows of the Excel / CSV question template into the questions the database stores (migration 20270424000100).
// Pure (no browser APIs) so the same function runs in the screen and in the unit test. The database checks every rule again.
export type SheetCell = string | number | null;
export interface ParsedQuestion { prompt: string; options: string[]; correct: number }
export interface QuestionSheetResult { questions: ParsedQuestion[]; errors: string[] }

export const QUESTION_SHEET_MAX = 100;
export const QUESTION_SHEET_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export const QUESTION_SHEET_HEADINGS = ['Question', 'Option A', 'Option B', 'Option C', 'Option D', 'Option E', 'Option F', 'Correct answer'] as const;
const norm = (v: SheetCell | undefined) => String(v ?? '').replace(/\s+/g, ' ').trim();
const key = (v: SheetCell | undefined) => norm(v).toLowerCase().replace(/[^a-z]/g, '');

/** Rows of the first sheet that has a "Question" heading. Rows starting "Example:" are the template's samples and are skipped. */
export function parseQuestionRows(rows: SheetCell[][]): QuestionSheetResult {
  const errors: string[] = [];
  const head = rows.findIndex(r => r.some(c => key(c) === 'question'));
  if (head < 0) return { questions: [], errors: ['The sheet has no "Question" heading row. Download the template and fill it in.'] };
  const col = (names: string[]) => rows[head].findIndex(c => names.includes(key(c)));
  const q = col(['question']);
  const opt = QUESTION_SHEET_LETTERS.map(l => col([`option${l.toLowerCase()}`, l.toLowerCase()]));
  const ans = col(['correctanswer', 'correct', 'answer']);
  if (opt[0] < 0 || opt[1] < 0) errors.push('The sheet needs at least the columns "Option A" and "Option B".');
  if (ans < 0) errors.push('The sheet needs a "Correct answer" column.');
  if (errors.length) return { questions: [], errors };
  const questions: ParsedQuestion[] = [];
  for (let i = head + 1; i < rows.length; i++) {
    const r = rows[i];
    const text = norm(r[q]);
    const given = opt.map(c => (c < 0 ? '' : norm(r[c])));
    if (!text && given.every(g => !g) && !norm(r[ans])) continue; // blank line
    if (/^example\s*:/i.test(text)) continue;
    const at = `Row ${i + 1}`;
    if (!text) { errors.push(`${at}: the question is empty.`); continue; }
    if (text.length > 2000) { errors.push(`${at}: the question is longer than 2000 letters.`); continue; }
    // choices must be filled from A without a gap, so "Correct answer: C" always means the third choice shown
    const filled = given.filter(g => g).length;
    const lastIdx = given.reduce((n, g, k) => (g ? k : n), -1);
    if (filled < 2) { errors.push(`${at}: give at least two choices.`); continue; }
    if (lastIdx + 1 !== filled) { errors.push(`${at}: fill the choices in order (A, B, C...) without leaving a gap.`); continue; }
    if (given.some(g => g.length > 500)) { errors.push(`${at}: a choice is longer than 500 letters.`); continue; }
    const letter = norm(r[ans]).toUpperCase().replace(/^OPTION\s*/, '');
    const correct = QUESTION_SHEET_LETTERS.indexOf(letter as (typeof QUESTION_SHEET_LETTERS)[number]);
    if (correct < 0 || correct >= filled) { errors.push(`${at}: "Correct answer" must be one of the filled choices (${QUESTION_SHEET_LETTERS.slice(0, filled).join(', ')}).`); continue; }
    if (new Set(given.slice(0, filled).map(g => g.toLowerCase())).size !== filled) { errors.push(`${at}: two choices are the same.`); continue; }
    questions.push({ prompt: text, options: given.slice(0, filled), correct });
  }
  if (!questions.length && !errors.length) errors.push('No questions found below the heading row.');
  if (questions.length > QUESTION_SHEET_MAX) errors.push(`A set can have at most ${QUESTION_SHEET_MAX} questions (this sheet has ${questions.length}). Split it into two sets.`);
  return { questions, errors };
}

/** The rows of the downloadable template: the headings and two sample rows. */
export const QUESTION_SHEET_TEMPLATE: string[][] = [
  [...QUESTION_SHEET_HEADINGS],
  ['Example: Which of these is a spreadsheet program?', 'Microsoft Excel', 'Google Chrome', 'Adobe Reader', 'WhatsApp', '', '', 'A'],
  ['Example: How many days are in a week?', '5', '7', '', '', '', '', 'B']
];

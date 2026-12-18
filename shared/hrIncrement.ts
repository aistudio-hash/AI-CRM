/**
 * The Increment Letter (HR > Letter Automation). One block of everything the letter is made of, shared by the form (browser) and the server:
 *
 *   - the arithmetic (revised salary = previous salary + increment amount; the percentage) and the checks on the salary amounts,
 *   - the wording HR may edit for one letter, and the rule that keeps the money and the dates out of that wording,
 *   - the letter's layout as blocks for the Offer Letter renderer (server/hrDocuments/offerTemplate.ts), on the company letterhead.
 *
 * Nothing here writes to payroll or to the employee's salary record: a letter only prints figures HR entered and the arithmetic below computes.
 * The wording is plain text with {placeholders}. The salary amounts, the dates and the employee's details are always filled in by code from the
 * checked values; no text generator can change them, and the wording itself may not contain an amount or a year (incrementWordingProblems).
 */
import {
  amountFromRecord, amountInWords, indianGrouping, OFFER_MAX_AMOUNT, offerLongDate, type OfferBlock, type OfferTemplateContent
} from './offerTemplates.js';

export interface HrIncrementContent {
  /** printed after "Subject:" */
  subject: string;
  salutation: string;
  /** the paragraphs before the salary details (the last one leads into them) */
  paragraphs: string[];
  /** the paragraphs after the salary details (and after the remarks) */
  closing: string[];
  /** "Warm regards," */
  signOff: string;
  /** "HR Department": the line the authorized signature and stamp sit under */
  signedBy: string;
}

export const INCREMENT_PLACEHOLDERS = [
  'name', 'employeeId', 'designation', 'department', 'letterDate', 'effectiveDate', 'previousSalary', 'incrementAmount', 'incrementPercent',
  'revisedSalary', 'revisedSalaryWords'
] as const;
export const INCREMENT_PLACEHOLDER_HELP: Record<(typeof INCREMENT_PLACEHOLDERS)[number], string> = {
  name: "the employee's name", employeeId: 'the employee ID', designation: 'the designation', department: 'the department', letterDate: "the letter's date",
  effectiveDate: 'the date the increment takes effect', previousSalary: 'the previous monthly salary (figures)', incrementAmount: 'the increment amount (figures)',
  incrementPercent: 'the increment percentage', revisedSalary: 'the revised monthly salary (figures)', revisedSalaryWords: 'the revised monthly salary in words'
};

/** The wording of the supplied sample letter (Increment_letter_sample.pdf); the amounts and the dates come from the form through the placeholders. */
export const DEFAULT_INCREMENT_CONTENT: HrIncrementContent = {
  subject: 'Salary Increment Letter',
  salutation: 'Dear {name},',
  paragraphs: [
    'We are pleased to inform you that, in recognition of your consistent performance, dedication, and contribution to Amuwa Corporation, your monthly salary has been revised with effect from **{effectiveDate}**.',
    'This increment reflects our appreciation of your hard work and commitment. We are confident that you will continue to deliver excellent results and uphold the values of our organization.',
    'Should you have any queries regarding this increment, please feel free to reach out to the HR department. Your revised **monthly** salary will be:'
  ],
  closing: ['We look forward to your continued contribution and wish you success in your role.'],
  signOff: 'Warm regards,',
  signedBy: 'HR Department'
};
export const INCREMENT_REMARKS_MAX = 300;

// ---------------------------------------------------------------------------
// The arithmetic
// ---------------------------------------------------------------------------
export interface IncrementFigures { previous: number; amount: number; revised: number; percent: number; percentText: string }

/** Whole rupees only. Returns the figures, or the first thing that is wrong. */
export function computeIncrement(previous: unknown, amount: unknown): { ok: true; figures: IncrementFigures } | { ok: false; message: string } {
  const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) ? v : null);
  const p = whole(previous);
  const a = whole(amount);
  if (p === null || p < 1) return { ok: false, message: 'Enter the previous monthly salary in whole rupees (for example 18000).' };
  if (a === null || a < 1) return { ok: false, message: 'Enter the increment amount in whole rupees. It must be more than zero.' };
  if (p > OFFER_MAX_AMOUNT) return { ok: false, message: 'The previous monthly salary is too large.' };
  const revised = p + a;
  if (revised > OFFER_MAX_AMOUNT) return { ok: false, message: 'The revised monthly salary is too large.' };
  // two decimals, rounded half up, from integers (no floating-point drift in what is printed)
  const hundredths = Math.floor((a * 10000 * 2 + p) / (p * 2));
  const percent = hundredths / 100;
  return { ok: true, figures: { previous: p, amount: a, revised, percent, percentText: percentText(hundredths) } };
}
/** 1250 -> "12.5", 1000 -> "10", 833 -> "8.33" */
function percentText(hundredths: number): string {
  const whole = Math.floor(hundredths / 100);
  const frac = String(hundredths % 100).padStart(2, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** "₹18,000/- per month (Fixed)", "18000", "18,000.00" as the HR record may hold it -> 18000, or null when the record has no usable figure. */
export function salaryOnRecord(raw: string | null | undefined): number | null {
  return raw ? amountFromRecord(raw) : null;
}

// ---------------------------------------------------------------------------
// The wording
// ---------------------------------------------------------------------------
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9]*)\}/g;
export const incrementTexts = (c: HrIncrementContent): string[] => [c.subject, c.salutation, ...c.paragraphs, ...c.closing, c.signOff, c.signedBy];

/**
 * What is wrong with the wording (an empty list when it can be used): a placeholder the letter does not know, an unclosed bold marker, and a
 * rupee sign / "Rs" / a figure of four or more digits (a year or an amount) typed into the text. The figures and dates come from the form's
 * fields through the placeholders, so a hand-typed figure could never disagree with the salary table.
 */
export function incrementWordingProblems(c: HrIncrementContent): string[] {
  const out: string[] = [];
  const known = new Set<string>(INCREMENT_PLACEHOLDERS);
  const texts = incrementTexts(c);
  const unknown = Array.from(new Set(texts.flatMap(t => Array.from(t.matchAll(PLACEHOLDER), m => m[1])).filter(p => !known.has(p))));
  if (unknown.length) out.push(`The wording uses ${unknown.map(u => `{${u}}`).join(', ')}, which the Increment Letter does not know.`);
  if (texts.some(t => (t.match(/\*\*/g)?.length ?? 0) % 2)) out.push('A ** (bold) in the wording is not closed.');
  if (texts.some(t => /₹|\bRs\b\.?|\bINR\b|\d{4,}/i.test(t.replace(PLACEHOLDER, '')))) {
    out.push('Do not type amounts or dates into the wording. Use {previousSalary}, {incrementAmount}, {revisedSalary}, {effectiveDate} and the other placeholders, so they always match the salary details.');
  }
  if (texts.some(t => /[{}]/.test(t.replace(PLACEHOLDER, '')))) out.push('A { or } in the wording is not part of a placeholder.');
  return out;
}

// ---------------------------------------------------------------------------
// The printed letter
// ---------------------------------------------------------------------------
export interface IncrementPrintInput {
  employeeName: string;
  employeeId: string;
  designation: string;
  department: string | null;
  letterDate: string;
  effectiveDate: string;
  figures: IncrementFigures;
  remarks: string | null;
}

/** The values the wording is filled with (a date as "20th August 2026", an amount as "18,000"). */
export function incrementValues(i: IncrementPrintInput): Record<string, string> {
  return {
    name: i.employeeName, employeeId: i.employeeId, designation: i.designation, department: i.department ?? '', letterDate: offerLongDate(i.letterDate),
    effectiveDate: offerLongDate(i.effectiveDate), previousSalary: indianGrouping(i.figures.previous), incrementAmount: indianGrouping(i.figures.amount),
    incrementPercent: i.figures.percentText, revisedSalary: indianGrouping(i.figures.revised), revisedSalaryWords: amountInWords(i.figures.revised),
    remarks: i.remarks ?? ''
  };
}

/**
 * The letter as blocks for the Offer Letter renderer, in the order of the supplied sample: INCREMENT LETTER, the company's address, the date, "To," the
 * employee, the subject, the salutation and wording, the salary details, the closing line, "Warm regards, / HR Department" (the authorized signature and stamp
 * are placed under it by the renderer). The salary details are fixed text; only the wording around them can be edited.
 */
export function incrementTemplate(content: HrIncrementContent, hasDepartment: boolean, hasRemarks: boolean): OfferTemplateContent {
  const blocks: OfferBlock[] = [
    { type: 'title', text: 'INCREMENT LETTER' },
    { type: 'paragraph', text: '**Amuwa Corporation**' },
    { type: 'paragraph', text: '607, Shagun Insignia, Above Reliance Trendz, Sec 19 Ulwe, Navi Mumbai, Maharashtra', tight: true },
    { type: 'paragraph', text: '91374 79923 / 8108131871', tight: true },
    { type: 'paragraph', text: '**Date:** {letterDate}', tight: true },
    { type: 'paragraph', text: '**To,**' },
    { type: 'paragraph', text: '**{name}**', tight: true },
    { type: 'paragraph', text: 'Employee ID: {employeeId}', tight: true },
    { type: 'paragraph', text: hasDepartment ? '{designation}, {department}' : '{designation}', tight: true },
    { type: 'paragraph', text: `**Subject: ${content.subject}**` },
    { type: 'paragraph', text: content.salutation },
    ...content.paragraphs.map((text): OfferBlock => ({ type: 'paragraph', text })),
    {
      type: 'bullets',
      items: [
        '**Previous Salary:** ₹{previousSalary}/-',
        '**Increment Amount:** ₹{incrementAmount}/- ({incrementPercent}%)',
        '**Revised Salary:** ₹{revisedSalary}/- (Rupees {revisedSalaryWords} Only)',
        '**Effective Date:** {effectiveDate}'
      ]
    },
    ...(hasRemarks ? [{ type: 'paragraph', text: '**Remarks:** {remarks}' } as OfferBlock] : []),
    ...content.closing.map((text): OfferBlock => ({ type: 'paragraph', text })),
    { type: 'paragraph', text: content.signOff },
    { type: 'paragraph', text: content.signedBy, tight: true }
  ];
  return { dateLine: { right: '' }, blocks, fields: [] };
}

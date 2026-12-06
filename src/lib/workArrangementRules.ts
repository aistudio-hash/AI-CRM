/**
 * Work arrangements (migration 20270415000100): the rules the form checks before saving, and how an arrangement is described.
 * The database checks every rule again (private.policy_validate) and is the only authority; this file only explains problems early.
 * No imports, so it can be unit-tested in Node.
 */
export type Arrangement = 'OFFICE' | 'MULTI_OFFICE' | 'HYBRID' | 'REMOTE' | 'FIELD';
export const ARRANGEMENTS: Arrangement[] = ['OFFICE', 'MULTI_OFFICE', 'HYBRID', 'REMOTE', 'FIELD'];
export const ARRANGEMENT_LABEL: Record<Arrangement, string> = {
  OFFICE: 'One office', MULTI_OFFICE: 'Several offices', HYBRID: 'Hybrid (office and home)', REMOTE: 'Work from home', FIELD: 'Field'
};
export const ARRANGEMENT_HELP: Record<Arrangement, string> = {
  OFFICE: 'Punches from one office.',
  MULTI_OFFICE: 'Punches from any of the chosen offices.',
  HYBRID: 'At the office on some weekdays, from home on the others.',
  REMOTE: 'Works from home every day. No office check, and no location is checked against an office.',
  FIELD: 'Field Sales: the office rule at the home office, unless field duty is granted for the day.'
};
/** ISO weekday numbers: 1 = Monday ... 7 = Sunday */
export const WEEKDAYS: { n: number; short: string; long: string }[] = [
  { n: 1, short: 'Mon', long: 'Monday' }, { n: 2, short: 'Tue', long: 'Tuesday' }, { n: 3, short: 'Wed', long: 'Wednesday' },
  { n: 4, short: 'Thu', long: 'Thursday' }, { n: 5, short: 'Fri', long: 'Friday' }, { n: 6, short: 'Sat', long: 'Saturday' },
  { n: 7, short: 'Sun', long: 'Sunday' }
];

export interface ArrangementDraft {
  arrangement: Arrangement | '';
  primaryOffice: string | null;
  extraOffices: string[];
  remoteDays: number[];
  fieldPunchOutAllowed: boolean;
  effectiveFrom: string;
  reason: string;
}

const addDays = (isoDate: string, days: number) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The problems with a draft, in the same words as the database (empty when it may be sent). `today` is India's date, YYYY-MM-DD. */
export function arrangementProblems(d: ArrangementDraft, today: string): string[] {
  const out: string[] = [];
  const a = d.arrangement;
  const extra = [...new Set(d.extraOffices.filter(Boolean))];
  const days = [...new Set(d.remoteDays)];
  if (!a) out.push('Choose a work arrangement: office, several offices, hybrid, work from home or field.');
  if ((a === 'OFFICE' || a === 'MULTI_OFFICE' || a === 'HYBRID') && !d.primaryOffice) out.push('Choose the main office.');
  if (a === 'REMOTE' && (d.primaryOffice || extra.length)) out.push('Work from home has no office.');
  if ((a === 'OFFICE' || a === 'FIELD') && extra.length) out.push('Only "several offices" and hybrid can have extra offices.');
  if (d.primaryOffice && extra.includes(d.primaryOffice)) out.push('The main office is already included; choose other offices as extra offices.');
  if (a === 'MULTI_OFFICE' && extra.length === 0) out.push('Choose at least one extra office, or use "one office".');
  if (extra.length > 10) out.push('Choose at most 10 extra offices.');
  if (a === 'HYBRID') {
    if (days.length === 0 || days.some(n => !Number.isInteger(n) || n < 1 || n > 7)) out.push('Choose the weekdays worked from home.');
    else if (days.length === 7) out.push('Every day from home is "work from home", not hybrid.');
  } else if (a && days.length) out.push('Only hybrid has weekdays from home.');
  if (d.fieldPunchOutAllowed && a && a !== 'FIELD') out.push('Only field staff can be allowed to punch out away from the office.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.effectiveFrom) || d.effectiveFrom < today || d.effectiveFrom > addDays(today, 366)) {
    out.push('Choose a start date from today up to a year ahead (past days cannot be changed).');
  }
  const reason = d.reason.trim();
  if (reason.length < 5 || reason.length > 500) out.push('Give a reason (5 to 500 characters).');
  return out;
}

/** The draft with the fields an arrangement does not use emptied (so switching arrangement in the form never sends stale choices). */
export function cleanDraft(d: ArrangementDraft): ArrangementDraft {
  const a = d.arrangement;
  return {
    ...d,
    primaryOffice: a === 'REMOTE' ? null : d.primaryOffice,
    extraOffices: a === 'MULTI_OFFICE' || a === 'HYBRID' ? [...new Set(d.extraOffices)].filter(x => x !== d.primaryOffice) : [],
    remoteDays: a === 'HYBRID' ? [...new Set(d.remoteDays)].sort((x, y) => x - y) : [],
    fieldPunchOutAllowed: a === 'FIELD' ? d.fieldPunchOutAllowed : false
  };
}

/** "Wednesday and Friday", "Monday, Tuesday and Friday" */
export function daysText(days: number[]): string {
  const names = [...new Set(days)].sort((a, b) => a - b).map(n => WEEKDAYS.find(w => w.n === n)?.long ?? String(n));
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The words and the order of "My performance" (src/components/sales-performance/myPerformance.ts): moving from period to period, the dates a person may choose, why a
 * part of the score is left out, what counts as better or worse, the funnel, and the query the API accepts.
 */
import {
  choiceKey, FIGURE_ROWS, figureChange, figureText, FUNNEL, funnelRows, leftOut, MONEY, periodOf, periodText, rangeProblem, stateText, step
} from '../../src/components/sales-performance/myPerformance.js';
import { salesPerformanceHistoryQuerySchema, salesPerformanceMineQuerySchema } from '../../shared/validation.js';

let passed = 0;
const check = (ok: unknown, label: string, extra?: unknown) => {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const T = '2026-12-23';   // a Wednesday

check(same(periodOf('WEEK', T), { from: '2026-12-21', to: '2026-12-27' }) && same(periodOf('MONTH', '2028-02-10'), { from: '2028-02-01', to: '2028-02-29' }) && same(periodOf('DAY', T), { from: T, to: T }), 'a week is Monday to Sunday, a month the whole month');
check(same(step({ kind: 'MONTH', day: null }, -1, T), { kind: 'MONTH', day: '2026-11-01' }) && same(step({ kind: 'MONTH', day: '2026-11-01' }, 1, T), { kind: 'MONTH', day: null }), 'one month back, and back to the running one, which has no day');
check(step({ kind: 'MONTH', day: null }, 1, T) === null && step({ kind: 'WEEK', day: null }, 1, T) === null && step({ kind: 'DAY', day: null }, 1, T) === null, 'a period that has not started cannot be opened');
check(same(step({ kind: 'WEEK', day: '2026-12-14' }, 1, T), { kind: 'WEEK', day: null }) && same(step({ kind: 'WEEK', day: '2026-01-01' }, -1, T), { kind: 'WEEK', day: '2025-12-22' }), 'weeks, also over the new year');
check(same(step({ kind: 'DAY', day: '2026-03-01' }, -1, T), { kind: 'DAY', day: '2026-02-28' }) && same(step({ kind: 'DAY', day: '2026-12-22' }, 1, T), { kind: 'DAY', day: null }), 'days, also over the end of a month');
check(choiceKey({ kind: 'DAY', day: null }) !== choiceKey({ kind: 'DAY', day: T }) && choiceKey({ kind: 'CUSTOM', from: T, to: T }) === `CUSTOM:${T}:${T}`, 'each period is read under its own key');
check(rangeProblem('', T, T) === 'Choose both dates.' && /before the first/.test(rangeProblem(T, '2026-12-01', T)!) && /not started/.test(rangeProblem('2026-12-24', '2026-12-30', T)!), 'dates that make no period are refused in the form');
check(rangeProblem('2026-09-22', T, T) === null && rangeProblem('2026-09-21', T, T) === 'At most 93 days.' && rangeProblem('2026-12-01', '2026-12-31', T) === null, '93 days are the most; the last day may lie ahead');
check(periodText('MONTH', '2026-12-01', '2026-12-31') === 'December 2026' && /Wed/.test(periodText('DAY', T, T)) && /21 Dec 2026 – 27 Dec 2026/.test(periodText('WEEK', '2026-12-21', '2026-12-27')), 'the names of the periods', periodText('WEEK', '2026-12-21', '2026-12-27'));
const p = { kind: 'MONTH' as const, from: '2026-12-01', to: '2026-12-31', until: T, complete: false, timezone: 'Asia/Kolkata' };
check(/So far, until 23 Dec 2026/.test(stateText(p)) && stateText({ ...p, complete: true }) === 'This period is over', 'whether it is over');

const cat = (applicable: boolean, reason: 'NO_TARGET' | 'NOTHING_DUE' | null) => ({ key: 'DEMOS' as const, group: 'ACTIVITY' as const, weight: 15, items: [], applicable, reason, points: null });
check(leftOut(cat(true, null)) === null && leftOut(cat(false, 'NO_TARGET')) === 'No target is set for it.' && leftOut(cat(false, 'NOTHING_DUE')) === 'No follow-up was due.' && !!leftOut(cat(false, null)), 'why a part is left out');

const row = (key: string) => FIGURE_ROWS.find(r => r.key === key)!;
check(same(figureChange(row('conversions'), 5, 3), { text: '+2', tone: 'good' }) && same(figureChange(row('conversions'), 3, 5), { text: '−2', tone: 'bad' }) && same(figureChange(row('conversions'), 3, 3), { text: 'same', tone: 'same' }), 'more customers are better');
check(figureChange(row('followUpsOverdue'), 5, 3)?.tone === 'bad' && figureChange(row('leadsLost'), 1, 3)?.tone === 'good' && figureChange(row('leadsAssigned'), 9, 3)?.tone === 'same', 'more overdue follow-ups are worse; leads assigned are neither');
check(figureChange(row('callsMade'), null, 3) === null && figureChange(row('callsMade'), 3, undefined) === null, 'what is not known is not compared (null is not 0)');
check(figureChange(row('conversionRate'), 12.5, 10)?.text === '+2.5 points' && figureText(12.5, 'percent') === '12.5%' && figureText(null, 'count') === '–' && figureText(0, 'count') === '0' && figureText(5400, 'time') === '1 h 30 min' && figureText(125000, 'count') === '1,25,000', 'the units');

check(same(funnelRows({}).map(r => r.share), FUNNEL.map(() => 0)), 'an empty funnel has no bars (and no division by zero)');
const f = funnelRows({ leadsHandled: 10, leadsContacted: 20, conversions: -1, leadsPitched: null });
check(f[0].share === 50 && f[1].share === 100 && f[2].value === 0 && f[5].value === 0, 'the longest step is the full width; a sale taken back is not drawn below zero', f);
check(new Set(MONEY.map(m => m.key)).size === 6 && ['quotationValue', 'approvedSalesValue', 'verifiedSalesValue', 'amountCollected', 'amountReversed', 'verifiedRevenue'].every(k => MONEY.some(m => m.key === k)), 'six kinds of money, each on its own');

const mine = (q: unknown) => salesPerformanceMineQuerySchema.safeParse(q).success;
check(mine({}) && mine({ kind: 'DAY', day: T }) && mine({ kind: 'CUSTOM', from: '2026-09-22', to: T }), 'the API accepts a period');
check(!mine({ kind: 'CUSTOM' }) && !mine({ kind: 'CUSTOM', from: T }) && !mine({ kind: 'CUSTOM', from: T, to: '2026-12-01' }) && !mine({ kind: 'CUSTOM', from: '2026-09-21', to: T }) && !mine({ kind: 'CUSTOM', from: T, to: T, day: T }), 'and refuses a broken range');
check(!mine({ kind: 'MONTH', from: T, to: T }) && !mine({ kind: 'YEAR' }) && !mine({ day: '2026-02-30' }) && !mine({ day: 'today' }), 'a day that does not exist, an unknown kind');
check(!mine({ profileId: '11111111-1111-4111-8111-111111111111' }) && !mine({ profile: 'x' }) && !salesPerformanceHistoryQuerySchema.safeParse({ profileId: 'x' }).success, 'and never the id of a person');
check(!salesPerformanceHistoryQuerySchema.safeParse({ kind: 'CUSTOM' }).success && !salesPerformanceHistoryQuerySchema.safeParse({ pageSize: '500' }).success && salesPerformanceHistoryQuerySchema.parse({ kind: 'DAY', page: '2' }).page === 2, 'the history: days, weeks or months, in pages');
console.log(`=== ${passed} MY PERFORMANCE CHECKS PASSED ===`);

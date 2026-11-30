/**
 * The Crocodial panels' periods (src/components/crocodial/periods.ts): Today, Yesterday, This week (from Monday), This month (from the 1st),
 * Last 7 / 30 / 90 days, in India calendar days whatever the device's clock zone. Run: npm run test:unit
 */
import { CROC_PERIODS, periodRange } from '../../src/components/crocodial/periods.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}
// Monday 30 Nov 2026, 01:30 in India = Sunday 29 Nov, 20:00 UTC: India's day is what counts
const now = new Date('2026-11-29T20:00:00Z');
const r = (id: string) => periodRange(id, now).join(' → ');
check(CROC_PERIODS.map(p => p.label).join(', ') === 'Today, Yesterday, This week, This month, Last 7 days, Last 30 days, Last 90 days', 'the choices, in order');
check(r('today') === '2026-11-30 → 2026-11-30', 'today is India\'s day (not the UTC day)', r('today'));
check(r('yesterday') === '2026-11-29 → 2026-11-29', 'yesterday', r('yesterday'));
check(r('week') === '2026-11-30 → 2026-11-30', 'this week starts on Monday (today is Monday)', r('week'));
check(periodRange('week', new Date('2026-12-06T10:00:00Z')).join(' → ') === '2026-11-30 → 2026-12-06', 'on Sunday this week is Monday to Sunday');
check(r('month') === '2026-11-01 → 2026-11-30', 'this month from the 1st', r('month'));
check(periodRange('month', new Date('2026-12-01T06:00:00Z')).join(' → ') === '2026-12-01 → 2026-12-01', 'on the 1st, this month is one day');
check(r('7') === '2026-11-24 → 2026-11-30' && r('30') === '2026-11-01 → 2026-11-30', 'last 7 and 30 days include today', [r('7'), r('30')]);
check(periodRange('2026-03-01', new Date('2026-03-01T00:00:00Z')).join(' → ') === periodRange('7', new Date('2026-03-01T00:00:00Z')).join(' → '), 'an unknown choice falls back to the last 7 days');
check(periodRange('yesterday', new Date('2027-01-01T03:00:00Z')).join(' → ') === '2026-12-31 → 2026-12-31', 'across a year end');
console.log(`=== ALL CROCODIAL PERIOD TESTS PASSED (${passed}) ===`);

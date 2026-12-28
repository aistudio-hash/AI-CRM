/**
 * The words and the order of the managers' Sales performance screen (src/components/sales-performance/teamPerformance.ts): whom to show, places in the ranking, the
 * comparisons, the targets in force and what a correction changes. The numbers come from the database (tested in sales_performance_managers_test.sql).
 */
import { belowText, changedFigures, groupTables, metRows, pair, place, showChoices, targetLines } from '../../src/components/sales-performance/teamPerformance.js';
import { leftOut } from '../../src/components/sales-performance/myPerformance.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const group = (x = {}) => ({ people: 5, rated: 3, averageScore: 61.2, belowTarget: 2, targets: {}, conversions: 4, amountCollected: 1000, amountReversed: 0, verifiedRevenue: 1000, ...x });

const totals = { ...group(), ratings: { GOOD: 2, NOT_ENOUGH_DATA: 2, OUTSTANDING: 1 } };
check(same(showChoices(totals, 'ALL').map(c => `${c.id} ${c.n}`), ['ALL 5', 'BELOW_TARGET 2', 'OUTSTANDING 1', 'GOOD 2', 'NOT_ENOUGH_DATA 2']), 'whom to show: everybody, below a target, and the ratings there are, the best first', showChoices(totals, 'ALL'));
check(showChoices({ ...totals, belowTarget: 0 }, 'EXCELLENT').some(c => c.id === 'EXCELLENT' && c.n === 0) && showChoices({ ...totals, belowTarget: 0 }, 'ALL').some(c => c.id === 'BELOW_TARGET'), 'the choice that is made stays, also when it holds nobody');

const o = { page: 2, pageSize: 25 };
check(place(o, 0, 'SCORE', 'ALL', 'GOOD') === 26, 'the place goes on over the pages');
check(place(o, 0, 'SCORE', 'ALL', 'NOT_ENOUGH_DATA') === null && place(o, 0, 'SCORE', 'ALL', null) === null, 'without a rating there is no place');
check(place(o, 0, 'NAME', 'ALL', 'GOOD') === null && place(o, 0, 'LOWEST', 'ALL', 'GOOD') === null && place(o, 0, 'SCORE', 'BELOW_TARGET', 'GOOD') === null, 'in another order, or among some of the people, there is no place either');
check(pair(3, 9) === '3 of 9' && pair(0, 0) === '0 of 0' && pair(3, null) === '3' && pair(undefined, undefined) === '–', 'one number of another; what is not known is not zero');
check(belowText({ below: ['DEMOS', 'REVENUE'] }) === 'Demos, Verified revenue', 'below target, in words');

const met = metRows({ targets: { REVENUE: { met: 1, of: 3 }, DEMOS: { met: 2, of: 2 }, PITCHES: { met: 0, of: 0 } } });
check(same(met.map(m => [m.label, m.met, m.of, m.percent]), [['Demos', 2, 2, 100], ['Verified revenue', 1, 3, 33]]), 'who reaches the targets: in the order of the score, only the parts that apply to somebody', met);

const dep = (id: string) => ({ departmentId: id, departmentName: `Dept ${id}`, ...group() });
const team = (id: string | null) => ({ teamId: id, teamName: id && `Team ${id}`, departmentId: 'a', departmentName: 'Dept a', ...group() });
const roles = [{ salesRole: 'TELECALLER' as const, ...group() }];
const one = groupTables({ departments: [dep('a')], teams: [team('1'), team(null)], roles });
check(same(one.map(t => t.id), ['teams', 'roles']) && one[0].lines[0].note === null && one[0].lines[1].name === 'No team' && one[0].lines[1].pick === null, 'one department: teams and roles, and somebody without a team cannot be opened as a team', one.map(t => t.id));
const two = groupTables({ departments: [dep('a'), dep('b')], teams: [team('1')], roles });
check(same(two.map(t => t.id), ['departments', 'teams', 'roles']) && two[1].lines[0].note === 'Dept a' && same(two[0].lines[1].pick, { departmentId: 'b' }) && two[2].lines[0].name === 'Telecaller', 'several departments: compared too, and each team says its department');
check(groupTables({ departments: [], teams: [], roles: [] }).length === 0, 'nobody: nothing to compare');

const target = (salesRole: 'BUSINESS_ASSOCIATE' | 'TELECALLER', metric: string, departmentName: string | null, monthly: number) => ({ salesRole, metric, departmentId: departmentName && `id-${departmentName}`, departmentName, daily: null, weekly: null, monthly, effectiveFrom: '2026-12-01' });
const inForce = { policy: {} as never, canEdit: false, departments: [], targets: [target('BUSINESS_ASSOCIATE', 'REVENUE', 'Beta', 9), target('TELECALLER', 'FOLLOW_UPS', null, 3), target('BUSINESS_ASSOCIATE', 'REVENUE', null, 5), target('BUSINESS_ASSOCIATE', 'DEMOS_COMPLETED', null, 7)] };
check(same(targetLines(inForce, 'BUSINESS_ASSOCIATE').map(l => `${l.label} ${l.department ?? 'all'} ${l.monthly}`), ['Demos completed all 7', 'Verified revenue (₹) all 5', 'Verified revenue (₹) Beta 9']) && targetLines(inForce, 'SALES_EXECUTIVE').length === 0, 'targets of a role: in the order of the score, the general one first', targetLines(inForce, 'BUSINESS_ASSOCIATE'));

const changes = changedFigures({ demosCompleted: 4, conversionRate: 10, verifiedRevenue: 100000, callsMade: null, leadsLost: 1 }, { demosCompleted: 5, conversionRate: 12.5, verifiedRevenue: 150000, leadsLost: 1 });
check(same(changes.map(c => `${c.label}: ${c.before} > ${c.after}`), ['Demos completed: 4 > 5', 'Conversion rate: 10% > 12.5%', 'Verified revenue: ₹1,00,000 > ₹1,50,000']), 'a correction: only what changes, before and after; not known stays not known', changes);

const off = { key: 'DEMOS', group: 'ACTIVITY', weight: 15, items: [], applicable: false, reason: 'DAY_OFF', points: null } as const;
check(/before you joined/.test(leftOut({ ...off, items: [] })!) && /before this person joined/.test(leftOut({ ...off, items: [] }, false)!), 'a manager is not spoken to as the employee');
console.log(`=== ${passed} TEAM PERFORMANCE CHECKS PASSED ===`);

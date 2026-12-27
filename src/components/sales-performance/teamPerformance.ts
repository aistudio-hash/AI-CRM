import type {
  SalesMotivationRole, SalesPerformanceCategoryKey, SalesPerformanceFigure, SalesPerformanceFigures, SalesPerformanceGroup, SalesPerformanceOverview, SalesPerformanceOverviewItem,
  SalesPerformanceRating, SalesPerformanceShow, SalesPerformanceSort, SalesPerformanceTargetsInForce
} from '../../../shared/contracts';
import { ROLE_LABEL } from '../sales-motivation/salesRoles';
import { CATEGORY_LABEL, count, FIGURE_ROWS, figureText, MONEY, RATING_LABEL } from './myPerformance';
import { TARGET_FIELDS } from './performanceTargets';

/** What the managers' screen says, in words and in order. Nothing is calculated here: scores, targets reached and totals come from the database. Pure. */
export const CATEGORY_KEYS = Object.keys(CATEGORY_LABEL) as SalesPerformanceCategoryKey[];
export const RATINGS = Object.keys(RATING_LABEL) as SalesPerformanceRating[];
export const SORTS: { id: SalesPerformanceSort; label: string }[] = [
  { id: 'SCORE', label: 'Highest score' }, { id: 'LOWEST', label: 'Lowest score' }, { id: 'CONVERSIONS', label: 'Most customers won' }, { id: 'REVENUE', label: 'Highest verified revenue' }, { id: 'NAME', label: 'Name' }
];
export const SCOPE_TEXT: Record<SalesPerformanceOverview['scope'], string> = {
  COMPANY: 'Everybody in Sales', DEPARTMENT: 'The Sales people of your departments', TEAM: 'Your team', SELF: 'Your own score'
};

/** The choices above the list with how many people each holds; a rating nobody has is left out, unless it is the one chosen. */
export function showChoices(t: SalesPerformanceOverview['totals'], chosen: SalesPerformanceShow): { id: SalesPerformanceShow; label: string; n: number }[] {
  return [{ id: 'ALL' as const, label: 'Everybody', n: t.people }, { id: 'BELOW_TARGET' as const, label: 'Below a target', n: t.belowTarget },
    ...RATINGS.map(r => ({ id: r, label: RATING_LABEL[r], n: t.ratings[r] ?? 0 }))].filter(c => c.n > 0 || c.id === 'ALL' || c.id === 'BELOW_TARGET' || c.id === chosen);
}
/** The place in the ranking by score; null in another order, in a shortened list (it would be a place among those only) and without a rating. */
export function place(o: Pick<SalesPerformanceOverview, 'page' | 'pageSize'>, index: number, sort: SalesPerformanceSort, show: SalesPerformanceShow, rating: SalesPerformanceRating | null): number | null {
  return sort === 'SCORE' && show === 'ALL' && rating !== null && rating !== 'NOT_ENOUGH_DATA' ? (o.page - 1) * o.pageSize + index + 1 : null;
}
/** "12 of 15", or the one number when the other is not known. */
export const pair = (a: number | null | undefined, b: number | null | undefined) => (b === null || b === undefined ? count(a) : `${count(a)} of ${count(b)}`);
export const belowText = (i: Pick<SalesPerformanceOverviewItem, 'below'>) => i.below.map(k => CATEGORY_LABEL[k]).join(', ');
/** Of the people a part of the score applies to, how many reach its target. */
export const metRows = (g: Pick<SalesPerformanceGroup, 'targets'>) =>
  CATEGORY_KEYS.filter(k => (g.targets[k]?.of ?? 0) > 0).map(k => ({ key: k, label: CATEGORY_LABEL[k], ...g.targets[k]!, percent: Math.round((g.targets[k]!.met / g.targets[k]!.of) * 100) }));

export interface GroupLine { key: string; name: string; note: string | null; group: SalesPerformanceGroup; pick: { departmentId?: string; teamId?: string; role?: SalesMotivationRole } | null }
export interface GroupTable { id: 'departments' | 'teams' | 'roles'; title: string; column: string; lines: GroupLine[] }
/** The comparisons there is something to compare in: departments, teams, roles. */
export function groupTables(o: Pick<SalesPerformanceOverview, 'departments' | 'teams' | 'roles'>): GroupTable[] {
  const many = o.departments.length > 1;
  const tables: GroupTable[] = [
    { id: 'departments', title: 'Departments', column: 'Department', lines: o.departments.map(d => ({ key: d.departmentId, name: d.departmentName, note: null, group: d, pick: { departmentId: d.departmentId } })) },
    { id: 'teams', title: 'Teams', column: 'Team', lines: o.teams.map(t => ({ key: t.teamId ?? 'none', name: t.teamName ?? 'No team', note: many ? t.departmentName : null, group: t, pick: t.teamId ? { teamId: t.teamId } : null })) },
    { id: 'roles', title: 'Roles', column: 'Role', lines: o.roles.map(r => ({ key: r.salesRole, name: ROLE_LABEL[r.salesRole], note: null, group: r, pick: { role: r.salesRole } })) }
  ];
  return tables.filter(t => t.lines.length > (t.id === 'departments' ? 1 : 0));
}

export interface TargetLine { key: string; label: string; department: string | null; daily: number | null; weekly: number | null; monthly: number | null }
/** The targets of one role in the order of the score, each general one above those of single departments. */
export const targetLines = (t: SalesPerformanceTargetsInForce, role: SalesMotivationRole): TargetLine[] =>
  TARGET_FIELDS.flatMap(f => t.targets.filter(x => x.salesRole === role && x.metric === f.metric)
    .sort((a, b) => (a.departmentName ?? '').localeCompare(b.departmentName ?? ''))
    .map(x => ({ key: `${f.metric}:${x.departmentId ?? ''}`, label: f.label, department: x.departmentName, daily: x.daily, weekly: x.weekly, monthly: x.monthly })));

/** What a correction would change, before and after. */
export function changedFigures(before: SalesPerformanceFigures, after: SalesPerformanceFigures): { key: string; label: string; before: string; after: string }[] {
  const rows: { key: SalesPerformanceFigure; label: string; text: (v: number | null | undefined) => string }[] = [
    ...FIGURE_ROWS.map(r => ({ key: r.key, label: r.label, text: (v: number | null | undefined) => figureText(v, r.unit) })),
    ...MONEY.map(m => ({ key: m.key, label: m.label, text: (v: number | null | undefined) => (v === null || v === undefined ? '–' : `₹${count(v)}`) }))
  ];
  return rows.filter(r => (before[r.key] ?? null) !== (after[r.key] ?? null)).map(r => ({ key: r.key, label: r.label, before: r.text(before[r.key]), after: r.text(after[r.key]) }));
}

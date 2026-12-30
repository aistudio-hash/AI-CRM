import type { SalesMotivationRole, SalesPerformancePolicy, SalesPerformanceTarget } from '../../../shared/contracts';

export type PerformanceMetric = 'LEADS_CONTACTED' | 'FOLLOW_UPS' | 'DEMOS_COMPLETED' | 'LEADS_PITCHED' | 'QUOTATIONS' | 'CONVERSIONS' | 'REVENUE';
export type WeightKey = keyof SalesPerformancePolicy['weights'];

/** The six categories of the score, in the order of the report. */
export const CATEGORIES: { key: WeightKey; label: string; metrics: PerformanceMetric[] }[] = [
  { key: 'leadContact', label: 'Lead contact', metrics: ['LEADS_CONTACTED'] },
  { key: 'followUps', label: 'Follow-ups', metrics: ['FOLLOW_UPS'] },
  { key: 'demos', label: 'Demos', metrics: ['DEMOS_COMPLETED'] },
  { key: 'pitches', label: 'Pitches and quotations', metrics: ['LEADS_PITCHED', 'QUOTATIONS'] },
  { key: 'conversions', label: 'Customers won', metrics: ['CONVERSIONS'] },
  { key: 'revenue', label: 'Verified revenue', metrics: ['REVENUE'] }
];
export const TARGET_FIELDS: { metric: PerformanceMetric; label: string; hint: string }[] = [
  { metric: 'LEADS_CONTACTED', label: 'Leads contacted', hint: 'Different leads reached by call, visit, demo, conversation or contact history' },
  { metric: 'FOLLOW_UPS', label: 'Follow-ups done', hint: 'Never more is asked for than was due. Without a target, everything due counts' },
  { metric: 'DEMOS_COMPLETED', label: 'Demos completed', hint: 'Demos the client attended' },
  { metric: 'LEADS_PITCHED', label: 'Leads pitched', hint: 'Different leads with a pitch written down' },
  { metric: 'QUOTATIONS', label: 'Quotations sent', hint: 'A draft or a revision does not count' },
  { metric: 'CONVERSIONS', label: 'Customers won', hint: 'Sales with a payment Accounts verified' },
  { metric: 'REVENUE', label: 'Verified revenue (₹)', hint: 'Money Accounts verified, with GST, less reversals' }
];

/** The target in force of a role, for one department or (null) for everybody. */
export const openTarget = (targets: SalesPerformanceTarget[], role: SalesMotivationRole, metric: string, departmentId: string | null) =>
  targets.find(t => t.salesRole === role && t.metric === metric && t.departmentId === departmentId && t.effectiveTo === null);

/**
 * How many of the 100 points can count for a role with the targets that are set, and the categories that are left out (the rule of private.sp_evaluate). A
 * department's own target adds to the role's. Follow-ups need no target; a Telecaller's lead contact falls back to the call target, which is set elsewhere.
 */
export function pointsThatCount(policy: SalesPerformancePolicy, targets: SalesPerformanceTarget[], role: SalesMotivationRole, departmentId: string | null) {
  const has = (m: string) => !!openTarget(targets, role, m, null) || (departmentId !== null && !!openTarget(targets, role, m, departmentId));
  const counts = CATEGORIES.filter(c => policy.weights[c.key] > 0 && (c.key === 'followUps' || (c.key === 'leadContact' && role === 'TELECALLER') || c.metrics.some(has)));
  return {
    points: Math.round(counts.reduce((sum, c) => sum + policy.weights[c.key], 0) * 100) / 100,
    missing: CATEGORIES.filter(c => policy.weights[c.key] > 0 && !counts.includes(c)).map(c => c.label)
  };
}

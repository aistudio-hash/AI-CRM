import type { PerfReport, PerfSection } from '../../shared/contracts.js';

/**
 * A department report narrowed to one team (the team-wise PDF). It only leaves people out of what the database already allowed the caller, and
 * adds the remaining people up again by the database's rule: a figure nobody has is not available, never 0. The department's "counted once"
 * amounts are for the whole department, so a team report carries none.
 */
export function teamReport(r: PerfReport, memberIds: string[], teamName: string): PerfReport {
  const ids = new Set(memberIds);
  const sections = r.sections.map((s): PerfSection => {
    const employees = s.employees.filter(e => ids.has(e.profileId));
    const totals: PerfSection['totals'] = {}, unavailable: PerfSection['unavailable'] = {};
    for (const k of Object.keys(s.totals)) {
      const known = employees.map(e => e.metrics[k]).filter((v): v is number => v != null);
      totals[k] = known.length ? known.reduce((a, b) => a + b, 0) : null;
      unavailable[k] = employees.length - known.length;
    }
    return { ...s, employees, employeeCount: employees.length, totals, unavailable };
  }).filter(s => s.employees.length);
  const items = r.demoMeetings?.items.filter(m => m.businessAssociate && ids.has(m.businessAssociate.id));
  return { ...r, sections, departments: [], hasData: sections.length > 0, teamName,
    // the department's list was cut: some of the missing ones may be this team's, so the report still says that not all are listed
    ...(r.demoMeetings && items ? { demoMeetings: { total: items.length + (r.demoMeetings.total - r.demoMeetings.items.length), items } } : {}) };
}

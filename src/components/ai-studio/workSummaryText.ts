import type { AiStudioPerson, AiStudioProject, AiStudioRole, AiStudioSummaryPerson, AiStudioSummaryScope } from '../../../shared/contracts';

/** Phase 7d: the summaries a reader may ask for, and the words shown with them. The database decides access; these only follow the role. */
export interface SummaryChoice { key: string; scope: AiStudioSummaryScope; id: string | null; label: string; group: string }

const byName = <T,>(xs: T[], name: (x: T) => string) => [...xs].sort((a, b) => name(a).localeCompare(name(b)));
const active = (p: AiStudioPerson) => p.status === 'ACTIVE' || p.status === 'SUSPENDED';

export const summaryChoices = (role: AiStudioRole, people: AiStudioPerson[], projects: AiStudioProject[]): SummaryChoice[] => {
  const me: SummaryChoice = { key: 'PERSON:', scope: 'PERSON', id: null, label: 'My work', group: 'Me' };
  if (role === 'MEMBER') return [me];
  const out: SummaryChoice[] = [];
  if (role === 'LEAD') {
    // a Team Lead's list of people is themselves and the members they lead (ai_studio_people)
    out.push(me, { key: 'TEAM:', scope: 'TEAM', id: null, label: 'My team', group: 'My team' });
    for (const p of byName(people.filter(p => active(p) && p.role === 'TEAM_MEMBER'), p => p.fullName)) {
      out.push({ key: `PERSON:${p.id}`, scope: 'PERSON', id: p.id, label: p.fullName, group: 'People I lead' });
    }
    for (const pr of byName(projects.filter(pr => pr.mine), pr => pr.name)) {
      out.push({ key: `PROJECT:${pr.id}`, scope: 'PROJECT', id: pr.id, label: pr.name, group: 'My projects' });
    }
    return out;
  }
  // the Department Head and the Managing Director: any team, person or project of AI Studio
  for (const p of byName(people.filter(p => active(p) && p.role === 'TEAM_HEAD'), p => p.fullName)) {
    out.push({ key: `TEAM:${p.id}`, scope: 'TEAM', id: p.id, label: `${p.fullName}'s team`, group: 'Teams' });
  }
  for (const p of byName(people.filter(p => active(p) && (p.role === 'TEAM_HEAD' || p.role === 'TEAM_MEMBER')), p => p.fullName)) {
    out.push({ key: `PERSON:${p.id}`, scope: 'PERSON', id: p.id, label: p.fullName, group: 'People' });
  }
  for (const pr of byName(projects, pr => pr.name)) {
    out.push({ key: `PROJECT:${pr.id}`, scope: 'PROJECT', id: pr.id, label: pr.name, group: 'Projects' });
  }
  return out.length ? out : [me];
};

const DAY = 86400000;
/** The same limits the server and the database apply, said before asking. Dates are YYYY-MM-DD. */
export const summaryPeriodError = (from: string, to: string, today: string): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return 'Choose the period.';
  if (from > to) return 'The period must start on or before its end.';
  if (to > today) return 'The period cannot end in the future.';
  if ((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY > 92) return 'A summary covers at most 93 days.';
  return null;
};

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
/** "3 of 4 approved, 1 waiting" - or a dash when there are none, or when reports are not part of the summary (a project's). */
export const summaryReportsText = (r: AiStudioSummaryPerson['reports']): string => {
  if (!r) return '-';
  if (r.submitted === 0) return 'none submitted';
  const parts = [`${r.approved} of ${n(r.submitted, 'report')} approved`];
  if (r.waiting) parts.push(`${r.waiting} waiting`);
  if (r.returned) parts.push(`${r.returned} returned`);
  if (r.rejected) parts.push(`${r.rejected} rejected`);
  return parts.join(', ');
};

import type { BaResearchReport } from '../../shared/contracts';
import { competitorInsights, findingLabel } from './baResearch';

export interface PitchSection { title: string; lines: string[] }
const ORDER = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;

/**
 * The sales pitch, built only from the stored research report: verified facts, the real recommendations as talking points with their discovery questions and demo,
 * and what to confirm. Nothing is claimed about the client that no stored finding backs; "not detected" and "could not verify" are never worded as "does not have".
 */
export function buildPitch(report: BaResearchReport | null): PitchSection[] {
  if (!report) return [];
  const b = report.business;
  const where = [b?.category, b?.city].filter(Boolean).join(', ');
  const verified = report.findings.filter(x => x.state === 'VERIFIED_PRESENT').map(x => `${findingLabel(x.key)}: ${x.detail ?? 'verified'}`);
  const looked = `I looked at the public online presence of ${b?.name ?? 'this business'}${where ? ` (${where})` : ''} before this conversation`;
  const out: PitchSection[] = [{ title: 'Opening', lines: [verified.length ? `${looked}, so I can talk about what I actually saw.` : `${looked}, but I could not confirm much of it, so I would like to check a few things with you first.`] }];

  if (verified.length) out.push({ title: 'What I verified', lines: verified });

  const recs = [...report.recommendations].sort((x, y) => ORDER[x.priority] - ORDER[y.priority]);
  out.push({
    title: 'Where I see opportunities',
    lines: recs.length ? recs.map(r => `${r.serviceName}: ${r.finding} ${r.why} ${r.benefit}`) : ['No Amuwa service is recommended from the verified findings. Start by asking how the business gets and handles enquiries today.']
  });

  // pitched to every client (AIQR always): what the product does, never a claim about the client
  const also = report.suggestions ?? [];
  if (also.length) out.push({ title: 'Also worth offering', lines: also.map(s => s.discoveryQuestion ? [`${s.serviceName}: ${s.why}`, s.benefit].filter(Boolean).join(' ') : `${s.serviceName}: offered to every client; show what it does and ask how they handle it today.`) });

  const insights = competitorInsights(report);
  if (insights.length) out.push({ title: 'Compared with nearby businesses', lines: insights });

  const once = (xs: string[]) => [...new Set(xs.filter(Boolean))];
  const questions = once([...recs.map(r => r.discoveryQuestion), ...also.map(s => s.discoveryQuestion ?? '')]);
  if (questions.length) out.push({ title: 'Questions to ask', lines: questions });
  const demos = once([...recs.map(r => r.demoFeature), ...also.map(s => s.demoFeature ?? '')]);
  if (demos.length) out.push({ title: 'Recommended demo order', lines: demos.map((d, i) => `${i + 1}. ${d}`) });
  if (report.toConfirm.length) out.push({ title: 'Confirm with the client', lines: [`I could not verify these, so I will ask rather than assume: ${report.toConfirm.map(findingLabel).join(', ')}.`] });
  // General preparation, not claims about this client: answers point back to the client's own words and to the official price list, never to invented figures.
  if (recs.length || also.length) out.push({ title: 'Possible objections', lines: [
    '"We already handle this ourselves." Ask how it works today and how much time it takes; show only the part that would save them that time.',
    '"What does it cost?" Quote only from the current Amuwa price list or the quotation; never estimate a price or a result.',
    '"Not now." Agree what they want to see first and a date to talk again.'
  ] });

  out.push({ title: 'Next step', lines: ['Offer a short demo of the points above and agree a day and time.', 'After the call, send a short summary of what was discussed and the agreed date, and log the contact in the CRM.'] });
  return out;
}

/** The pitch as plain text for the editable box and the copy button. */
export const pitchText = (sections: PitchSection[]): string => sections.map(s => `${s.title}\n${s.lines.map(l => `- ${l}`).join('\n')}`).join('\n\n');

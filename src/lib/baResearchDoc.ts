import type { BaResearchReport, ResearchFinding, ResearchFindingKey } from '../../shared/contracts';
import { comparisonTable, competitorInsights, completeness, findingLabel, STATE_TEXT } from './baResearch';

export interface DocSection { heading: string; body: string }
export interface ResearchDoc { title: string; subtitle: string; sections: DocSection[] }

const WEBSITE_KEYS: ResearchFindingKey[] = ['website', 'mobile', 'contact_form', 'booking', 'whatsapp', 'chat', 'ecommerce', 'ads_pixel'];
const line = (f: ResearchFinding) => `- ${findingLabel(f.key)}: ${STATE_TEXT[f.state]}${f.detail ? `. ${f.detail}` : ''}`;
const lines = (fs: ResearchFinding[], empty: string) => (fs.length ? fs.map(line).join('\n') : empty);

/**
 * The research report as plain-text sections the Business Associate edits before downloading it as a PDF ("- " lines become bullets).
 * Built only from the stored report and the lead, with the same wording as the research page: nothing is added that no finding backs.
 */
export function buildResearchDoc(report: BaResearchReport, lead: { name: string; company: string | null; address: string | null; phone: string | null; category: string | null }, researchedAt: string | null, pitch: string | null): ResearchDoc {
  const f = report.findings;
  const pick = (keys: ResearchFindingKey[]) => keys.map(k => f.find(x => x.key === k)).filter((x): x is ResearchFinding => !!x);
  const b = report.business;
  const name = lead.company || lead.name;
  const c = completeness(report);
  const sections: DocSection[] = [];

  sections.push({ heading: 'Business overview', body: [
    `- Business: ${name}`,
    (lead.category || b?.category) && `- Category: ${lead.category || b?.category}`,
    b?.city && `- City: ${b.city}`,
    lead.address && `- Address: ${lead.address}`,
    b?.website && `- Website researched: ${b.website}`,
    b?.mapListing && `- On the free map: ${b.mapListing.address ?? 'listed'}`,
    report.identity && `- Identity: ${report.identity.confidence === 'CONFIRMED' ? 'confirmed' : report.identity.confidence === 'LIKELY' ? 'likely' : 'not confirmed, check before using these findings'}`,
    `- ${c.resolved} of ${c.total} checks reached a result.`
  ].filter(Boolean).join('\n') });
  sections.push({ heading: 'Website', body: lines(pick(WEBSITE_KEYS), 'The website could not be researched.') });
  sections.push({ heading: 'Instagram and social media', body: lines(pick(['instagram', 'social_activity']), 'No Instagram account was found through the website or the map listing. Ask the client for the handle.') });
  sections.push({ heading: 'Google reviews', body: [lines(pick(['google_listing']), ''), report.reviews && `- ${STATE_TEXT[report.reviews.state]}${report.reviews.detail ? `. ${report.reviews.detail}` : ''}`, 'The Google rating and review count are checked by hand on Google.'].filter(Boolean).join('\n') });

  const comp = report.competitors;
  const table = comparisonTable(report);
  sections.push({ heading: 'Competitors', body: !comp ? 'Competitors were not researched.' : [
    `${STATE_TEXT[comp.state]}${comp.detail ? `. ${comp.detail}` : ''}`,
    ...competitorInsights(report).map(i => `- ${i}`),
    ...(table?.rows.filter(r => !r.isClient).map(r => `- ${r.name}: ${table.columns.map((col, i) => `${col.label} ${STATE_TEXT[r.cells[i]].toLowerCase()}`).join(', ')}`) ?? []),
    'Businesses come from free open map data (OpenStreetMap), so the list can be incomplete.'
  ].join('\n') });

  const strengths = f.filter(x => x.state === 'VERIFIED_PRESENT');
  const gaps = f.filter(x => x.state === 'NOT_DETECTED' || x.state === 'NO_VERIFIED_RESULT');
  const unverified = f.filter(x => x.state === 'UNABLE_TO_VERIFY' || x.state === 'ACCESS_RESTRICTED' || x.state === 'REQUIRES_CONFIRMATION');
  sections.push({ heading: 'Digital strengths', body: lines(strengths, 'Nothing was verified as present.') });
  sections.push({ heading: 'Digital gaps (to confirm with the client)', body: lines(gaps, 'Nothing was found missing on the inspected pages.') });
  sections.push({ heading: 'Missing or unverified', body: [lines(unverified, 'Every check reached a result.'), report.toConfirm.length ? `Confirm with the client: ${report.toConfirm.map(findingLabel).join(', ')}.` : ''].filter(Boolean).join('\n') });

  sections.push({ heading: 'Recommended products', body: report.recommendations.length
    ? report.recommendations.map(r => `- ${r.serviceName} (${r.priority === 'HIGH' ? 'high priority' : r.priority === 'MEDIUM' ? 'medium priority' : 'potential opportunity'}): ${r.finding} ${r.why} Ask: ${r.discoveryQuestion}`).join('\n')
    : 'No Amuwa service is recommended from the verified findings.' });
  if (report.suggestions?.length) sections.push({ heading: 'Also worth offering (not based on a finding)', body: report.suggestions.map(s => `- ${s.serviceName}: ${s.why}${s.discoveryQuestion ? ` Ask: ${s.discoveryQuestion}` : ''}`).join('\n') });
  if (pitch?.trim()) sections.push({ heading: 'Sales pitch', body: pitch.trim() });

  const sources = [...new Set([...report.sources.map(s => s.url), ...f.map(x => x.evidenceUrl).filter((u): u is string => !!u)])];
  if (sources.length) sections.push({ heading: 'Research sources', body: sources.map(u => `- ${u}`).join('\n') });

  return { title: `Business Research: ${name}`, subtitle: [b?.city, researchedAt && `Researched ${researchedAt}`].filter(Boolean).join('  |  '), sections };
}

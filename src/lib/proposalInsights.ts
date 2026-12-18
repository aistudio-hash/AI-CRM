import type { BaResearchReport, ProposalInsights } from '../../shared/contracts';

/**
 * The draft insights from the stored research report, for the Business Associate to edit and approve. Only what the research verified (with a
 * source) or what its rules found missing on a page that loaded: "unable to verify" and "to confirm" never become weaknesses, unconfirmed
 * competitors are left out, and nothing is added that the report does not hold.
 */
export function draftInsights(report: BaResearchReport | null | undefined, requirements?: string | null): ProposalInsights {
  // the client's own words (the contact's requirements), one point per line: never invented, never a weakness
  const asked = (requirements ?? '').split(/\n|;/).map(x => x.trim()).filter(Boolean).slice(0, 6).map(x => (x.length > 300 ? `${x.slice(0, 299).trimEnd()}…` : x));
  if (!report) return { overview: '', strengths: [], weaknesses: [], opportunities: [], competitors: [], recommendations: [], requirements: asked };
  const clip = (s: string, n = 300) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  const uniq = (xs: string[]) => [...new Set(xs.map(x => x.trim()).filter(Boolean))].slice(0, 4).map(x => clip(x));
  const point = (p: { title: string; detail: string }) => (p.detail ? `${p.title}: ${p.detail}` : p.title);
  const strengths = (report.summary?.strengths ?? []).filter(p => p.sourceUrl).map(point);
  if (report.reviews?.state === 'VERIFIED_PRESENT' && report.reviews.origin === 'google' && report.reviews.rating) {
    strengths.push(`Rated ${report.reviews.rating} on Google${report.reviews.count ? ` from ${report.reviews.count} reviews` : ''}`);
  }
  // a weakness only where the research checked a page that loaded and did not find the feature (NOT_DETECTED); "unable to verify" never counts
  const verified = report.recommendations.filter(r => report.findings.some(f => f.key === r.findingKey && f.state === 'NOT_DETECTED'));
  const weaknesses = verified.map(r => r.problem || r.finding);
  const recommendations = verified.map(r => `${r.serviceName}: ${r.benefit || r.why}`.trim());
  const opportunities = (report.summary?.opportunities ?? []).filter(p => p.sourceUrl).map(point);
  const competitors = [
    ...(report.competitors?.advantages ?? []).filter(a => a.kind === 'gap').map(a => `${a.competitors.slice(0, 2).join(', ')}: ${a.label}`),
    ...(report.competitors?.items ?? []).filter(c => c.confidence === 'CONFIRMED').map(c => `${c.name}${c.google?.rating ? ` (${c.google.rating} on Google)` : ''} is a nearby competitor`)
  ];
  return { overview: clip(report.summary?.headline || '', 600), strengths: uniq(strengths), weaknesses: uniq(weaknesses), opportunities: uniq(opportunities),
    competitors: uniq(competitors), recommendations: uniq(recommendations), requirements: asked };
}

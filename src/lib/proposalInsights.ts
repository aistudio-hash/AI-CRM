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
  const uniq = (xs: string[]) => [...new Set(xs.map(x => x.trim()).filter(Boolean))].slice(0, 6).map(x => clip(x));
  const point = (p: { title: string; detail: string }) => (p.detail ? `${p.title}: ${p.detail}` : p.title);
  const strengths = (report.summary?.strengths ?? []).filter(p => p.sourceUrl).map(point);
  if (report.reviews?.state === 'VERIFIED_PRESENT' && report.reviews.origin === 'google' && report.reviews.rating) {
    strengths.push(`Rated ${report.reviews.rating} on Google${report.reviews.count ? ` from ${report.reviews.count} reviews` : ''}`);
  }
  // ratings the research read on other listing sites, each with its source page
  for (const r of report.summary?.ratings ?? []) if (r.rating && r.sourceUrl && !/google/i.test(r.site)) strengths.push(`Rated ${r.rating} on ${r.site}${r.reviews ? ` from ${r.reviews} reviews` : ''}`);
  if (report.social?.instagramFollowers) strengths.push(`An active Instagram audience of ${report.social.instagramFollowers.toLocaleString('en-IN')} followers`);
  // a weakness only where the research checked a page that loaded and did not find the feature (NOT_DETECTED); "unable to verify" never counts
  const verified = report.recommendations.filter(r => report.findings.some(f => f.key === r.findingKey && f.state === 'NOT_DETECTED'));
  const weaknesses = verified.map(r => r.problem || r.finding);
  // "Service: what the business needs. How it helps." (the page shows the service as the title)
  const recommendations = verified.map(r => `${r.serviceName}: ${[r.problem || r.finding, r.benefit || r.why].filter(Boolean).join('. ')}`.trim());
  const opportunities = (report.summary?.opportunities ?? []).filter(p => p.sourceUrl).map(point);
  // confirmed nearby competitors only, with what was verified about them; then what they show that the client was checked not to
  const presence = (c: NonNullable<BaResearchReport['competitors']>['items'][number]) => [
    c.google?.rating ? `${c.google.rating} on Google${c.google.reviews ? ` (${c.google.reviews} reviews)` : ''}` : '',
    c.instagram?.followers ? `${c.instagram.followersText || c.instagram.followers.toLocaleString('en-IN')} Instagram followers` : '',
    c.signals?.booking === 'VERIFIED_PRESENT' ? 'online booking' : '',
    c.signals?.whatsapp === 'VERIFIED_PRESENT' ? 'WhatsApp on its website' : '',
    c.website && c.signals?.website === 'VERIFIED_PRESENT' ? 'a working website' : ''
  ].filter(Boolean).join(', ');
  const competitors = [
    ...(report.competitors?.items ?? []).filter(c => c.confidence === 'CONFIRMED').map(c => `${c.name}: ${presence(c) || 'a confirmed nearby competitor'}`),
    ...(report.competitors?.advantages ?? []).filter(a => a.kind === 'gap').map(a => `Opportunity: ${a.competitors.slice(0, 2).join(', ')} ${a.competitors.length > 1 ? 'show' : 'shows'} ${a.label.charAt(0).toLowerCase()}${a.label.slice(1)}${a.serviceName ? `; ${a.serviceName} can close this gap` : ''}`)
  ];
  return { overview: clip(report.summary?.headline || '', 600), strengths: uniq(strengths), weaknesses: uniq(weaknesses), opportunities: uniq(opportunities),
    competitors: uniq(competitors), recommendations: uniq(recommendations), requirements: asked };
}

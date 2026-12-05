import type { DpCheck, DpStatus } from '../../shared/contracts';

/** Wording for a finding. "Not found on the home page" is never "does not have": we only looked at one page. */
export const STATUS_TEXT: Record<DpStatus, string> = {
  FOUND: 'Found',
  NOT_FOUND: 'Not found on the home page',
  UNKNOWN: 'Unknown'
};

/** The badge text of one check: site files (robots.txt, sitemap.xml) are looked for at their usual address, not on the home page. */
export const statusText = (c: Pick<DpCheck, 'status' | 'group'>): string =>
  c.status === 'NOT_FOUND' && c.group === 'FILES' ? 'Not found at the usual address' : STATUS_TEXT[c.status];

const GAPS: Record<string, string> = {
  viewport: 'No mobile viewport tag found on the home page.',
  contact_form: 'No contact form found on the home page.',
  whatsapp: 'No WhatsApp link found on the home page.',
  chat_widget: 'No chat widget found on the home page.',
  booking: 'No appointment booking tool found on the home page.',
  online_shop: 'No online shop or payment tool found on the home page.',
  meta_description: 'No meta description found on the home page.',
  structured_data: 'No structured data (JSON-LD) found on the home page.',
  sitemap_xml: 'No sitemap.xml found at the usual address.'
};

/** Sales talking points taken only from checks that were completed and found nothing (UNKNOWN produces nothing). */
export function observedGaps(checks: DpCheck[]): string[] {
  return checks.filter(c => c.status === 'NOT_FOUND' && GAPS[c.key]).map(c => GAPS[c.key]);
}

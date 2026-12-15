import type { TelecallerLead } from '../../../shared/contracts';

/**
 * The one thing a Telecaller should do next with a lead, shown on the phone card of My leads (the BA's version is
 * business-associate/nextStep.ts). Read only from fields the list already has; null when nothing is left to do.
 */
export function leadNextStep(l: Pick<TelecallerLead, 'converted' | 'callStatus' | 'followUpDate'>, today: string): string | null {
  if (l.converted) return null; // with the Business Associate: Appointo shows the rest
  if (l.callStatus === 'NOT_INTERESTED' || l.callStatus === 'COMPLETED') return null;
  if (l.followUpDate && l.followUpDate.slice(0, 10) <= today) {
    const [y, m, d] = l.followUpDate.slice(0, 10).split('-').map(Number);
    return `Follow up (due ${new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })})`;
  }
  if (!l.callStatus || l.callStatus === 'PENDING') return 'Call the client';
  if (l.callStatus === 'INTERESTED') return 'Request a demo';
  return null;
}

import { partnerRequestSchema } from '../../shared/validation.js';
import { automationSettings, liveChannels, senderSettings } from '../automations/config.js';
import { careerMailHeldBack, greeting } from '../automations/careerDispatcher.js';
import { sendEmail } from '../automations/providers.js';
import { getServiceClient } from '../db/supabase.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { isStaging } from '../security/stagingGuard.js';

/** Saves one business partner request from the careers website. The database checks it again, keeps one open request per number and tells HR. */
export async function submitPartnerRequest(body: unknown): Promise<{ id: string; created: boolean; name: string; email: string | null }> {
  const input = parse(partnerRequestSchema, body);
  const { data, error } = await getServiceClient().rpc('partner_request_submit', { p_data: input });
  if (error) {
    if (error.code === 'PGRST202') throw new AppError('SERVICE_UNAVAILABLE', 'Partner requests are not open here yet. Please call us instead.');
    const refused = /^VALIDATION_ERROR: (.+)/.exec(error.message);
    if (refused) throw new AppError('VALIDATION_ERROR', refused[1]);
    console.error(JSON.stringify({ level: 'error', msg: 'partner request not saved', code: error.code }));
    throw new AppError('INTERNAL', 'Your request could not be saved. Please try again.');
  }
  const saved = data as { id: string; created: boolean };
  return { ...saved, name: input.name, email: input.email ?? null };
}

/** The words of the confirmation. It promises only what happens: a person calls back. No income, fee or terms (the company explains those on the call). */
export function partnerRequestMail(name: string) {
  const lines = [greeting(name).replace('Dear candidate,', 'Hello,'), 'Thank you for asking to work with Amuwa as a business partner. We have received your request.',
    'What happens next: our team will call you on the mobile number you gave. They will explain how it works, how you earn and any cost to join, so you can decide with all the facts.',
    'If you did not send this request, you can ignore this e-mail.'];
  const sign = ['Regards,', 'Amuwa Corporation'];
  const auto = 'This e-mail was sent automatically about your partner request to Amuwa Corporation.';
  // nothing typed by the visitor is in here except a first name that is plain letters (greeting), so there is nothing to escape
  return {
    subject: 'We have received your partner request – Amuwa Corporation',
    text: [...lines, sign.join('\n'), auto].join('\n\n'),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2a44;max-width:560px">${lines.map(l => `<p>${l}</p>`).join('')}<p>${sign.join('<br>')}</p><p style="color:#667085;font-size:13px">${auto}</p></div>`
  };
}

/**
 * Sends the confirmation right after the request is saved. Best effort and never throws: HR already has the request and calls either way.
 * Follows the candidate e-mails' switch (CAREER_EMAIL_MODE=live) and their hold while a testers' list is set on the live CRM.
 * shortcut: a failed send is not retried, add a queue if partners report missing confirmations
 */
export async function partnerRequestMailQuietly(r: { id: string; created: boolean; name: string; email: string | null }): Promise<void> {
  try {
    if (!r.created || !r.email || process.env.CAREER_EMAIL_MODE !== 'live') return;
    const s = senderSettings('careers', automationSettings());
    if (!liveChannels(s).includes('EMAIL') || careerMailHeldBack(!!s.testRecipients, isStaging())) return;
    const out = await sendEmail({ ...s, mode: 'live', email: { ...s.email, cc: [], bcc: [] } }, { email: r.email, name: 'Partner' }, partnerRequestMail(r.name), undefined,
      { category: 'RECRUITMENT', application: 'CANDIDATE_PORTAL', template: 'partner-request-received', idempotencyKey: `partner-request:${r.id}` });
    if (!out.ok) console.error(JSON.stringify({ level: 'error', msg: 'partner confirmation not sent', request: r.id, category: out.errorCategory }));
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'partner confirmation failed', request: r.id, error: (e as Error)?.name }));
  }
}

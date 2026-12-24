import { partnerRequestSchema } from '../../shared/validation.js';
import { automationSettings, liveChannels, senderSettings } from '../automations/config.js';
import { careerMailHeldBack, careersReplyTo, greeting, noReplyNote } from '../automations/careerDispatcher.js';
import { sendEmail } from '../automations/providers.js';
import { getServiceClient } from '../db/supabase.js';
import { AppError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { isStaging } from '../security/stagingGuard.js';

/** Saves one business partner request from the careers website. The database checks it again, keeps one open request per number and tells HR. */
export async function submitPartnerRequest(body: unknown): Promise<{ id: string; created: boolean; name: string; email: string | null; mobile: string }> {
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
  return { ...saved, name: input.name, email: input.email ?? null, mobile: input.mobile };
}

export type PartnerMailStep = 'RECEIVED' | 'CALLED' | 'AGREED' | 'CLOSED';
/** What the partner is told at each step. Only what happens: no income, fee or terms (the company explains those in person), and never HR's note. */
const STEPS: Record<PartnerMailStep, { subject: string; lines: string[] }> = {
  RECEIVED: {
    subject: 'Thank you for your enquiry', lines: ['Thank you for your enquiry about working with Amuwa as a business partner. We have received your request.',
      'What happens next: our team will call you on the mobile number you gave. They will explain how it works, how you earn and any cost to join, so you can decide with all the facts.',
      'If you did not send this request, you can ignore this e-mail.']
  },
  CALLED: {
    subject: 'Thank you for speaking with us', lines: ['Thank you for speaking with our team about working with Amuwa as a business partner.',
      'Please take your time to think it over. If something is not clear, ask us before you decide.', 'We will e-mail you when there is an update on your request.']
  },
  AGREED: {
    subject: 'Welcome as an Amuwa business partner', lines: ['Good news: we have agreed to work together, and we are glad to have you with us.',
      'What happens next: our team will contact you with the next steps and the details you agreed on the call.']
  },
  CLOSED: {
    subject: 'An update on your partner request', lines: ['Thank you for your interest in working with Amuwa as a business partner.',
      'We are not going ahead with your request at this time. You are welcome to send us a new request in the future.', 'We wish you every success.']
  }
};
export function partnerRequestMail(name: string, step: PartnerMailStep = 'RECEIVED') {
  const lines = [greeting(name).replace('Dear candidate,', 'Hello,'), ...STEPS[step].lines];
  const sign = ['Regards,', 'Amuwa Corporation'];
  const auto = 'This e-mail was sent automatically about your partner request to Amuwa Corporation.';
  const note = noReplyNote();
  // nothing typed by the visitor is in here except a first name that is plain letters (greeting), so there is nothing to escape
  return {
    subject: `${STEPS[step].subject} – Amuwa Corporation`,
    text: [...lines, sign.join('\n'), `${auto} ${note.text}`].join('\n\n'),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2a44;max-width:560px">${lines.map(l => `<p>${l}</p>`).join('')}<p>${sign.join('<br>')}</p><p style="color:#667085;font-size:13px">${auto} ${note.html}</p></div>`
  };
}

/**
 * Sends one step's e-mail right after it is saved. Best effort and never throws: the request and its status are saved either way. Each step goes out
 * at most once per request (the idempotency key), so moving a status back and forth does not repeat it.
 * Follows the candidate e-mails' switch (CAREER_EMAIL_MODE=live) and their hold while a testers' list is set on the live CRM.
 * shortcut: a failed send is not retried, add a queue if partners report missing e-mails
 */
export async function partnerRequestMailQuietly(r: { id: string; name: string; email: string | null }, step: PartnerMailStep): Promise<void> {
  try {
    if (!r.email || process.env.CAREER_EMAIL_MODE !== 'live') return;
    const s = senderSettings('careers', automationSettings());
    if (!liveChannels(s).includes('EMAIL') || careerMailHeldBack(!!s.testRecipients, isStaging())) return;
    const out = await sendEmail({ ...s, mode: 'live', email: { ...s.email, cc: [], bcc: [], replyTo: careersReplyTo(s) } }, { email: r.email, name: 'Partner' }, partnerRequestMail(r.name, step), undefined,
      { category: 'RECRUITMENT', application: 'CANDIDATE_PORTAL', template: `partner-request-${step.toLowerCase()}`, idempotencyKey: `partner-request:${r.id}:${step}` });
    if (!out.ok) console.error(JSON.stringify({ level: 'error', msg: 'partner e-mail not sent', request: r.id, step, category: out.errorCategory }));
  } catch (e) {
    console.error(JSON.stringify({ level: 'error', msg: 'partner e-mail failed', request: r.id, step, error: (e as Error)?.name }));
  }
}

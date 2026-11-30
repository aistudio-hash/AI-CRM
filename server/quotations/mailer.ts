import { COMPANY, automationSettings, clientEmailSettings, type AutomationSettings } from '../automations/config.js';
import { sendEmail, type MailAttachment } from '../automations/providers.js';
import type { RenderedEmail } from '../automations/templates.js';
import { COMPANY_DETAILS } from '../invoices/pdf.js';
import { safeDisplayName, sendBlocker } from '../invoices/mailer.js';

/**
 * E-mailing a quotation PDF to the client through the CRM's mail setup (the same rules as invoices: live mode, a provider, test recipients).
 * The outcome is exactly one of SENT (the mail server accepted it), NOT_SENT (nothing was sent, on purpose or for a setup reason) or FAILED.
 * Only SENT marks the quotation as sent.
 */
export type QuotationMailOutcome = { outcome: 'SENT' | 'NOT_SENT' | 'FAILED'; detail: string; messageId: string | null; to: string | null };

export interface QuotationMailInput {
  to: string | null;
  contactName?: string | null;
  number: string;
  revision: number;
  total: string;
  validUntil: string | null;
  senderName: string | null;
  pdf: Uint8Array;
  customerId?: string | null;
}

export const quotationFileName = (number: string, revision: number) => `${number}-r${revision}.pdf`;

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderQuotationEmail(i: Omit<QuotationMailInput, 'pdf' | 'to'>): RenderedEmail {
  const who = safeDisplayName(i.contactName) ?? 'Sir / Madam';
  const by = safeDisplayName(i.senderName);
  const subject = `Quotation ${i.number} from ${COMPANY_DETAILS.name}`;
  const valid = i.validUntil ? ` It is valid until ${i.validUntil}.` : '';
  const html =
    '<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#222">' +
    `<p>Dear ${esc(who)},</p>` +
    `<p>Thank you for your interest. Please find our quotation <b>${esc(i.number)}</b> for <b>${esc(i.total)}</b> attached to this e-mail as a PDF.${esc(valid)}</p>` +
    `<p>Reply to this e-mail or call us if you have any question or would like to go ahead.</p>` +
    `<p>For any question write to <a href="mailto:${COMPANY_DETAILS.email}">${COMPANY_DETAILS.email}</a> or call ${COMPANY_DETAILS.phones[0]} (toll free ${COMPANY_DETAILS.tollFree}).</p>` +
    `<p>Regards,<br>${by ? `${esc(by)}<br>` : ''}${esc(COMPANY_DETAILS.name)}<br><span style="color:#666">${esc(COMPANY_DETAILS.tagline)}</span></p></div>`;
  const text =
    `Dear ${who},\n\nThank you for your interest. Please find our quotation ${i.number} for ${i.total} attached to this e-mail as a PDF.${valid}\n\n` +
    `Reply to this e-mail or call us if you have any question or would like to go ahead.\n\n` +
    `For any question write to ${COMPANY_DETAILS.email} or call ${COMPANY_DETAILS.phones[0]} (toll free ${COMPANY_DETAILS.tollFree}).\n\n` +
    `Regards,\n${by ? `${by}\n` : ''}${COMPANY_DETAILS.name}\n${COMPANY_DETAILS.tagline}\n`;
  return { subject, html, text };
}

export async function sendQuotationEmail(i: QuotationMailInput, settings: AutomationSettings = clientEmailSettings(automationSettings())): Promise<QuotationMailOutcome> {
  const to = (i.to || '').trim().toLowerCase() || null;
  const blocked = sendBlocker(settings, to);
  if (blocked) return { outcome: 'NOT_SENT', detail: blocked.replace('The customer has', 'The client has'), messageId: null, to };
  const mail = renderQuotationEmail(i);
  const attachment: MailAttachment = { filename: quotationFileName(i.number, i.revision), content: i.pdf, contentType: 'application/pdf' };
  try {
    const name = safeDisplayName(i.contactName);
    const r = await sendEmail(settings, { email: to!, name: name ?? '', display: !!name }, mail, [attachment],
      { category: 'SALES', application: 'CRM', priority: 'HIGH', template: 'quotation', ...(i.customerId ? { context: { customerId: i.customerId } } : {}) });
    if (r.ok) return { outcome: 'SENT', detail: `Sent from ${settings.email.fromEmail || COMPANY.teamEmail}`, messageId: r.ref, to };
    return { outcome: 'FAILED', detail: r.detail, messageId: null, to };
  } catch (e) {
    return { outcome: 'FAILED', detail: `Unexpected error: ${(e as Error)?.message ?? 'unknown'}`.slice(0, 300), messageId: null, to };
  }
}

import type { PublicNegotiation, PublicProposal, PublicProposalAnswer, PublicProposalExpired } from '../../shared/contracts.js';
import { proposalMessageSchema, proposalRespondSchema, proposalTokenSchema } from '../../shared/validation.js';
import { getServiceClient } from '../db/supabase.js';
import { AppError, fromDatabaseError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { shownBrands } from './brands.js';
import { industryTheme } from './theme.js';

/**
 * The client's proposal page (/proposal/<token>): no CRM login. Every call goes through the server with the service role after the API's
 * per-address rate limit (the database functions are not open to the public). The database returns the published snapshot only: approved
 * insights, the selected packages and the authoritative totals, never internal notes, call history, approvals or other clients' data.
 */
async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getServiceClient().rpc(fn, args);
  if (error) throw fromDatabaseError(error);
  return data as T;
}

export async function viewProposal(token: string, count = true): Promise<PublicProposal | PublicProposalExpired> {
  const v = await rpc<PublicProposal | PublicProposalExpired>('proposal_public_view', { p_token: parse(proposalTokenSchema, token), p_count: count });
  // the look follows the business category (industryTheme), also for versions published with an older or default preset
  const theme = industryTheme(v.theme, v.business);
  if ('expired' in v && v.expired) return { ...v, theme };
  const db = getServiceClient();
  const [brands, logo] = await Promise.all([shownBrands(db, theme.preset, v.business?.name), db.rpc('proposal_public_client_logo', { p_token: token })]);
  // no logo (also on a database without the column yet) simply leaves the initials
  return { ...v, theme, brands, clientLogo: logo.error ? null : (logo.data as string | null) };
}

export async function answerProposal(token: string, body: unknown): Promise<PublicProposalAnswer> {
  const t = parse(proposalTokenSchema, token);
  const a = parse(proposalRespondSchema, body);
  if (a.website) throw new AppError('VALIDATION_ERROR', 'Your answer could not be sent.'); // honeypot
  const base = { p_token: t, p_version: a.version, p_kind: a.kind, p_name: a.name ?? null, p_note: a.note ?? null };
  // every answer goes through proposal_public_answer: it applies the live offer or the agreed price and keeps the negotiation. On a database without
  // it (before 20270528000100) a plain answer still works
  try {
    return await rpc('proposal_public_answer', { ...base, p_addons: a.addons ?? [], p_expected: a.expectedPrice ?? null });
  } catch (e) {
    if (e instanceof AppError && e.code === 'SERVICE_UNAVAILABLE' && !a.addons?.length && a.expectedPrice === undefined) return rpc('proposal_public_respond', base);
    throw e;
  }
}

/** The client writes inside a negotiation they started (20270607000200). */
export async function messageProposal(token: string, body: unknown): Promise<PublicNegotiation> {
  const t = parse(proposalTokenSchema, token);
  const m = parse(proposalMessageSchema, body);
  if (m.website) throw new AppError('VALIDATION_ERROR', 'Your message could not be sent.'); // honeypot
  return rpc('proposal_public_message', { p_token: t, p_message: m.message });
}

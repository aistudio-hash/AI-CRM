import type { PublicProposal, PublicProposalAnswer, PublicProposalExpired } from '../../shared/contracts.js';
import { proposalRespondSchema, proposalTokenSchema } from '../../shared/validation.js';
import { getServiceClient } from '../db/supabase.js';
import { AppError, fromDatabaseError } from '../http/errors.js';
import { parse } from '../http/validate.js';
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
  return { ...v, theme: industryTheme(v.theme, v.business) };
}

export async function answerProposal(token: string, body: unknown): Promise<PublicProposalAnswer> {
  const t = parse(proposalTokenSchema, token);
  const a = parse(proposalRespondSchema, body);
  if (a.website) throw new AppError('VALIDATION_ERROR', 'Your answer could not be sent.'); // honeypot
  const base = { p_token: t, p_version: a.version, p_kind: a.kind, p_name: a.name ?? null, p_note: a.note ?? null };
  // extra services and an expected price need migration 20270528000100; a plain answer keeps working without it
  if (!a.addons?.length && a.expectedPrice === undefined) return rpc('proposal_public_respond', base);
  return rpc('proposal_public_answer', { ...base, p_addons: a.addons ?? [], p_expected: a.expectedPrice ?? null });
}

/**
 * The staging guard (docs/TESTING_ENVIRONMENT.md). On the test environment (CRM_ENVIRONMENT=staging):
 *  - an e-mail reaches its recipient only when they are on AUTOMATION_TEST_RECIPIENTS; any other e-mail is redirected to the shared test
 *    inbox STAGING_CATCH_ALL_EMAIL, with the original recipient in the subject, or not sent when there is no test inbox;
 *  - a WhatsApp message or a call reaches only a number on the list;
 *  - the CRM refuses to run when it is pointed at the production database (PRODUCTION_SUPABASE_HOST).
 * Outside staging every function here lets everything through, so production behaves exactly as before.
 * It fails closed: an empty list sends nothing to any phone.
 */

type Env = Record<string, string | undefined>;

export const STAGING_NOT_RECIPIENT = 'Staging: not a test recipient';
export const PRODUCTION_DATABASE_REFUSAL = 'Staging is pointed at the production database';

export type EmailDecision = { action: 'SEND' } | { action: 'REDIRECT'; to: string; subject: string } | { action: 'BLOCK'; detail: string };
export type PhoneDecision = { allowed: true } | { allowed: false; detail: string };

const envOf = (env?: Env): Env => env ?? (process.env as Env);

/** Spaces and capitals still count: a typo must never switch the guard off. */
export function isStaging(env?: Env): boolean {
  return (envOf(env).CRM_ENVIRONMENT ?? '').trim().toLowerCase() === 'staging';
}

const tenDigits = (phone: unknown) => String(phone ?? '').replace(/\D/g, '').slice(-10);

export function guardEmail(to: string, subject: string, tests: { emails: Set<string> } | null, env?: Env): EmailDecision {
  const e = envOf(env);
  if (!isStaging(e)) return { action: 'SEND' };
  const address = String(to ?? '').trim().toLowerCase();
  if (address && tests?.emails.has(address)) return { action: 'SEND' };
  const catchAll = (e.STAGING_CATCH_ALL_EMAIL ?? '').trim();
  if (!catchAll) return { action: 'BLOCK', detail: STAGING_NOT_RECIPIENT };
  return { action: 'REDIRECT', to: catchAll, subject: `[TEST → ${address}] ${subject}` };
}

export function guardPhone(phone: unknown, tests: { phones: Set<string> } | null, env?: Env): PhoneDecision {
  if (!isStaging(envOf(env))) return { allowed: true };
  const n = tenDigits(phone);
  if (n.length === 10 && tests?.phones.has(n)) return { allowed: true };
  return { allowed: false, detail: STAGING_NOT_RECIPIENT };
}

const hostOf = (url: string | undefined) => {
  try { return new URL((url ?? '').trim()).hostname.toLowerCase(); } catch { return ''; }
};

/** The 503 message when staging is pointed at the production database, otherwise null. */
export function productionDatabaseRefusal(env?: Env): string | null {
  const e = envOf(env);
  if (!isStaging(e)) return null;
  const production = (e.PRODUCTION_SUPABASE_HOST ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!production) return null;
  const hosts = [hostOf(e.SUPABASE_URL), hostOf(e.VITE_SUPABASE_URL)];
  return hosts.includes(production) ? PRODUCTION_DATABASE_REFUSAL : null;
}

/** Several numbers for one message (a contact phone and a WhatsApp number): every number given must be listed. */
export function guardPhones(phones: unknown[], tests: { phones: Set<string> } | null, env?: Env): PhoneDecision {
  if (!isStaging(envOf(env))) return { allowed: true };
  const given = phones.filter(p => tenDigits(p).length > 0);
  if (!given.length) return { allowed: false, detail: STAGING_NOT_RECIPIENT };
  for (const p of given) { const d = guardPhone(p, tests, env); if (!d.allowed) return d; }
  return { allowed: true };
}

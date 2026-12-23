/**
 * The staging guard (docs/TESTING_ENVIRONMENT.md). On the test environment (CRM_ENVIRONMENT=staging):
 *  - an e-mail reaches its recipient only when they are on AUTOMATION_TEST_RECIPIENTS; any other e-mail is redirected to the shared test
 *    inbox STAGING_CATCH_ALL_EMAIL, with the original recipient in the subject, or not sent when there is no test inbox;
 *  - a WhatsApp message or a call reaches only a number on the list (unless the owner opens WhatsApp with STAGING_WHATSAPP_OPEN=true: below);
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

/** The owner's opt-in (STAGING_WHATSAPP_OPEN=true on the test Worker): the test site sends WhatsApp messages to any valid 10-digit mobile number, not
 *  only to the testers. OFF unless set to exactly "true" (never fail open on a typo), and only on staging. It opens WhatsApp ONLY: AI calls, the Google
 *  Sheet automations and e-mail keep their own tester rules. With test data this can message real customers: use it deliberately. */
export function whatsappOpen(env?: Env): boolean {
  const e = envOf(env);
  return isStaging(e) && (e.STAGING_WHATSAPP_OPEN ?? '').trim().toLowerCase() === 'true';
}

/** A WhatsApp number (guardPhone is used by the WhatsApp senders only). */
export function guardPhone(phone: unknown, tests: { phones: Set<string> } | null, env?: Env): PhoneDecision {
  if (!isStaging(envOf(env))) return { allowed: true };
  const n = tenDigits(phone);
  if (n.length === 10 && tests?.phones.has(n)) return { allowed: true };
  if (n.length === 10 && whatsappOpen(env)) return { allowed: true };
  return { allowed: false, detail: STAGING_NOT_RECIPIENT };
}

/** The old per-feature test mode for a WhatsApp number ("only the test recipients"): true when the sender should skip this number itself. On staging
 *  never: guardPhone decides there (testers only, or any number when WhatsApp is open). */
export function skipNonTesterPhone(tests: { phones: Set<string> } | null, phone: unknown, env?: Env): boolean {
  if (!tests || isStaging(envOf(env))) return false;
  return !tests.phones.has(tenDigits(phone));
}

/** WhatsApp message to the numbers of a customer (the onboarding webhook): every number given must be listed, or WhatsApp must be open. */
export function guardWhatsAppPhones(phones: unknown[], tests: { phones: Set<string> } | null, env?: Env): PhoneDecision {
  return guardPhones(phones, tests, env, true);
}

const hostOf = (url: string | undefined) => {
  try { return new URL((url ?? '').trim()).hostname.toLowerCase(); } catch { return ''; }
};

/** The 503 message when staging is pointed at the production database, otherwise null. */
export function productionDatabaseRefusal(env?: Env): string | null {
  const e = envOf(env);
  if (!isStaging(e)) return null;
  const production = (e.PRODUCTION_SUPABASE_HOST ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '');
  if (!production) return null;
  const hosts = [hostOf(e.SUPABASE_URL), hostOf(e.VITE_SUPABASE_URL)];
  return hosts.includes(production) ? PRODUCTION_DATABASE_REFUSAL : null;
}

/** Several numbers for one message (a contact phone and a WhatsApp number): every number given must be listed. */
export function guardPhones(phones: unknown[], tests: { phones: Set<string> } | null, env?: Env, whatsapp = false): PhoneDecision {
  if (!isStaging(envOf(env))) return { allowed: true };
  const given = phones.filter(p => tenDigits(p).length > 0);
  if (!given.length) return { allowed: false, detail: STAGING_NOT_RECIPIENT };
  // a call or a sheet is checked against the tester list only (WhatsApp being open does not open them)
  for (const p of given) {
    const n = tenDigits(p);
    const ok = n.length === 10 && (!!tests?.phones.has(n) || (whatsapp && whatsappOpen(env)));
    if (!ok) return { allowed: false, detail: STAGING_NOT_RECIPIENT };
  }
  return { allowed: true };
}

const LIVE_CRM_HOST = 'crm.amuwacorporation.com';

/** Everything staging needs before it may run, as the 503 message (or null). Checked on every request, the scheduled run and the webhooks:
 *  without PRODUCTION_SUPABASE_HOST it cannot tell whether it is on the production database, and without its own APP_URL every link in its
 *  e-mails would open the live CRM. */
export function stagingMisconfiguration(env?: Env): string | null {
  const e = envOf(env);
  if (!isStaging(e)) return null;
  if (!(e.PRODUCTION_SUPABASE_HOST ?? '').trim()) return 'Staging needs PRODUCTION_SUPABASE_HOST (the production project\'s host) so it can refuse it';
  const db = productionDatabaseRefusal(e);
  if (db) return db;
  const app = hostOf(e.APP_URL);
  if (!app || app === LIVE_CRM_HOST) return 'Staging needs APP_URL set to the test site\'s own address (links in its e-mails would open the live CRM)';
  return null;
}

/** The old per-feature test mode ("only the test recipients get e-mails"): true when a feature should skip this address itself. On staging
 *  never: every e-mail goes on to sendEmail, which delivers it to a tester or redirects it to the shared test inbox. */
export function skipNonTester(tests: { emails: Set<string> } | null, address: string, env?: Env): boolean {
  if (!tests || isStaging(envOf(env))) return false;
  return !tests.emails.has(String(address ?? '').trim().toLowerCase());
}

/** The e-mail queues' database filter (p_only_recipients) in the old test mode; null on staging, where sendEmail decides. */
export function onlyTestRecipients(s: { mode: string; testRecipients: { emails: Set<string> } | null }, env?: Env): string[] | null {
  if (isStaging(envOf(env)) || s.mode !== 'live' || !s.testRecipients) return null;
  return [...s.testRecipients.emails];
}

/** On staging, the copies (CC / BCC) of an e-mail: testers only. Outside staging unchanged. */
export function stagingCopies(list: string[], tests: { emails: Set<string> } | null, env?: Env): string[] {
  if (!isStaging(envOf(env))) return list;
  return list.filter(a => !!tests?.emails.has(String(a ?? '').trim().toLowerCase()));
}

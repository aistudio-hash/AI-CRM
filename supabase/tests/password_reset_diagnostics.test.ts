/**
 * "Forgot password?" failures are diagnosable and never silent (no database, no network): the step, the Supabase host and the likely cause
 * go to the server log (never the e-mail address, the key or the link); a lookup that cannot reach / use Supabase answers a clear 503 (the same
 * for every address); once the account exists the caller still gets the neutral answer, but the failure is logged and recorded.
 */
import { resetFailureDetail } from '../../server/repositories/AuthAdminRepository.js';
import { staffForgotPassword } from '../../server/services/StaffPasswordService.js';
import { AppError } from '../../server/http/errors.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log('ok -', name);
};

process.env.SUPABASE_URL = 'https://supabase.example.org/rest/v1';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-must-never-be-logged';

// ---- the diagnostic detail ----
const d401 = resetFailureDetail('lookup_staff', { message: 'JWSError JWSInvalidSignature', code: 'PGRST301' }, 401);
check(d401.supabaseHost === 'supabase.example.org' && d401.status === 401 && /SUPABASE_SERVICE_ROLE_KEY/.test(String(d401.hint)), 'a refused key says which variable to check', d401);
check(/migrations|schema/.test(String(resetFailureDetail('lookup_staff', { message: 'Could not find the function public.staff_login_for_reset', code: 'PGRST202' }, 404).hint)), 'a missing function says to run the migrations / reload the schema');
check(/reach SUPABASE_URL/.test(String(resetFailureDetail('lookup_staff', { message: 'TypeError: fetch failed' }, 0).hint)), 'an unreachable host says so');
check(/grants/.test(String(resetFailureDetail('lookup_staff', { message: 'permission denied for function', code: '42501' }, 403).hint)) || /key/.test(String(resetFailureDetail('lookup_staff', { message: 'permission denied for function', code: '42501' }, 403).hint)), 'a permission error is named');
const text = JSON.stringify([d401, resetFailureDetail('generate_link', { message: 'x'.repeat(1000) }, 500)]);
check(!text.includes('service-key-must-never-be-logged') && !text.includes('/rest/v1') && text.length < 1500, 'no key, no path, and the message is cut short');

// ---- the flow ----
const logged: unknown[][] = [];
const origError = console.error, origWarn = console.warn;
console.error = (...a: unknown[]) => { logged.push(a); };
console.warn = (...a: unknown[]) => { logged.push(a); };
const outcome = async (fn: () => Promise<unknown>) => { try { await fn(); return 'ok'; } catch (e) { return e instanceof AppError ? `${e.code}:${e.message}` : 'ERR'; } };
const deps = (o: Partial<{ lookup: () => Promise<{ id: string; email: string; name: string } | null>; link: () => Promise<string> }>) => ({
  lookup: o.lookup ?? (async () => ({ id: 'u1', email: 'person@example.com', name: 'Person' })),
  link: o.link ?? (async () => 'https://crm.example.test/set-password?token_hash=abc')
});

// a lookup Supabase cannot answer: a clear 503, not a bare 500 (this runs before the account is known, so it is the same for every address)
const down = await outcome(() => staffForgotPassword({ email: 'person@example.com' }, deps({ lookup: async () => { throw new AppError('SERVICE_UNAVAILABLE', 'Password reset is temporarily unavailable. Please try again in a few minutes or contact your administrator.'); } })));
check(down.startsWith('SERVICE_UNAVAILABLE:Password reset is temporarily unavailable'), 'lookup failure: a clear, sanitized 503', down);

// no account: the neutral answer, no link made
let linkCalls = 0;
check(await outcome(() => staffForgotPassword({ email: 'nobody@example.com' }, deps({ lookup: async () => null, link: async () => { linkCalls++; return 'x'; } }))) === 'ok' && linkCalls === 0, 'unknown address: the neutral answer and no link is made');

// account found, e-mail not live (the Worker variables were not carried over): neutral answer, but logged as an error with the cause
delete process.env.AUTOMATION_MODE;
logged.length = 0;
check(await outcome(() => staffForgotPassword({ email: 'person@example.com' }, deps({ link: async () => { linkCalls++; return 'x'; } }))) === 'ok' && linkCalls === 0, 'account found, e-mail not live: neutral answer, no link made');
check(logged.some(l => /no e-mail was sent/.test(String(l[0])) && (l[1] as { step?: string })?.step === 'email_not_live' && /AUTOMATION_MODE=live/.test(String((l[1] as { hint?: string }).hint))), 'e-mail not live: logged as an error that names AUTOMATION_MODE', logged);

// account found, live, but the link cannot be made: neutral answer, logged with the step
process.env.AUTOMATION_MODE = 'live';
process.env.EMAIL_PROVIDER = 'resend';
process.env.EMAIL_API_KEY = 're_test_key_never_logged';
process.env.EMAIL_FROM = 'CRM <noreply@example.com>';
logged.length = 0;
const failing = await outcome(() => staffForgotPassword({ email: 'person@example.com' }, deps({ link: async () => { throw new AppError('INTERNAL', 'Could not make the set-password link.'); } })));
const flat = JSON.stringify(logged);
check(failing === 'ok' && logged.some(l => (l[1] as { step?: string })?.step === 'make_link_or_send' || (l[1] as { step?: string })?.step === 'email_not_live'), 'link failure: neutral answer and the step is logged', logged);
check(!flat.includes('person@example.com') && !flat.includes('re_test_key_never_logged') && !flat.includes('token_hash'), 'the log never holds the address, a key or a link');

console.error = origError; console.warn = origWarn;
console.log(`\nALL ${passed} PASSWORD RESET DIAGNOSTIC CHECKS PASSED`);

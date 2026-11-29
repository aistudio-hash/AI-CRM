/**
 * Support and custom incentives, browser side (src/lib/income.ts): the claim note check the form shows before anything is sent, and the
 * labels the Income and Incentive setup pages use for the new custom kind. The calls themselves are checked by ui_incentive_claims.
 */
import { claimNoteError, EVENT_LABEL, FUNCTION_LABEL } from '../../src/lib/income';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exit(1); }
  passed++; console.log('ok -', name);
};

check(claimNoteError('') === 'Describe what you did.', 'an empty note is refused');
check(claimNoteError('   ok ') === 'Describe what you did.', 'a note of fewer than 5 characters is refused');
check(claimNoteError('x'.repeat(2001)) === 'Keep it under 2000 characters.', 'a note over 2000 characters is refused');
check(claimNoteError('x'.repeat(2000)) === null, '2000 characters are fine');
check(claimNoteError('Closed upsell for Sharma Traders') === null, 'a real note passes');
check(EVENT_LABEL.CUSTOM === 'Custom (MD-defined)', 'the custom kind has its label');
check(FUNCTION_LABEL.SALES === 'Sales' && FUNCTION_LABEL.SUPPORT === 'Support', 'the two sides have their labels');
console.log(`=== INCENTIVE CLAIMS CLIENT CHECKS PASSED (${passed}) ===`);

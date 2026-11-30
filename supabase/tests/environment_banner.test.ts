/**
 * The staging build shows a "TEST ENVIRONMENT" strip on every page (docs/TESTING_ENVIRONMENT.md); production builds never do.
 */
import { environmentBannerText } from '../../src/components/common/EnvironmentBanner.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const TEXT = 'TEST ENVIRONMENT — made-up data; messages go to the test inbox';
check(environmentBannerText('staging') === TEXT, 'staging: the banner text');
check(environmentBannerText(' Staging ') === TEXT, 'staging with spaces or capitals: still shown');
for (const v of ['production', '', undefined]) check(environmentBannerText(v) === null, `"${v}": no banner`);
console.log(`=== ${passed} ENVIRONMENT BANNER CHECKS PASSED ===`);

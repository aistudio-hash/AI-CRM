/**
 * Only the staging branch may be merged into main (docs/TEAM_WORKFLOW.md): every change is tested on test.amuwacorporation.com first.
 * scripts/ci/staging-only.mjs is the CI job "Only staging into main".
 */
// @ts-ignore - a plain .mjs script
import { mainPrRefusal } from '../../scripts/ci/staging-only.mjs';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}
const repo = 'shreya-amuwa/AI-CRM';
check(mainPrRefusal({ base: 'main', head: 'staging', headRepo: repo, repo }) === null, 'staging -> main (the release): allowed');
const r = mainPrRefusal({ base: 'main', head: 'claude/x', headRepo: repo, repo });
check(typeof r === 'string' && r.includes('must come from the staging branch') && r.includes('claude/x'), 'a feature branch -> main: refused, naming the branch', r);
check(mainPrRefusal({ base: 'main', head: 'staging', headRepo: 'someone/AI-CRM', repo }) !== null, 'a fork\'s branch called staging -> main: refused');
for (const head of ['staging-fix', 'Staging', 'staging ']) check(mainPrRefusal({ base: 'main', head, headRepo: repo, repo }) !== null, `"${head}" -> main: refused (only exactly "staging")`);
check(mainPrRefusal({ base: 'staging', head: 'claude/x', headRepo: repo, repo }) === null, 'any branch -> staging: allowed');
check(mainPrRefusal({ base: 'staging', head: 'x', headRepo: 'fork/r', repo }) === null, 'a fork -> staging: not this check\'s business');
console.log(`=== ${passed} STAGING-ONLY CHECKS PASSED ===`);

#!/usr/bin/env node
/**
 * CI job "Only staging into main" (.github/workflows/ci.yml, docs/TEAM_WORKFLOW.md): a pull request into main must come from this
 * repository's `staging` branch, so every change is tested on test.amuwacorporation.com before it reaches the live CRM.
 * Pull requests into any other branch are not this check's business.
 */
import { fileURLToPath } from 'node:url';

/** The refusal message, or null when the pull request may go ahead. */
export function mainPrRefusal({ base, head, headRepo, repo }) {
  if (base !== 'main') return null;
  if (head === 'staging' && headRepo === repo) return null;
  return `Pull requests into main must come from the staging branch (this one comes from ${head}). Open it into staging instead; main is updated by one staging -> main release PR after testing on test.amuwacorporation.com.`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const refusal = mainPrRefusal({ base: process.env.BASE_REF, head: process.env.HEAD_REF, headRepo: process.env.HEAD_REPO, repo: process.env.REPO });
  if (refusal) {
    console.error(`::error::${refusal}`);
    process.exit(1);
  }
  console.log('ok: this pull request may go ahead');
}

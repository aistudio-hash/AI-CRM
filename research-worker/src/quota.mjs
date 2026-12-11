// The free monthly allowance of each outside provider (Google Places, Tavily, Exa), counted so the worker never pays for a request.
// This is the provider's own allowance, not a CRM limit: when one is used up the worker carries on with the next free provider.
// The count is kept in a small local file (gitignored) so a restart does not forget it; a fresh machine (the hosted runner) starts at 0,
// so the quota cap set in each provider's own console is the guard that always holds.
import fs from 'node:fs';

const monthOf = ms => new Date(ms).toISOString().slice(0, 7);

/** quotaBook({ caps: { name: perMonth }, file?, nowMs? }) -> { take(name), exhaust(name), pause(name), left(name) } */
export function quotaBook({ caps, file = null, nowMs = () => Date.now() }) {
  let state = { month: '', used: {}, exhausted: {} };
  if (file) { try { state = { ...state, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* no file yet */ } }
  const paused = new Set();   // a refused key or a disabled API: skipped until the worker restarts
  const fresh = () => { const m = monthOf(nowMs()); if (state.month !== m) state = { month: m, used: {}, exhausted: {} }; };
  const save = () => { if (file) { try { fs.writeFileSync(file, JSON.stringify(state)); } catch { /* counting still works in memory */ } } };
  const left = name => { fresh(); return paused.has(name) || state.exhausted[name] ? 0 : Math.max(0, (caps[name] ?? 0) - (state.used[name] ?? 0)); };
  return {
    left,
    /** Counts one request before it is sent; false when the free allowance is used up (send nothing). */
    take(name) { if (left(name) <= 0) return false; state.used[name] = (state.used[name] ?? 0) + 1; save(); return true; },
    /** The provider said the allowance is used up: no more requests this month. */
    exhaust(name) { fresh(); state.exhausted[name] = true; save(); },
    pause(name) { paused.add(name); },
  };
}

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.floor(n) : d; };
/**
 * The free allowances. Defaults: Google's India pricing (7,000 Enterprise and 35,000 Pro requests per SKU a month, for an Indian billing
 * address with mostly Indian use; elsewhere it is 1,000 and 5,000, so set the two GOOGLE_ values), Tavily's 1,000 free credits and Exa's
 * $10 monthly credit (2,500 Lite searches).
 */
export const freeAllowances = env => ({
  places_text_enterprise: num(env.GOOGLE_PLACES_ENTERPRISE_FREE, 7000),
  places_text_pro: num(env.GOOGLE_PLACES_PRO_FREE, 35000),
  tavily: num(env.TAVILY_FREE_CREDITS, 1000),
  exa: num(env.EXA_FREE_SEARCHES, 2500),
});

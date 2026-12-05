/**
 * Keeps the browser on the same Supabase server as the CRM's API (docs/SELF_HOSTING_SUPABASE.md, section 8).
 *
 * The Supabase address is built into the frontend (VITE_SUPABASE_URL), while the API verifies sign-in tokens with its own SUPABASE_URL. After
 * the CRM moved to another Supabase server, a tab opened before the move still runs the old build: it signs in, renews its session and signs
 * out at the OLD server, and every API call answers 401 because the API only accepts tokens of the new one. Renewing the session or signing in
 * again cannot fix that tab: only loading the current build can. So when the API refuses a token, the tab first asks the API which Supabase
 * server it uses (GET /api/v1/health, public) and, if that is not its own, reloads once to get the current build.
 */
import { reloadForNewVersion } from './chunkReload';

export type ServerMatch = 'same' | 'different' | 'unknown';
/** reloading: the page is being replaced by the current build. misconfigured: it already reloaded and the build still names another server. */
export type MoveRecovery = 'ok' | 'reloading' | 'misconfigured';

export const SUPABASE_MISMATCH_NOTICE =
  'The CRM cannot sign you in: this page and the CRM server use different sign-in servers. Close this tab, open the CRM again, and tell the administrator if this message returns.';

/** The host of an address, lower case; '' when it is not a valid address. */
export function hostOf(url: string | null | undefined): string {
  try {
    return new URL(String(url ?? '').trim()).host.toLowerCase();
  } catch {
    return '';
  }
}

/** Unknown (never "different") when either side is missing: a missing answer must never reload the page. */
export function compareHosts(browserHost: string, serverHost: string | null | undefined): ServerMatch {
  const a = (browserHost || '').trim().toLowerCase();
  const b = String(serverHost ?? '').trim().toLowerCase();
  if (!a || !b) return 'unknown';
  return a === b ? 'same' : 'different';
}

/** supabase-js keeps the session under sb-<first label of the host>-auth-token (and the same key with a suffix, e.g. -code-verifier). */
export function authStorageKeyFor(supabaseUrl: string): string {
  try {
    return `sb-${new URL(supabaseUrl.trim()).hostname.split('.')[0]}-auth-token`;
  } catch {
    return '';
  }
}

type KeyStore = Pick<Storage, 'length' | 'key' | 'removeItem'>;

/**
 * Removes sessions this browser kept for ANOTHER Supabase server (the one before a move). They can never be used again by this build, and an
 * old server's refresh token should not stay in the browser. The current server's session is never touched. Returns the keys removed.
 */
export function forgetOtherSupabaseSessions(currentUrl: string, store?: KeyStore | null): string[] {
  const current = authStorageKeyFor(currentUrl);
  if (!current) return [];
  const removed: string[] = [];
  try {
    const s = store ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!s) return [];
    const stale: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k && /^sb-.+-auth-token(-.+)?$/.test(k) && !k.startsWith(current)) stale.push(k);
    }
    for (const k of stale) { s.removeItem(k); removed.push(k); }
  } catch {
    /* storage unavailable: nothing to clean */
  }
  return removed;
}

/** The Supabase host the API reports (GET /api/v1/health), or null when it cannot be read. */
export async function fetchServerSupabaseHost(fetchImpl: typeof fetch = fetch): Promise<string | null> {
  try {
    const res = await fetchImpl('/api/v1/health', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { checks?: { supabaseHost?: unknown } } };
    const host = body?.data?.checks?.supabaseHost;
    return typeof host === 'string' && host ? host : null;
  } catch {
    return null;
  }
}

const REUSE_MS = 60_000;

/**
 * A check that is asked at most once a minute: a page that fails a dozen requests at once (each a 401) asks the API once, and every caller
 * shares the answer.
 */
export function createServerCheck(deps: { browserUrl: () => string; serverHost: () => Promise<string | null>; now?: () => number }) {
  const now = deps.now ?? Date.now;
  let last: { at: number; result: ServerMatch } | null = null;
  let inflight: Promise<ServerMatch> | null = null;
  return (): Promise<ServerMatch> => {
    if (last && now() - last.at < REUSE_MS) return Promise.resolve(last.result);
    if (inflight) return inflight;
    inflight = deps.serverHost()
      .then(server => compareHosts(hostOf(deps.browserUrl()), server))
      .then(result => { last = { at: now(), result }; return result; })
      .finally(() => { inflight = null; });
    return inflight;
  };
}

let reported = false;
/** What a tab does when the check says its build names another server: reload once, or report (once per page) that reloading did not help. */
export async function recoverFromSupabaseMove(check: () => Promise<ServerMatch>, reload: () => boolean = reloadForNewVersion): Promise<MoveRecovery> {
  if ((await check()) !== 'different') return 'ok';
  if (reload()) return 'reloading';
  if (!reported) {
    reported = true;
    console.error('[auth] this page and the CRM server use different Supabase servers: rebuild the frontend with the server\'s address (VITE_SUPABASE_URL).');
  }
  return 'misconfigured';
}

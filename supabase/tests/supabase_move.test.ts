/**
 * After the CRM moved to another Supabase server (docs/SELF_HOSTING_SUPABASE.md, section 8):
 *  - a tab still running the build from before the move (its Supabase address differs from the API's) reloads once instead of renewing or
 *    signing out at the old server; a missing answer never reloads; a build that is still wrong after the reload is reported;
 *  - sessions the browser kept for the old server are removed, the current server's session never is;
 *  - scripts/cf-smoke.mjs reads the Supabase address built into a deployed frontend (any host, self-hosted included), fails when it is not
 *    the server's, and finds the old address in any script of the site. Runs against a local stand-in site, never the real one.
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  authStorageKeyFor, compareHosts, createServerCheck, fetchServerSupabaseHost, forgetOtherSupabaseSessions, hostOf, recoverFromSupabaseMove
} from '../../src/lib/supabaseServer.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

const OLD = 'oldref.supabase.co';
const NEW = 'supabase.example.test';

// ---- hosts and storage keys
check(hostOf(`https://${NEW}/`) === NEW && hostOf('https://ABC.Supabase.co') === 'abc.supabase.co' && hostOf('not a url') === '' && hostOf(undefined) === '', 'hostOf: lower-case host, "" for a bad address');
check(compareHosts(NEW, NEW) === 'same' && compareHosts(NEW, NEW.toUpperCase()) === 'same', 'the same server (any letter case) is "same"');
check(compareHosts(OLD, NEW) === 'different', 'another server is "different"');
check(compareHosts('', NEW) === 'unknown' && compareHosts(NEW, null) === 'unknown' && compareHosts(NEW, '') === 'unknown', 'a missing side is "unknown", never "different"');
check(authStorageKeyFor(`https://${OLD}`) === 'sb-oldref-auth-token' && authStorageKeyFor(`https://${NEW}`) === 'sb-supabase-auth-token', 'the session key supabase-js uses: sb-<first label of the host>-auth-token');
check(authStorageKeyFor('') === '', 'no address: no key');

// ---- sessions kept for the old server
const fakeStore = (keys: string[]) => {
  const map = new Map(keys.map(k => [k, 'x']));
  return { map, store: { get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null, removeItem: (k: string) => { map.delete(k); } } };
};
const s = fakeStore(['sb-oldref-auth-token', 'sb-oldref-auth-token-code-verifier', 'sb-supabase-auth-token', 'sb-supabase-auth-token-code-verifier', 'crm.sidebar.closed.main', 'sb-note']);
const removed = forgetOtherSupabaseSessions(`https://${NEW}`, s.store);
check(removed.length === 2 && !s.map.has('sb-oldref-auth-token') && !s.map.has('sb-oldref-auth-token-code-verifier'), 'the old server\'s session (and its code verifier) is removed', removed);
check(s.map.has('sb-supabase-auth-token') && s.map.has('sb-supabase-auth-token-code-verifier'), 'the current server\'s session is kept (the person stays signed in)');
check(s.map.has('crm.sidebar.closed.main') && s.map.has('sb-note'), 'other stored data is never touched');
check(forgetOtherSupabaseSessions('', s.store).length === 0 && forgetOtherSupabaseSessions(`https://${NEW}`, null).length === 0, 'no address or no storage: nothing removed, no error');
const broken = { get length() { throw new Error('SecurityError'); }, key: () => null, removeItem: () => undefined };
check(forgetOtherSupabaseSessions(`https://${NEW}`, broken).length === 0, 'blocked storage: nothing removed, no error');

// ---- the API's answer (GET /api/v1/health)
const health = (body: unknown, status = 200) => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;
check(await fetchServerSupabaseHost(health({ success: true, data: { checks: { supabaseHost: NEW } } })) === NEW, 'the server\'s Supabase host is read from /api/v1/health');
check(await fetchServerSupabaseHost(health({ success: false }, 503)) === null, 'a refused health check: no answer');
check(await fetchServerSupabaseHost(health('<html>')) === null, 'not JSON: no answer');
check(await fetchServerSupabaseHost((async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch) === null, 'offline: no answer');

// ---- the check is asked at most once a minute, shared by simultaneous callers
let asked = 0;
let clock = 1_000;
let serverHost: string | null = NEW;
const checkServer = createServerCheck({ browserUrl: () => `https://${OLD}`, serverHost: async () => { asked++; return serverHost; }, now: () => clock });
const many = await Promise.all([checkServer(), checkServer(), checkServer()]);
check(asked === 1 && many.every(r => r === 'different'), 'a dozen 401s at once: the API is asked once and all share "different"', { asked, many });
check((await checkServer()) === 'different' && asked === 1, 'asked again within a minute: the answer is reused');
clock += 61_000;
serverHost = null;
check((await checkServer()) === 'unknown' && asked === 2, 'after a minute it asks again; no answer is "unknown"');

// ---- what the tab does
let reloads = 0;
const reloadOk = () => { reloads++; return true; };
const reloadRefused = () => { reloads++; return false; };
check(await recoverFromSupabaseMove(async () => 'same', reloadOk) === 'ok' && reloads === 0, 'the same server: no reload, the session is renewed as before');
check(await recoverFromSupabaseMove(async () => 'unknown', reloadOk) === 'ok' && reloads === 0, 'the API could not answer: no reload (a slow server never reloads the page)');
check(await recoverFromSupabaseMove(async () => 'different', reloadOk) === 'reloading' && reloads === 1, 'a build for another server: the page reloads to get the current build');
const errors: unknown[] = [];
const realError = console.error;
console.error = (...a: unknown[]) => { errors.push(a); };
const stuck = await recoverFromSupabaseMove(async () => 'different', reloadRefused);
const stuckAgain = await recoverFromSupabaseMove(async () => 'different', reloadRefused);
console.error = realError;
check(stuck === 'misconfigured' && stuckAgain === 'misconfigured' && reloads === 3, 'already reloaded and still another server: reported, no reload loop', { stuck, reloads });
check(errors.length === 1, 'the console names the cause once per page, not once per refused request', errors.length);

// ---- scripts/cf-smoke.mjs against a stand-in site
async function smoke(site: { frontend: string; server: string; lazy: string }, args: string[]) {
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === '/api/v1/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: { status: 'ok', checks: { platform: 'cloudflare', supabaseHost: site.server } } }));
    } else if (url === '/assets/index-AAAAAAAA.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=31536000, immutable' });
      res.end(`const e={BASE_URL:"/",MODE:"production",VITE_SUPABASE_URL:"https://${site.frontend}",VITE_SUPABASE_ANON_KEY:"public"};const m=["assets/lazy-BBBBBBBB.js"];`);
    } else if (url === '/assets/lazy-BBBBBBBB.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'public, max-age=31536000, immutable' });
      res.end(site.lazy);
    } else if (url.startsWith('/assets/') || url.startsWith('/api/')) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
    } else {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><script type="module" src="/assets/index-AAAAAAAA.js"></script>');
    }
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env = { ...process.env };
  delete env.NODE_USE_ENV_PROXY; // the stand-in site is local: never through a proxy
  const child = spawn(process.execPath, ['scripts/cf-smoke.mjs', base, ...args], { env });
  let out = '';
  child.stdout.on('data', d => { out += d; });
  child.stderr.on('data', d => { out += d; });
  const code = await new Promise<number | null>(r => child.on('close', r));
  server.close();
  return { out, code };
}
const line = (out: string, tag: string, text: string) => out.split('\n').some(l => l.startsWith(tag) && l.includes(text));

// the incident: the frontend was built for the old server, the API uses the new one
let r = await smoke({ frontend: OLD, server: NEW, lazy: `fetch("https://${OLD}/auth/v1/token?grant_type=refresh_token")` }, [`--supabase-host=${NEW}`, `--old-supabase-host=${OLD}`]);
check(line(r.out, 'PASS', `the built frontend contains a Supabase address (https://${OLD})`), 'the smoke test reads the exact address built into the frontend', r.out);
check(line(r.out, 'FAIL', 'the frontend signs in at the expected Supabase server'), 'a frontend built for another server than --supabase-host fails', r.out);
check(line(r.out, 'FAIL', 'the frontend and the server use the same Supabase server') && r.out.includes(`signs in at ${OLD} but the server checks tokens at ${NEW}`), 'a frontend and server on different Supabase servers fail, naming both', r.out);
check(line(r.out, 'FAIL', `none of the site's 2 scripts contains the old Supabase server`) && r.out.includes('index-AAAAAAAA.js') && r.out.includes('lazy-BBBBBBBB.js'), 'the old address is found in every script that has it, lazy screens included', r.out);
check(r.code === 1, 'and the smoke test exits 1');

// after the rebuild: a self-hosted address (not *.supabase.co) on both sides, nothing left of the old one
r = await smoke({ frontend: NEW, server: NEW, lazy: 'export const x = 1;' }, [`--supabase-host=${NEW}`, `--old-supabase-host=${OLD}`]);
check(line(r.out, 'PASS', `the built frontend contains a Supabase address (https://${NEW})`), 'a self-hosted Supabase address is recognised (not only <ref>.supabase.co)', r.out);
check(line(r.out, 'PASS', `the frontend signs in at the expected Supabase server (${NEW})`), 'the expected server passes', r.out);
check(line(r.out, 'PASS', `the frontend and the server use the same Supabase server (${NEW})`), 'frontend and server on the same server pass', r.out);
check(line(r.out, 'PASS', `none of the site's 2 scripts contains the old Supabase server (${OLD})`), 'no script with the old address passes', r.out);
check(line(r.out, 'PASS', `the server no longer uses the old Supabase server (${OLD})`), 'the server off the old address passes', r.out);

console.log(`=== SUPABASE MOVE CHECKS PASSED (${passed}) ===`);

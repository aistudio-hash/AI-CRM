/**
 * Signing out forgets the leads kept in this browser (src/lib/leadCache.ts): the stored copy is removed and the lead store is told to
 * empty its list, so the next person on a shared computer does not find the previous person's lead names and numbers. Also the sign-out
 * and the lead store are wired to it (read from the source, so a refactor that drops the call fails here).
 */
import { readFileSync } from 'node:fs';
import { forgetCachedLeads, LEAD_CACHE_KEY, LEADS_FORGOTTEN_EVENT } from '../../src/lib/leadCache.js';

let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

// no browser at all (server-side render, a test): never throws
forgetCachedLeads();
check(true, 'without a browser it does nothing and does not throw');

const store = new Map<string, string>([[LEAD_CACHE_KEY, JSON.stringify([{ id: 'l1', name: 'A lead', contact: '+910000000000' }])], ['amuwa_theme_mode', 'dark']]);
const events: string[] = [];
(globalThis as any).localStorage = { removeItem: (k: string) => { store.delete(k); }, getItem: (k: string) => store.get(k) ?? null };
(globalThis as any).window = { dispatchEvent: (e: Event) => { events.push(e.type); return true; } };
forgetCachedLeads();
check(!store.has(LEAD_CACHE_KEY), 'the stored leads are removed');
check(store.get('amuwa_theme_mode') === 'dark', 'preferences that are not business data stay');
check(events.length === 1 && events[0] === LEADS_FORGOTTEN_EVENT, 'the lead store is told to empty its list', events);

// storage that refuses (private mode): the in-memory list is still emptied
(globalThis as any).localStorage = { removeItem: () => { throw new Error('denied'); } };
events.length = 0;
forgetCachedLeads();
check(events.length === 1, 'a browser that refuses storage still empties the list in memory');

const auth = readFileSync('src/context/AuthContext.tsx', 'utf8');
const logout = auth.slice(auth.indexOf('const logout = async'), auth.indexOf('const retryConnection'));
check(/forgetCachedLeads\(\)/.test(logout) && logout.indexOf('forgetCachedLeads()') < logout.indexOf('auth.signOut()'), 'sign-out forgets the leads before the session ends');
const leadStore = readFileSync('src/context/LeadStoreContext.tsx', 'utf8');
check(/addEventListener\(LEADS_FORGOTTEN_EVENT,/.test(leadStore) && /const forget = \(\) => setLeads\(\[\]\)/.test(leadStore), 'the lead store empties its list when told');
check(leadStore.includes(`'${LEAD_CACHE_KEY}'`), 'the key forgotten is the key the lead store writes');

console.log(`=== ${passed} LEAD CACHE CHECKS PASSED ===`);

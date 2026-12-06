// AI Studio Phase 10c (20270414003000, plan §26), without a database: the server passes on the knowledge base's search results (a kind, an id
// and display text, never an address), and the browser knows the two kinds. What is found, and for whom, is the database's
// (ai_studio_knowledge_search_test.sql).
import { SEARCH_RECORD_TYPES } from '../../shared/contracts.js';
import { SearchService } from '../../server/services/SearchService.js';
import { addRecent, readRecent, recentKey } from '../../src/lib/search/searchEngine.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const D = '33333333-3333-4333-8333-333333333333';
const L = '44444444-4444-4444-8444-444444444444';

check(SEARCH_RECORD_TYPES.includes('ai_studio_doc') && SEARCH_RECORD_TYPES.includes('ai_studio_learning'), 'documents and learnings are kinds of search result');
check(SEARCH_RECORD_TYPES.indexOf('ai_studio_report') < SEARCH_RECORD_TYPES.indexOf('ai_studio_doc'), 'added after the earlier kinds (their order is kept)');

const repo: any = { search: async () => ({ query: 'quokka', groups: [
  { type: 'ai_studio_doc', hasMore: true, items: [
    { type: 'ai_studio_doc', id: D, title: 'Quokka runbook', subtitle: 'Knowledge base', meta: 'Runbooks', url: 'https://evil.example', repoPath: '../../etc/passwd', score: 50 },
    { type: 'ai_studio_doc', id: 'javascript:alert(1)', title: 'Bad id', score: 1 }] },
  { type: 'ai_studio_learning', items: [{ type: 'ai_studio_learning', id: L, title: 'Quokka cookie loop', subtitle: 'Learning · CRM-0142', score: 40 },
    { type: 'ai_studio_doc', id: D, title: 'In the wrong group', score: 1 }] }
] }), record: async () => ({}) };
const out = await new SearchService(repo).search({ q: 'quokka' });
check(out.groups.map(g => g.type).join() === 'ai_studio_doc,ai_studio_learning' && out.groups[0].hasMore, 'both groups are passed on, in order');
check(out.groups[0].items.length === 1 && out.groups[0].items[0].id === D && out.groups[0].items[0].meta === 'Runbooks', 'a document: its id and display text');
check(out.groups[1].items.length === 1 && out.groups[1].items[0].subtitle === 'Learning · CRM-0142', 'a learning: its id and display text; a stray item dropped');
check(!JSON.stringify(out).includes('evil.example') && !JSON.stringify(out).includes('passwd') && !JSON.stringify(out).includes('javascript:'),
  'no address from the data reaches the browser');
let threw = '';
try { await new SearchService(repo).record('ai_studio_doc', D); } catch (e) { threw = (e as Error).message; }
check(threw !== '', 'the record panel does not open them (they open on the Knowledge Base page, which checks again)');

const mem = new Map<string, string>();
const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
addRecent('u1', { kind: 'record', type: 'ai_studio_doc', id: D, at: 1 }, store);
check(readRecent('u1', store).length === 1 && mem.get(recentKey('u1'))!.includes(D) && !mem.get(recentKey('u1'))!.includes('Quokka'), 'a stored recent of the new kinds is read back (kind and id only)');

console.log(`=== ${passed} AI STUDIO KNOWLEDGE SEARCH CHECKS PASSED ===`);

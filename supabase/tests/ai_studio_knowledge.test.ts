// AI Studio Phase 10b (20270415002900, plan §26), without a database: the checks of a link and a learning (the same as the server's), what the
// forms send, where a link opens, when a learning is offered, and the page's address. Who reads and changes what is the database's
// (ai_studio_knowledge_test.sql).
import { aiStudioKbLinkSchema, aiStudioKbQuerySchema, aiStudioLearningQuerySchema, aiStudioLearningSchema, AI_STUDIO_KB_CATEGORIES, AI_STUDIO_KB_CATEGORY_LABELS } from '../../shared/validation.js';
import {
  emptyKbLink, emptyLearning, kbHref, kbLinkPayload, KB_REPOSITORY_BASE, learningPayload, offersLearning
} from '../../src/components/ai-studio/knowledgeText.js';
import { parseAiStudioPage } from '../../src/components/ai-studio/aiStudioPages.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};
const P = '11111111-1111-4111-8111-111111111111';
const T = '22222222-2222-4222-8222-222222222222';

const link = (v: unknown) => aiStudioKbLinkSchema.safeParse(v);
check(link({ title: 'Database guide', category: 'DATABASE', repoPath: 'docs/engineering/DATABASE_GUIDE.md' }).success
  && link({ title: 'Staging', category: 'RUNBOOKS', url: 'https://test.example.com', description: '', projectId: P }).success, 'a path or a web address');
check(!link({ title: 'Both', category: 'GUIDES', url: 'https://a.example', repoPath: 'a.md' }).success && !link({ title: 'None', category: 'GUIDES' }).success,
  'one of the two, never both or neither');
check(!link({ title: 'JS', category: 'GUIDES', url: 'javascript:alert(1)' }).success, 'only http(s) addresses');
check(!link({ title: 'Up', category: 'GUIDES', repoPath: '../secrets.env' }).success && !link({ title: 'Abs', category: 'GUIDES', repoPath: '/etc/passwd' }).success
  && !link({ title: 'Mid', category: 'GUIDES', repoPath: 'docs/../x' }).success && link({ title: 'Dir', category: 'ADRS', repoPath: 'docs/architecture/decisions/' }).success,
  'a path inside the repository only (a folder allowed)');
check(!link({ title: 'X', category: 'GUIDES', repoPath: 'a.md' }).success && !link({ title: 'Poems', category: 'POEMS', repoPath: 'a.md' }).success
  && !link({ title: 'Extra', category: 'GUIDES', repoPath: 'a.md', body: 'a copy' }).success, 'a title, a category, nothing else');
check(AI_STUDIO_KB_CATEGORIES.length === 13 && AI_STUDIO_KB_CATEGORIES.every(c => AI_STUDIO_KB_CATEGORY_LABELS[c]), 'the thirteen categories of the plan have words');
const kq = aiStudioKbQuerySchema.safeParse({ q: 'db', offset: '30' });
check(kq.success && kq.data.offset === 30 && kq.data.limit === 30 && !aiStudioKbQuerySchema.safeParse({ limit: 101 }).success
  && !aiStudioKbQuerySchema.safeParse({ q: 'x'.repeat(101) }).success, 'the list: 1 to 100 at a time, a search of at most 100 characters');
check(aiStudioKbQuerySchema.safeParse({ id: P }).success && !aiStudioKbQuerySchema.safeParse({ id: 'x' }).success, 'one link by its id');

const sentLink = kbLinkPayload({ ...emptyKbLink(), title: ' Guide ', category: 'GUIDES', target: 'path', repoPath: './docs/x.md', url: 'https://ignored.example' });
check(JSON.stringify(sentLink) === JSON.stringify({ title: 'Guide', category: 'GUIDES', repoPath: 'docs/x.md' }) && link(sentLink).success,
  'the link form sends the chosen target only', sentLink);
check(kbHref({ url: null, repoPath: 'docs/engineering/DATABASE_GUIDE.md' }) === `${KB_REPOSITORY_BASE}docs/engineering/DATABASE_GUIDE.md`
  && kbHref({ url: 'https://a.example/x', repoPath: null }) === 'https://a.example/x' && kbHref({ url: 'javascript:x', repoPath: null }) === null
  && kbHref({ url: null, repoPath: 'docs/a b.md' })!.endsWith('docs/a%20b.md'), 'a path opens on GitHub (a plain link); nothing but http(s) is opened');

const learn = (v: unknown) => aiStudioLearningSchema.safeParse(v);
const base = { title: 'Login loop', problem: 'Safari kept the old cookie.', solution: 'Set SameSite=Lax on it.' };
check(learn({ ...base, taskId: T, lessons: '', clientRequestId: 'req-00000001' }).success, 'a learning on a task');
check(!learn({ ...base, title: 'Shrt' }).success && !learn({ ...base, problem: 'short' }).success && !learn({ ...base, solution: 'short' }).success,
  'a title, a problem and a solution are required');
check(!learn({ ...base, reasoning: 'x' }).success && !learn({ ...base, tests: 'x'.repeat(4001) }).success, 'nothing else; each field at most 4000 characters');
const lq = aiStudioLearningQuerySchema.safeParse({ taskId: T });
check(lq.success && lq.data.limit === 20 && !aiStudioLearningQuerySchema.safeParse({ limit: 51 }).success, 'learnings 1 to 50 at a time');

const sentLearning = learningPayload({ ...emptyLearning({ id: T, projectId: P }), title: ' Login loop ', problem: base.problem, solution: base.solution, tests: '  ' },
  { clientRequestId: 'req-00000001' });
check(JSON.stringify(sentLearning) === JSON.stringify({ title: 'Login loop', taskId: T, problem: base.problem, solution: base.solution, clientRequestId: 'req-00000001' }),
  'a learning on a task sends the task (its project comes from it), written fields only', sentLearning);
check(learningPayload({ ...emptyLearning(), ...base, projectId: P }, { version: 3 }).projectId === P
  && learningPayload({ ...emptyLearning(), ...base, projectId: P }, { version: 3 }).version === 3, 'a change sends the project and its version');

const t = (o: Record<string, unknown>) => offersLearning({ status: 'COMPLETED', devStage: 'DONE', complexity: 'MEDIUM', taskType: 'FEATURE', ...o } as never);
check(t({ complexity: 'LARGE' }) && t({ complexity: 'COMPLEX' }) && t({ taskType: 'BUG_FIX' }) && !t({}) && !t({ status: 'IN_PROGRESS', devStage: 'TESTING', complexity: 'LARGE' }),
  'a learning is offered for a done Large / Complex task or bug fix');
check(parseAiStudioPage('/ai-studio/dashboard/u1/knowledge') === 'knowledge', 'the Knowledge Base has its own address');

console.log(`=== ${passed} AI STUDIO KNOWLEDGE CHECKS PASSED ===`);

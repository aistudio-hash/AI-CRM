// AI Studio Phase 10a (20270414002800, plan §25), without a database: the handover's checks (the same as the server's), what the form sends,
// how a handover reads in the history, and the AI prompt made from a task. Who may leave one is the database's (ai_studio_handover_test.sql).
import { aiStudioHandoverSchema } from '../../shared/validation.js';
import type { AiStudioTaskDetail } from '../../shared/contracts.js';
import { emptyHandover, handoverLines, handoverPayload, taskPrompt } from '../../src/components/ai-studio/handoverText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

const h = (v: unknown) => aiStudioHandoverSchema.safeParse(v);
const base = { summary: 'The export button is in place.', nextStep: 'Finish the CSV escaping.' };
const okFull = h({ ...base, agent: ' Claude Code ', tests: 'typecheck: passed', blockers: '  ', links: ['https://example.com/pr/12'], clientRequestId: 'abcd-1234' });
check(okFull.success && okFull.data.agent === 'Claude Code' && okFull.data.blockers === undefined, 'trimmed; an empty field is left out');
check(!h({ nextStep: 'Go on.' }).success && !h({ ...base, summary: 'short' }).success, 'a summary of 10 characters at least');
check(!h({ summary: base.summary }).success && !h({ ...base, nextStep: 'x' }).success, 'the next step is required');
check(!h({ ...base, reasoning: 'chain of thought' }).success, 'no field it does not know (no private reasoning transcript)');
check(!h({ ...base, summary: 'x'.repeat(2001) }).success && !h({ ...base, agent: 'a'.repeat(101) }).success && !h({ ...base, done: 'd'.repeat(2001) }).success,
  'the lengths of the database');
check(!h({ ...base, links: ['javascript:alert(1)'] }).success && !h({ ...base, links: ['https://a b'] }).success
  && !h({ ...base, links: Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`) }).success, 'at most 10 http(s) links');
check(!h({ ...base, tests: 5 }).success && !h({ ...base, clientRequestId: 'bad key!' }).success, 'text as text; a well-formed request key');

const form = { ...emptyHandover(), summary: '  Did the thing well.  ', nextStep: ' Next. ', files: 'a.ts', links: 'https://x.example/1\n\n  https://x.example/2 ' };
const sent = handoverPayload(form, 'req-00000001');
check(JSON.stringify(sent) === JSON.stringify({ clientRequestId: 'req-00000001', summary: 'Did the thing well.', files: 'a.ts', nextStep: 'Next.',
  links: ['https://x.example/1', 'https://x.example/2'] }), 'the form sends only what was written, links one per line', sent);
check(h(sent).success, 'and the server accepts it');

const lines = handoverLines({ summary: 'S', agent: 'Codex', done: 'Button', nextStep: 'Escape quotes', links: ['https://x.example/1'], unknown: 'ignored' });
check(lines.map(l => `${l.label}: ${l.text}`).join(' | ') === 'AI tool or agent used: Codex | Done: Button | The exact next step: Escape quotes | Links: https://x.example/1',
  'a handover in the history: its fields in order, the summary left to the note', lines);
check(handoverLines(null).length === 0 && handoverLines({ links: 'not a list' }).length === 0, 'nothing for an entry without details');

const task = {
  id: 't1', projectId: 'p1', projectName: 'CRM', title: 'Export leads', description: 'Export the lead list as CSV.', priority: 'HIGH', status: 'IN_PROGRESS',
  progress: 30, dueDate: '2026-12-10', taskKey: 'CRM-0142', taskType: 'FEATURE', devStage: 'IN_DEVELOPMENT', businessObjective: 'Sales want the list offline.',
  acceptanceCriteria: [{ text: 'A CSV with every visible column' }, { text: 'Commas and quotes escaped' }],
  tech: { repositoryUrl: 'https://example.com/repo', branch: 'feature/export', expectedBehaviour: 'A download starts.' },
  checklist: [{ id: 'c1', text: 'Button', done: true, doneAt: null, doneByName: null }, { id: 'c2', text: 'Writer', done: false, doneAt: null, doneByName: null }],
  blockers: [{ id: 'b1', category: 'ACCESS', description: 'No access to staging', resolvedAt: null }, { id: 'b2', category: 'OTHER', description: 'Old one', resolvedAt: '2026-12-01' }]
} as unknown as AiStudioTaskDetail;
const p = taskPrompt(task);
check(p.startsWith('# Task CRM-0142 · Export leads\n') && p.includes('Project: CRM') && p.includes('Type: Feature') && p.includes('Branch: feature/export'),
  'the prompt starts with the task and its facts', p.slice(0, 200));
check(p.includes('1. A CSV with every visible column\n2. Commas and quotes escaped') && p.includes('- [x] Button\n- [ ] Writer'),
  'the acceptance criteria numbered, the checklist ticked');
check(p.includes('- No access to staging') && !p.includes('Old one'), 'open blockers only');
check(p.includes("Follow the repository's CLAUDE.md and AGENTS.md") && /secrets/.test(p) && /not your private reasoning/.test(p)
  && /responsible for what is merged/.test(p), 'the repository\'s rules, no secrets, a handover without private reasoning, the person accountable');
check(!p.includes('## References') && !p.includes('undefined') && !p.includes('null'), 'an empty section is left out');
const bare = taskPrompt({ ...task, taskKey: null, taskType: null, devStage: undefined, tech: undefined, acceptanceCriteria: undefined, checklist: undefined, blockers: undefined,
  description: null, businessObjective: null, dueDate: null } as unknown as AiStudioTaskDetail);
check(bare.startsWith('# Task Export leads\n') && !bare.includes('undefined') && bare.includes('working on this task'), 'a task without the Phase 2 fields');

console.log(`=== ${passed} AI STUDIO HANDOVER CHECKS PASSED ===`);

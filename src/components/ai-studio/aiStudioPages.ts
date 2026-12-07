/** The AI Studio dashboard's addresses (no React here, so unit tests can read them): /ai-studio/dashboard/<id>[/<page>[/<record>]]. */
// my-performance (20270415002500, D12): a Team Member's own approved performance records
// knowledge (20270415002900, plan §26): the knowledge base and learnings, for every AI Studio role
export type AiStudioPage = 'overview' | 'my-tasks' | 'projects' | 'tasks' | 'team' | 'daily-report' | 'weekly-report' | 'performance' | 'my-performance' | 'knowledge' | 'raise-issue' | 'chat' | 'notifications';

export const AI_STUDIO_BASE = (userId: string) => `/ai-studio/dashboard/${userId}`;
const PAGES: readonly AiStudioPage[] = ['my-tasks', 'projects', 'tasks', 'team', 'daily-report', 'weekly-report', 'performance', 'my-performance', 'knowledge', 'raise-issue', 'chat', 'notifications'];

export function parseAiStudioPage(path: string): AiStudioPage {
  const seg = path.replace(/\/+$/, '').split('/')[4] as AiStudioPage;
  return PAGES.includes(seg) ? seg : 'overview';
}

/** (Phase 1b) the record of an address, /ai-studio/dashboard/<id>/<page>/<record> (a task: /my-tasks/<task id>); null when there is none. */
export function parseAiStudioRecord(path: string): string | null {
  const seg = path.replace(/\/+$/, '').split('/')[5];
  return seg && /^[A-Za-z0-9-]{1,80}$/.test(seg) ? seg : null;
}

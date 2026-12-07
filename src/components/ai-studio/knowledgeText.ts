import type { AiStudioKbLink, AiStudioLearning, AiStudioTaskDetail } from '../../../shared/contracts';
import { AI_STUDIO_LEARNING_TEXT_FIELDS, type AiStudioKbLinkInput, type AiStudioLearningInput } from '../../../shared/validation';

/**
 * Phase 10b (20270415002900, plan §26): the words and links of the knowledge base. A repository path opens the document on GitHub as a plain
 * link (no GitHub API is called): the documents stay in the repository; the knowledge base only points at them.
 */

/** Where a repository path is opened: the released branch of the CRM's repository. */
export const KB_REPOSITORY_BASE = 'https://github.com/aistudio-hash/AI-CRM/blob/main/';

/** The address a link opens: its web address, or its path in the repository on GitHub. */
export function kbHref(l: Pick<AiStudioKbLink, 'url' | 'repoPath'>): string | null {
  if (l.url) return /^https?:\/\//i.test(l.url) ? l.url : null;
  if (l.repoPath) return KB_REPOSITORY_BASE + l.repoPath.split('/').map(encodeURIComponent).join('/');
  return null;
}

export type KbLinkForm = { title: string; category: string; target: 'url' | 'path'; url: string; repoPath: string; description: string; projectId: string };
export const emptyKbLink = (): KbLinkForm => ({ title: '', category: 'GUIDES', target: 'path', url: '', repoPath: '', description: '', projectId: '' });
export const kbLinkForm = (l: AiStudioKbLink): KbLinkForm => ({
  title: l.title, category: l.category, target: l.url ? 'url' : 'path', url: l.url ?? '', repoPath: l.repoPath ?? '', description: l.description ?? '',
  projectId: l.projectId ?? ''
});
/** What is sent: the web address or the path (the one chosen), the optional fields only when written. */
export function kbLinkPayload(f: KbLinkForm): AiStudioKbLinkInput {
  const out: Record<string, unknown> = { title: f.title.trim(), category: f.category };
  if (f.target === 'url') out.url = f.url.trim(); else out.repoPath = f.repoPath.trim().replace(/^\.?\/+/, '');
  if (f.description.trim()) out.description = f.description.trim();
  if (f.projectId) out.projectId = f.projectId;
  return out as AiStudioKbLinkInput;
}

export const LEARNING_FIELDS: { key: 'problem' | 'solution' | (typeof AI_STUDIO_LEARNING_TEXT_FIELDS)[number]; label: string; required?: boolean }[] = [
  { key: 'problem', label: 'Problem', required: true },
  { key: 'rootCause', label: 'Root cause' },
  { key: 'solution', label: 'Solution', required: true },
  { key: 'files', label: 'Files' },
  { key: 'decisions', label: 'Decisions' },
  { key: 'lessons', label: 'Lessons' },
  { key: 'prevention', label: 'How to prevent it' },
  { key: 'tests', label: 'Tests' },
  { key: 'limitations', label: 'Known limitations' }
];
export type LearningForm = { title: string; projectId: string; taskId: string } & Record<(typeof LEARNING_FIELDS)[number]['key'], string>;
export const emptyLearning = (task?: { id: string; projectId: string } | null): LearningForm => ({
  title: '', projectId: task?.projectId ?? '', taskId: task?.id ?? '', problem: '', rootCause: '', solution: '', files: '', decisions: '', lessons: '',
  prevention: '', tests: '', limitations: ''
});
export const learningForm = (l: AiStudioLearning): LearningForm => ({
  title: l.title, projectId: l.projectId ?? '', taskId: l.taskId ?? '', problem: l.problem, rootCause: l.rootCause ?? '', solution: l.solution,
  files: l.files ?? '', decisions: l.decisions ?? '', lessons: l.lessons ?? '', prevention: l.prevention ?? '', tests: l.tests ?? '', limitations: l.limitations ?? ''
});
/** What is sent: written fields only; the task (a learning on a task takes the task's project in the database) or else the project. */
export function learningPayload(f: LearningForm, extra: { version?: number; clientRequestId?: string }): AiStudioLearningInput {
  const out: Record<string, unknown> = { title: f.title.trim() };
  if (f.taskId) out.taskId = f.taskId; else if (f.projectId) out.projectId = f.projectId;
  for (const { key } of LEARNING_FIELDS) if (f[key].trim()) out[key] = f[key].trim();
  if (extra.version) out.version = extra.version;
  if (extra.clientRequestId) out.clientRequestId = extra.clientRequestId;
  return out as AiStudioLearningInput;
}

/** A learning is offered (never required) when a Large or Complex task, or a bug fix, is done. */
export function offersLearning(t: Pick<AiStudioTaskDetail, 'status' | 'devStage' | 'complexity' | 'taskType'>): boolean {
  const done = t.status === 'COMPLETED' || t.devStage === 'DONE';
  return done && (t.complexity === 'LARGE' || t.complexity === 'COMPLEX' || t.taskType === 'BUG_FIX');
}

export const countText = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

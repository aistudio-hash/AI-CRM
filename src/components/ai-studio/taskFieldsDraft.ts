import type { AiStudioComplexity, AiStudioTaskDetail, AiStudioTaskTech, AiStudioTaskType } from '../../../shared/contracts';
import type { AiStudioTaskFieldsInput } from '../../../shared/validation';

/** Phase 2a (20270410000300): the form state of a task's structured fields and its conversion to the API's shape (no React here: unit-tested). */
export const TECH_TEXT: { key: 'existingBehaviour' | 'expectedBehaviour' | 'technicalRequirements' | 'references' | 'implementationNotes'; label: string }[] = [
  { key: 'existingBehaviour', label: 'What happens now' },
  { key: 'expectedBehaviour', label: 'What should happen' },
  { key: 'technicalRequirements', label: 'Technical requirements' },
  { key: 'references', label: 'References' },
  { key: 'implementationNotes', label: 'Implementation notes' }
];

/** A key for one submission of a form: a double click or a retry sends the same key, and the database returns the task it already made. */
export function newRequestId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export interface TaskFieldsDraft {
  taskType: string;
  complexity: string;
  estimateHours: string;
  businessObjective: string;
  /** one criterion per line */
  acceptanceCriteria: string;
  tech: Record<(typeof TECH_TEXT)[number]['key'] | 'repositoryUrl' | 'branch' | 'pullRequestLinks' | 'documentationLinks', string>;
}
export const emptyTaskFields = (): TaskFieldsDraft => ({
  taskType: '', complexity: '', estimateHours: '', businessObjective: '', acceptanceCriteria: '',
  tech: { existingBehaviour: '', expectedBehaviour: '', technicalRequirements: '', references: '', implementationNotes: '', repositoryUrl: '', branch: '', pullRequestLinks: '', documentationLinks: '' }
});
export function taskFieldsFrom(t: AiStudioTaskDetail): TaskFieldsDraft {
  const tech: AiStudioTaskTech = t.tech ?? {};
  const d = emptyTaskFields();
  return {
    taskType: t.taskType ?? '', complexity: t.complexity ?? '', estimateHours: t.estimateHours != null ? String(t.estimateHours) : '',
    businessObjective: t.businessObjective ?? '', acceptanceCriteria: (t.acceptanceCriteria ?? []).map(c => c.text).join('\n'),
    tech: {
      ...d.tech,
      ...Object.fromEntries(TECH_TEXT.map(({ key }) => [key, tech[key] ?? ''])),
      repositoryUrl: tech.repositoryUrl ?? '', branch: tech.branch ?? '',
      pullRequestLinks: (tech.pullRequestLinks ?? []).join('\n'), documentationLinks: (tech.documentationLinks ?? []).join('\n')
    }
  };
}
const lines = (s: string) => s.split('\n').map(l => l.trim()).filter(Boolean);
/** The draft as the API takes it: empty values are left out, lists are split by line. */
export function taskFieldsPayload(d: TaskFieldsDraft): AiStudioTaskFieldsInput {
  const tech: AiStudioTaskTech = {};
  for (const { key } of TECH_TEXT) if (d.tech[key].trim()) tech[key] = d.tech[key].trim();
  if (d.tech.repositoryUrl.trim()) tech.repositoryUrl = d.tech.repositoryUrl.trim();
  if (d.tech.branch.trim()) tech.branch = d.tech.branch.trim();
  if (lines(d.tech.pullRequestLinks).length) tech.pullRequestLinks = lines(d.tech.pullRequestLinks);
  if (lines(d.tech.documentationLinks).length) tech.documentationLinks = lines(d.tech.documentationLinks);
  const out: AiStudioTaskFieldsInput = {};
  if (d.taskType) out.taskType = d.taskType as AiStudioTaskType;
  if (d.complexity) out.complexity = d.complexity as AiStudioComplexity;
  if (d.estimateHours.trim()) out.estimateHours = Number(d.estimateHours);
  if (d.businessObjective.trim()) out.businessObjective = d.businessObjective.trim();
  if (lines(d.acceptanceCriteria).length) out.acceptanceCriteria = lines(d.acceptanceCriteria);
  if (Object.keys(tech).length) out.tech = tech;
  return out;
}

/** A project's repository links typed one per line: "Label https://..." or "https://...". */
export const repositoryLinksOf = (text: string) => text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
  const at = l.search(/https?:\/\//i);
  return at > 0 ? { label: l.slice(0, at).trim(), url: l.slice(at).trim() } : { label: '', url: l };
});

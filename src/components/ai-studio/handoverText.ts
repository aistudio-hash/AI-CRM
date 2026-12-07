import type { AiStudioHandoverDetails, AiStudioTaskDetail } from '../../../shared/contracts';
import { AI_STUDIO_DEV_STAGE_LABELS, AI_STUDIO_TASK_TYPE_LABELS, type AiStudioHandoverInput } from '../../../shared/validation';

/**
 * Phase 10a (plan §25): the words of the AI prompt and of a handover. The prompt is made here, in the browser, from what the task window already
 * shows: nothing is sent to an AI service, and the person copies it into the tool they use. The handover is what was done and what is next,
 * never a private reasoning transcript; the database accepts only its own fields.
 */

/** The fields of the handover form, in the order they are shown, with their labels. summary and nextStep are required. */
export const HANDOVER_FIELDS: { key: keyof Omit<AiStudioHandoverDetails, 'links'>; label: string; rows: number; max: number }[] = [
  { key: 'agent', label: 'AI tool or agent used (optional)', rows: 1, max: 100 },
  { key: 'summary', label: 'Summary of the session', rows: 3, max: 2000 },
  { key: 'plan', label: 'The plan that was followed (optional)', rows: 2, max: 2000 },
  { key: 'done', label: 'Done (optional)', rows: 2, max: 2000 },
  { key: 'pending', label: 'Still pending (optional)', rows: 2, max: 2000 },
  { key: 'files', label: 'Files changed (optional)', rows: 2, max: 2000 },
  { key: 'decisions', label: 'Decisions taken (optional)', rows: 2, max: 2000 },
  { key: 'tests', label: 'Tests run and their results (optional)', rows: 2, max: 2000 },
  { key: 'blockers', label: 'Blockers or open questions (optional)', rows: 2, max: 2000 },
  { key: 'nextStep', label: 'The exact next step', rows: 2, max: 1000 }
];

export type HandoverForm = Record<(typeof HANDOVER_FIELDS)[number]['key'], string> & { links: string };
export const emptyHandover = (): HandoverForm =>
  ({ agent: '', summary: '', plan: '', done: '', pending: '', files: '', decisions: '', tests: '', blockers: '', nextStep: '', links: '' });

/** What is sent: empty fields left out, the links one per line. */
export function handoverPayload(f: HandoverForm, clientRequestId: string): AiStudioHandoverInput {
  const out: Record<string, unknown> = { clientRequestId };
  for (const { key } of HANDOVER_FIELDS) if (f[key].trim()) out[key] = f[key].trim();
  out.summary = f.summary.trim();
  out.nextStep = f.nextStep.trim();
  const links = f.links.split(/\s*\n\s*/).map(l => l.trim()).filter(Boolean);
  if (links.length) out.links = links;
  return out as AiStudioHandoverInput;
}

/** A handover in the history: its fields as label and text, in the form's order (the summary is the entry's note). */
export function handoverLines(details: Record<string, unknown> | null | undefined): { label: string; text: string }[] {
  if (!details) return [];
  const lines: { label: string; text: string }[] = [];
  for (const { key, label } of HANDOVER_FIELDS) {
    if (key === 'summary') continue;
    const v = details[key];
    if (typeof v === 'string' && v.trim()) lines.push({ label: label.replace(/ \(optional\)$/, ''), text: v });
  }
  const links = Array.isArray(details.links) ? details.links.filter((l): l is string => typeof l === 'string') : [];
  if (links.length) lines.push({ label: 'Links', text: links.join('\n') });
  return lines;
}

const section = (title: string, body: string | null | undefined) => (body && body.trim() ? [`## ${title}`, body.trim(), ''] : []);

/**
 * The starting prompt for an AI coding agent, from the task. It tells the agent to follow the repository's own instructions, to plan before
 * coding and to end with a handover in the fields this screen asks for. The person stays responsible for what is merged.
 */
export function taskPrompt(task: AiStudioTaskDetail): string {
  const tech = task.tech ?? {};
  const head = `${task.taskKey ? `${task.taskKey} · ` : ''}${task.title}`;
  const facts = [
    `Project: ${task.projectName}`,
    task.taskType ? `Type: ${AI_STUDIO_TASK_TYPE_LABELS[task.taskType] ?? task.taskType}` : null,
    `Priority: ${task.priority}`,
    task.devStage ? `Stage now: ${AI_STUDIO_DEV_STAGE_LABELS[task.devStage] ?? task.devStage}` : null,
    task.dueDate ? `Due: ${task.dueDate}` : null,
    tech.repositoryUrl ? `Repository: ${tech.repositoryUrl}` : null,
    tech.branch ? `Branch: ${tech.branch}` : null
  ].filter(Boolean).join('\n');
  const criteria = (task.acceptanceCriteria ?? []).map((c, i) => `${i + 1}. ${c.text}`).join('\n');
  const checklist = (task.checklist ?? []).map(c => `- [${c.done ? 'x' : ' '}] ${c.text}`).join('\n');
  const openBlockers = (task.blockers ?? []).filter(b => !b.resolvedAt).map(b => `- ${b.description}`).join('\n');
  const links = [...(tech.pullRequestLinks ?? []), ...(tech.documentationLinks ?? [])].map(l => `- ${l}`).join('\n');
  return [
    `# Task ${head}`, '', facts, '',
    ...section('Business objective', task.businessObjective),
    ...section('Description', task.description),
    ...section('Acceptance criteria', criteria),
    ...section('Existing behaviour', tech.existingBehaviour),
    ...section('Expected behaviour', tech.expectedBehaviour),
    ...section('Technical requirements', tech.technicalRequirements),
    ...section('References', tech.references),
    ...section('Implementation notes', tech.implementationNotes),
    ...section('Checklist', checklist),
    ...section('Open blockers', openBlockers),
    ...section('Links', links),
    '## How to work',
    '- Follow the repository\'s CLAUDE.md and AGENTS.md (and the guides they point to); they win over this prompt.',
    '- Read the existing code for this area first, write a short plan, then make the smallest change that meets the acceptance criteria.',
    '- Do not put secrets, keys, passwords or customer data in code, tests, logs or messages.',
    '- Run the checks the repository asks for and report their real results; say plainly what was not tested.',
    '',
    '## When you stop',
    'End with a handover under these headings: Summary, Plan, Done, Pending, Files changed, Decisions, Tests, Blockers, Next step, Links.',
    'Write what was done and why, not your private reasoning.',
    '',
    `The person working on ${task.taskKey ?? 'this task'} reviews every change and is responsible for what is merged.`
  ].join('\n');
}

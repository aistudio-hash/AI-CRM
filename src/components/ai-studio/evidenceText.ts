import type { AiStudioTaskEvidence, AiStudioTestEvidence } from '../../../shared/contracts';
import { AI_STUDIO_EVIDENCE_MAX_BYTES } from '../../../shared/validation';

/**
 * Phase 5c (20270414001500): the words and checks of the evidence files of a test result, kept apart from the component so they are tested without
 * a browser. The browser's checks only save a wasted upload: the server looks at the stored file and the database checks everything again.
 */
export const EVIDENCE_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf'
};
export const EVIDENCE_ACCEPT = Object.keys(EVIDENCE_TYPES).map(e => `.${e}`).join(',');
export const EVIDENCE_PER_RUN = 10;

/** the type a file is sent as, from its extension; null when it is not accepted */
export const evidenceMime = (fileName: string): string | null => EVIDENCE_TYPES[fileName.split('.').pop()?.toLowerCase() ?? ''] ?? null;

/** why a file cannot be sent, or null when it can */
export function evidenceProblem(file: { name: string; size: number }, already: number): string | null {
  if (!evidenceMime(file.name)) return 'Evidence is a screenshot (PNG, JPEG or WebP) or a PDF. Paste a log into the result\'s output instead.';
  if (file.size === 0) return 'This file is empty.';
  if (file.size > AI_STUDIO_EVIDENCE_MAX_BYTES) return 'The file is larger than 5 MB.';
  if (already >= EVIDENCE_PER_RUN) return `A result can have at most ${EVIDENCE_PER_RUN} evidence files.`;
  return null;
}

/** "340 KB", "1.2 MB" */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const evidenceOf = (all: AiStudioTestEvidence[], runId: string) => all.filter(f => f.runId === runId);

/** an answer the section can draw (anything else is treated as "no files") */
export const isEvidence = (x: unknown): x is AiStudioTaskEvidence =>
  !!x && typeof x === 'object' && Array.isArray((x as AiStudioTaskEvidence).files) && Array.isArray((x as AiStudioTaskEvidence).canAddTo);

// AI Studio Phase 5c, without a database: the evidence files of a test result: which files the screen accepts before it asks for an upload and
// the schema (the server looks at the stored file and the database checks everything again, ai_studio_test_evidence_test.sql).
import { aiStudioEvidenceUploadSchema } from '../../shared/validation.js';
import { EVIDENCE_ACCEPT, evidenceMime, evidenceOf, evidenceProblem, isEvidence, sizeText } from '../../src/components/ai-studio/evidenceText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

// ---- the types
check(evidenceMime('Login.PNG') === 'image/png' && evidenceMime('a.jpeg') === 'image/jpeg' && evidenceMime('a.webp') === 'image/webp'
  && evidenceMime('r.pdf') === 'application/pdf', 'screenshots and PDFs, by extension');
check(evidenceMime('run.exe') === null && evidenceMime('noextension') === null && evidenceMime('page.html') === null && evidenceMime('run.log') === null,
  'anything else is not accepted (a log is pasted into the result instead)');
check(EVIDENCE_ACCEPT === '.png,.jpg,.jpeg,.webp,.pdf', 'the file picker offers them', EVIDENCE_ACCEPT);

// ---- before an upload
check(evidenceProblem({ name: 'a.png', size: 10 }, 0) === null, 'a small screenshot is fine');
check(/screenshot/.test(evidenceProblem({ name: 'a.exe', size: 10 }, 0) ?? ''), 'a wrong type says what is accepted');
check(evidenceProblem({ name: 'a.png', size: 0 }, 0) === 'This file is empty.', 'an empty file');
check(evidenceProblem({ name: 'a.png', size: 5 * 1024 * 1024 + 1 }, 0) === 'The file is larger than 5 MB.', 'over 5 MB');
check(/at most 10/.test(evidenceProblem({ name: 'a.png', size: 10 }, 10) ?? ''), 'at most 10 a result');

// ---- the schema (the same rules on the server)
check(aiStudioEvidenceUploadSchema.safeParse({ fileName: 'login.png', mimeType: 'image/png', sizeBytes: 2048 }).success, 'a file the server takes');
check(aiStudioEvidenceUploadSchema.safeParse({ fileName: 'report.pdf', mimeType: 'application/pdf', sizeBytes: '20' }).success, 'a PDF, the size as text');
check(!aiStudioEvidenceUploadSchema.safeParse({ fileName: 'run.log', mimeType: 'text/plain', sizeBytes: 20 }).success, 'not a text file');
check(!aiStudioEvidenceUploadSchema.safeParse({ fileName: 'x.html', mimeType: 'text/html', sizeBytes: 20 }).success, 'no other type');
check(!aiStudioEvidenceUploadSchema.safeParse({ fileName: 'x.png', mimeType: 'image/png', sizeBytes: 5 * 1024 * 1024 + 1 }).success, 'no more than 5 MB');
check(!aiStudioEvidenceUploadSchema.safeParse({ fileName: 'x.png', mimeType: 'image/png', sizeBytes: 20, runId: 'x' }).success, 'the result is the address, not the body');
check(!aiStudioEvidenceUploadSchema.safeParse({ fileName: ' ', mimeType: 'image/png', sizeBytes: 20 }).success, 'a file has a name');

// ---- the words
check(sizeText(900) === '900 B' && sizeText(340 * 1024) === '340 KB' && sizeText(1.25 * 1024 * 1024) === '1.3 MB', 'sizes in words');
const files = [{ id: 'f1', runId: 'r1', name: 'a.png', mime: 'image/png', size: 1, uploadedByName: null, uploadedAt: '2026-12-06T10:00:00Z' },
  { id: 'f2', runId: 'r2', name: 'b.png', mime: 'image/png', size: 1, uploadedByName: null, uploadedAt: '2026-12-06T10:00:00Z' }];
check(evidenceOf(files, 'r2').map(f => f.id).join() === 'f2', 'the files of one result');
check(isEvidence({ files: [], canAddTo: [] }) && !isEvidence(null) && !isEvidence([]) && !isEvidence({ files: [] }), 'an unexpected answer is not drawn');

console.log(`=== AI STUDIO TEST EVIDENCE UNIT CHECKS PASSED (${passed}) ===`);

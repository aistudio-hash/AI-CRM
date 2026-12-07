import React, { createContext, useContext, useRef, useState } from 'react';
import { ExternalLink, FileText, Loader2, Paperclip } from 'lucide-react';
import type { AiStudioTaskEvidence } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { looksLike } from '../../lib/checklistUpload';
import { uploadToTicket } from '../../lib/uploadToTicket';
import { EVIDENCE_ACCEPT, evidenceMime, evidenceOf, evidenceProblem, sizeText } from './evidenceText';
import { dateTimeText } from './ui';

/**
 * Phase 5c (20270414001500): the evidence files of one recorded test result. Only the person who recorded a result adds files to it (the database
 * says which results: `canAddTo`), while the task is open; whoever may open the task reads them. Files are private and open through a link that
 * works for 2 minutes. A file is only ever added: a result stays as it was recorded. Before the migration the section has no evidence at all.
 */
export interface EvidenceState { data: AiStudioTaskEvidence | null; reload: () => void }
export const EvidenceContext = createContext<EvidenceState>({ data: null, reload: () => undefined });

export const RunEvidence: React.FC<{ runId: string }> = ({ runId }) => {
  const { data, reload } = useContext(EvidenceContext);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState('');
  const [error, setError] = useState('');
  const pick = useRef<HTMLInputElement>(null);
  if (!data) return null;
  const files = evidenceOf(data.files, runId);
  const canAdd = data.canAddTo.includes(runId);
  if (!files.length && !canAdd) return null;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    const problem = evidenceProblem(file, files.length);
    const mime = evidenceMime(file.name);
    if (problem || !mime) { setError(problem ?? 'This file cannot be added.'); return; }
    setBusy(true);
    let id: string | null = null;
    try {
      if (!(await looksLike(file, mime))) throw new Error(`${file.name} is not a real ${file.name.split('.').pop()?.toUpperCase()} file.`);
      const ticket = await aiStudioApi.beginEvidence(runId, { fileName: file.name, mimeType: mime, sizeBytes: file.size });
      id = ticket.attachment.id;
      await uploadToTicket(ticket, file, mime);
      await aiStudioApi.completeEvidence(id);
      id = null;
      reload();
    } catch (e) {
      setError(userMessage(e));
      if (id) void aiStudioApi.abortEvidence(id).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };
  const open = async (fileId: string) => {
    setOpening(fileId);
    setError('');
    try {
      const r = await aiStudioApi.evidenceUrl(fileId, 'view');
      window.open(r.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setOpening('');
    }
  };
  return (
    <div className="mt-1.5 space-y-1" data-testid="test-evidence">
      {files.length > 0 && (
        <ul className="space-y-0.5">
          {files.map(f => (
            <li key={f.id} className="flex min-w-0 items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
              <button type="button" className="min-w-0 truncate text-left font-semibold text-blue-700 hover:underline" onClick={() => void open(f.id)}
                disabled={opening === f.id} aria-label={`Open ${f.name}`}>
                {f.name}
              </button>
              {opening === f.id ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden /> : <ExternalLink className="h-3 w-3 shrink-0 text-slate-400" aria-hidden />}
              <span className="shrink-0 text-slate-400">{sizeText(f.size)} · {f.uploadedByName ?? 'someone'} · {dateTimeText(f.uploadedAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {canAdd && (
        <>
          <input ref={pick} type="file" accept={EVIDENCE_ACCEPT} hidden data-testid="test-evidence-file" aria-label="Evidence file"
            onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline disabled:opacity-60" onClick={() => pick.current?.click()}
            disabled={busy} data-testid="test-evidence-add">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Paperclip className="h-3.5 w-3.5" aria-hidden />}
            {busy ? 'Uploading…' : 'Add evidence'}
          </button>
          <span className="ml-1 text-[11px] text-slate-500">Screenshot or PDF, up to 5 MB. Stored privately.</span>
        </>
      )}
      {error && <p role="alert" className="text-rose-700">{error}</p>}
    </div>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, FileText, Loader2, Upload } from 'lucide-react';
import type { PaymentProof } from '../../../shared/contracts';
import { RECHARGE_MAX_FILE_BYTES } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { pipelineApi } from '../../lib/api/endpoints';
import { looksLike } from '../../lib/checklistUpload';
import { uploadToTicket } from '../../lib/uploadToTicket';
import { ErrorBanner, btn } from '../team-member/pipeline/shared';
import { fmtDate } from './PaymentBits';

const PROOF_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', pdf: 'application/pdf' };
const ACCEPT = Object.keys(PROOF_TYPES).map(e => `.${e}`).join(',');

/**
 * The proof (screenshot or PDF) of what the customer paid. Sales adds it before sending the customer to Accounts (mandatory); Accounts sees the same
 * files and can add its own. Files are private: they open through a link that works for 2 minutes, issued only if the database allows it.
 * `onChange` tells the parent how many proofs exist, so it can keep its own Send button honest (the database checks again).
 */
export const PaymentProofPanel: React.FC<{
  customerId: string;
  canAdd: boolean;
  /** Accounts only: attach the new file to this recorded payment */
  paymentId?: string | null;
  /** only the proofs that belong to the request being worked on (not those of an earlier, returned request) */
  onlyOpen?: boolean;
  onChange?: (proofs: PaymentProof[]) => void;
  title?: string;
}> = ({ customerId, canAdd, paymentId = null, onlyOpen = false, onChange, title = 'Payment proof' }) => {
  const [proofs, setProofs] = useState<PaymentProof[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const notify = useRef(onChange);
  notify.current = onChange;

  const load = useCallback(async () => {
    try {
      const all = await pipelineApi.paymentProofs(customerId);
      // a returned request's proofs stay in the history; the new send needs a new proof
      const shown = onlyOpen ? all.filter(p => !p.requestId) : all;
      setProofs(all);
      notify.current?.(shown);
    } catch (e) {
      setError(errorMessage(e));
      setProofs([]);
    }
  }, [customerId, onlyOpen]);
  useEffect(() => { void load(); }, [load]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const mime = PROOF_TYPES[ext];
    if (!mime) return setError('The payment proof must be an image (PNG, JPEG or WebP) or a PDF.');
    if (file.size === 0) return setError('This file is empty.');
    if (file.size > RECHARGE_MAX_FILE_BYTES) return setError('The file is larger than 5 MB.');
    setBusy(true);
    let id: string | null = null;
    try {
      if (!(await looksLike(file, mime))) throw new Error(`${file.name} is not a real ${ext.toUpperCase()} file.`);
      const ticket = await pipelineApi.beginPaymentProof(customerId, { fileName: file.name, mimeType: mime, sizeBytes: file.size, ...(paymentId ? { paymentId } : {}) });
      id = ticket.attachment.id;
      await uploadToTicket(ticket, file, mime);
      await pipelineApi.completePaymentProof(id);
      id = null;
      await load();
    } catch (e) {
      setError(errorMessage(e));
      if (id) void pipelineApi.abortPaymentProof(id).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  const open = async (p: PaymentProof) => {
    setOpening(p.id);
    setError('');
    try {
      const r = await pipelineApi.paymentProofUrl(p.id, 'view');
      window.open(r.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setOpening(null);
    }
  };

  const shown = proofs ? (onlyOpen ? proofs.filter(p => !p.requestId) : proofs) : null;
  return (
    <section aria-label={title} className="rounded-xl border border-slate-200 bg-slate-50 p-3" data-testid="payment-proofs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-slate-800">{title}</h3>
        {canAdd && (
          <>
            <input ref={pick} type="file" accept={ACCEPT} hidden data-testid="payment-proof-file" onChange={e => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" className={btn.secondary} onClick={() => pick.current?.click()} disabled={busy}>
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Upload className="w-3.5 h-3.5" aria-hidden />} {busy ? 'Uploading…' : 'Upload proof'}
            </button>
          </>
        )}
      </div>
      <p className="mt-1 text-[11px] text-slate-500">Screenshot or PDF of the payment (PNG, JPEG, WebP or PDF, up to 5 MB). Stored privately; Accounts uses it to check the payment.</p>
      {error && <div className="mt-2"><ErrorBanner message={error} /></div>}
      {shown === null ? (
        <p className="mt-2 text-xs text-slate-500">Loading…</p>
      ) : shown.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500" data-testid="payment-proofs-empty">{canAdd ? 'No proof uploaded yet.' : 'No proof has been uploaded.'}</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-200">
          {shown.map(p => (
            <li key={p.id} className="flex items-center justify-between gap-2 py-1.5">
              <div className="min-w-0 flex items-center gap-2">
                <FileText className="w-4 h-4 text-slate-400 shrink-0" aria-hidden />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 truncate">{p.name}</div>
                  <div className="text-[11px] text-slate-500">{p.source === 'ACCOUNTS' ? 'Added by Accounts' : 'Added by Sales'}{p.uploadedBy ? ` (${p.uploadedBy})` : ''} · {fmtDate(p.uploadedAt)}</div>
                </div>
              </div>
              <button type="button" className={btn.secondary} onClick={() => void open(p)} disabled={opening === p.id} aria-label={`Open ${p.name}`}>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden /> Open
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

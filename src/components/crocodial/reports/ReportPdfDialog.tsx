import React, { useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { crocReportApi } from '../../../lib/api/crocodialReports';
import { savePdf } from '../../../lib/api/designStudioWeekly';
import { errorMessage } from '../../../lib/api/client';
import { pdfObjectUrl } from './format';
import { ui } from '../ui';

/**
 * Opens one submitted report's PDF inside the CRM. The file is fetched through the API (which asks the database whether this person may open it, and
 * verifies the file's checksum), shown from a Blob in a frame, and dropped when the dialog closes. Nothing is cached or put in a public link.
 */
export const ReportPdfDialog: React.FC<{ id: string; title: string; onClose: () => void }> = ({ id, title, onClose }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let live = true;
    let made: string | null = null;
    crocReportApi.file(id, 'VIEW').then(f => {
      if (!live) return;
      made = pdfObjectUrl(f);
      setUrl(made);
      setName(f.fileName);
    }).catch(e => live && setError(errorMessage(e)));
    return () => { live = false; if (made) URL.revokeObjectURL(made); };
  }, [id]);
  useEffect(() => {
    closeRef.current?.focus();
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [onClose]);
  const download = async () => {
    setBusy(true);
    try { savePdf(await crocReportApi.file(id, 'DOWNLOAD')); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3" role="dialog" aria-modal="true" aria-label={title} data-testid="croc-report-dialog">
      <div className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
          <h2 className="min-w-0 truncate text-sm font-bold text-slate-900">{title}</h2>
          <div className="flex items-center gap-2">
            <button type="button" className={ui.btn.secondarySm} onClick={download} disabled={busy || !!error}><Download className="h-3.5 w-3.5" aria-hidden /> Download</button>
            <button type="button" ref={closeRef} className={ui.btn.ghostSm} onClick={onClose} aria-label="Close"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-slate-100">
          {error ? <p className="m-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800" role="alert">{error}</p> : null}
          {!url && !error ? <p className="m-4 text-xs text-slate-500" role="status">Opening the report…</p> : null}
          {url ? <iframe title={name || title} src={url} className="h-full w-full border-0" data-testid="croc-report-frame" /> : null}
        </div>
      </div>
    </div>
  );
};
export default ReportPdfDialog;

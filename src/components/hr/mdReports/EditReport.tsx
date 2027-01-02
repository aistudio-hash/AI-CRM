import React, { useRef, useState } from 'react';
import { Loader2, Save, Upload } from 'lucide-react';
import { hrMdReportUpdateSchema, hrMdReportUploadSchema, type HrMdReport } from '../../../../shared/hrMdReports';
import { hrMdReportsApi } from '../../../lib/api/hrMdReports';
import { errorMessage } from '../../../lib/api/client';
import { toast } from '../../../lib/feedback/feedbackStore';
import { SideDrawer } from '../../common/SideDrawer';
import { sizeText } from '../../ai-studio/evidenceText';
import { hrBtn } from '../hrUi';
import { REPORT_ACCEPT, reportFileProblem, reportMime, typeText, uploadReportFile } from './reportFile';

const input = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300';

/** Edits a sent report (20270720000100). It stays the same report: the Super Admin sees the new version in its place. */
export const EditReport: React.FC<{ report: HrMdReport; onClose: () => void; onSaved: () => void }> = ({ report, onClose, onSaved }) => {
  const [title, setTitle] = useState(report.title);
  const [note, setNote] = useState(report.note ?? '');
  const [url, setUrl] = useState(report.url ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const close = () => { if (!busy) onClose(); };

  const choose = (f: File | undefined) => {
    if (!f) return;
    const problem = reportFileProblem(f);
    setError(problem ?? '');
    if (!problem) setFile(f);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const body = file
      ? hrMdReportUploadSchema.safeParse({ title, note, fileName: file.name, mimeType: reportMime(file.name), sizeBytes: file.size })
      : hrMdReportUpdateSchema.safeParse({ title, note, ...(report.kind === 'LINK' ? { url } : {}) });
    if (!body.success) { setError(body.error.issues[0].message); return; }
    setBusy(true);
    try {
      if ('mimeType' in body.data) {
        const upload = body.data;
        await uploadReportFile(file!, upload.mimeType, () => hrMdReportsApi.beginReplace(report.id, upload));
      } else await hrMdReportsApi.update(report.id, body.data);
      toast.success('The report was updated. The Super Admin sees the new version.');
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <SideDrawer title="Edit report" subtitle={typeText(report)} onClose={close}>
      <form onSubmit={save} className="space-y-4 px-5 py-4" noValidate>
        <label className="block text-xs font-semibold text-slate-700">Report title
          <input className={input} value={title} maxLength={150} disabled={busy} onChange={e => setTitle(e.target.value)} />
        </label>
        <label className="block text-xs font-semibold text-slate-700">Note for the Super Admin (optional)
          <textarea className={input} rows={4} value={note} maxLength={2000} disabled={busy} onChange={e => setNote(e.target.value)} />
        </label>
        {report.kind === 'LINK' ? (
          <label className="block text-xs font-semibold text-slate-700">Google Sheet link
            <input type="url" inputMode="url" className={input} value={url} disabled={busy} onChange={e => setUrl(e.target.value)} />
            <span className="mt-1 block font-normal text-slate-500">If you change the link, share the new sheet with the Super Admin's Google account first.</span>
          </label>
        ) : (
          <div>
            <p className="text-xs font-semibold text-slate-700">{file ? 'New file' : 'Current file'}</p>
            <input ref={picker} type="file" hidden accept={REPORT_ACCEPT} aria-label="New report file" data-testid="replace-file" onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }} />
            <div className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
              <p className="break-words text-sm font-semibold text-slate-800">{file?.name ?? report.fileName} <span className="font-normal text-slate-500">{sizeText(file?.size ?? report.sizeBytes ?? 0)}</span></p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={hrBtn.secondary} disabled={busy} onClick={() => picker.current?.click()}><Upload className="w-4 h-4" aria-hidden /> {file ? 'Choose another file' : 'Replace file'}</button>
                {file && <button type="button" className={hrBtn.ghost} disabled={busy} onClick={() => setFile(null)}>Keep the current file</button>}
              </div>
            </div>
            <p className="mt-1 text-xs text-slate-500">Excel (.xlsx, .xls), CSV or PDF, up to 10 MB</p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" className={hrBtn.primary} disabled={busy}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Save className="w-4 h-4" aria-hidden />} {busy ? 'Saving…' : 'Save changes'}
          </button>
          <button type="button" className={hrBtn.secondary} disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </SideDrawer>
  );
};

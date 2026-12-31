import React, { useRef, useState } from 'react';
import { FileUp, Link2, Loader2, Send, Upload, X } from 'lucide-react';
import { HR_MD_REPORT_EXTENSIONS, HR_MD_REPORT_MAX_BYTES, hrMdReportLinkSchema, hrMdReportUploadSchema } from '../../../../shared/hrMdReports';
import { hrMdReportsApi } from '../../../lib/api/hrMdReports';
import { errorMessage } from '../../../lib/api/client';
import { looksLike } from '../../../lib/checklistUpload';
import { uploadToTicket } from '../../../lib/uploadToTicket';
import { toast } from '../../../lib/feedback/feedbackStore';
import { sizeText } from '../../ai-studio/evidenceText';
import { hrBtn, hrCard, HrPageHeader } from '../hrUi';
import { ReportList } from './ReportList';

const mimeOf = (name: string) => HR_MD_REPORT_EXTENSIONS[name.split('.').pop()?.toLowerCase() ?? ''];
const input = 'mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300';

/**
 * HR > Submit Reports to Super Admin (20270719000100): the named HR member (Simran Kumari) uploads an Excel, CSV or PDF file, or pastes the link of a
 * Google Sheet, and sends it. Nothing reaches the Super Admin before "Send to Super Admin". The database decides who may send.
 */
const SubmitReports: React.FC = () => {
  const [mode, setMode] = useState<'file' | 'link'>('file');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(0);
  const picker = useRef<HTMLInputElement>(null);

  const choose = (f: File | undefined) => {
    if (!f) return;
    setError('');
    if (!mimeOf(f.name)) { setError('Upload an Excel file (.xlsx, .xls), a CSV or a PDF.'); return; }
    if (!f.size) { setError('This file is empty.'); return; }
    if (f.size > HR_MD_REPORT_MAX_BYTES) { setError('The file can be at most 10 MB.'); return; }
    setFile(f);
    if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, '').slice(0, 150));
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (mode === 'file' && !file) { setError('Choose the file to send.'); return; }
    const body = mode === 'link'
      ? hrMdReportLinkSchema.safeParse({ title, note, url })
      : hrMdReportUploadSchema.safeParse({ title, note, fileName: file!.name, mimeType: mimeOf(file!.name), sizeBytes: file!.size });
    if (!body.success) { setError(body.error.issues[0].message); return; }
    setBusy(true);
    let pending: string | null = null;
    try {
      if ('url' in body.data) await hrMdReportsApi.sendLink(body.data);
      else {
        const mime = body.data.mimeType;
        if (!(await looksLike(file!, mime))) throw new Error(`${file!.name} is not a real ${file!.name.split('.').pop()?.toUpperCase()} file.`);
        const ticket = await hrMdReportsApi.beginUpload(body.data);
        pending = ticket.attachment.id;
        await uploadToTicket(ticket, file!, mime);
        await hrMdReportsApi.completeUpload(pending);
        pending = null;
      }
      toast.success('The report was sent to the Super Admin.');
      setTitle(''); setNote(''); setUrl(''); setFile(null);
      setSent(n => n + 1);
    } catch (err) {
      setError(errorMessage(err));
      if (pending) void hrMdReportsApi.abortUpload(pending).catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <HrPageHeader icon={Send} title="Submit Reports to Super Admin" subtitle="Upload an Excel, CSV or PDF file, or paste a Google Sheet link. Only the Super Admin and you can open it." />
      <form onSubmit={send} className={`${hrCard} p-4 sm:p-5 space-y-4`} noValidate>
        <div role="radiogroup" aria-label="What to send" className="inline-flex rounded-lg border border-slate-200 p-1">
          {([['file', 'Upload a file', FileUp], ['link', 'Google Sheet link', Link2]] as const).map(([m, label, Icon]) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} disabled={busy} onClick={() => { setMode(m); setError(''); }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-semibold ${mode === m ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
              <Icon className="w-4 h-4" aria-hidden /> {label}
            </button>
          ))}
        </div>
        {mode === 'file' ? (
          <div>
            <input ref={picker} type="file" hidden accept=".xlsx,.xls,.csv,.pdf" aria-label="Report file" data-testid="report-file"
              onChange={e => { choose(e.target.files?.[0]); e.target.value = ''; }} />
            {file ? (
              <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <FileUp className="h-5 w-5 shrink-0 text-blue-600" aria-hidden />
                <p className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{file.name} <span className="font-normal text-slate-500">{sizeText(file.size)}</span></p>
                <button type="button" className={hrBtn.icon} disabled={busy} aria-label="Remove the file" onClick={() => setFile(null)}><X className="w-4 h-4" aria-hidden /></button>
              </div>
            ) : (
              <button type="button" disabled={busy} onClick={() => picker.current?.click()} onDragOver={e => e.preventDefault()}
                onDrop={e => { e.preventDefault(); choose(e.dataTransfer.files?.[0]); }}
                className="w-full rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center hover:border-blue-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300">
                <Upload className="mx-auto h-7 w-7 text-blue-600" aria-hidden />
                <span className="mt-2 block text-sm font-semibold text-slate-800">Choose a file or drop it here</span>
                <span className="mt-1 block text-xs text-slate-500">Excel (.xlsx, .xls), CSV or PDF, up to 10 MB</span>
              </button>
            )}
          </div>
        ) : (
          <label className="block text-xs font-semibold text-slate-700">Google Sheet link
            <input type="url" inputMode="url" className={input} value={url} disabled={busy} placeholder="https://docs.google.com/spreadsheets/…" onChange={e => setUrl(e.target.value)} />
            <span className="mt-1 block font-normal text-slate-500">In Google Sheets, first share it with the Super Admin's Google account. The CRM cannot give access to it.</span>
          </label>
        )}
        <label className="block text-xs font-semibold text-slate-700">Report title
          <input className={input} value={title} maxLength={150} disabled={busy} onChange={e => setTitle(e.target.value)} />
        </label>
        <label className="block text-xs font-semibold text-slate-700">Note for the Super Admin (optional)
          <textarea className={input} rows={3} value={note} maxLength={2000} disabled={busy} onChange={e => setNote(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <button type="submit" className={hrBtn.primary} disabled={busy}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Send className="w-4 h-4" aria-hidden />} {busy ? 'Sending…' : 'Send to Super Admin'}
        </button>
      </form>
      <ReportList view="sent" reloadKey={sent} />
    </div>
  );
};
export default SubmitReports;

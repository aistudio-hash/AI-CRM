import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Eye, FileImage, FileText, Inbox, Loader2, Trash2, Upload, X } from 'lucide-react';
import { DESIGN_INVOICE_EXTENSIONS, DESIGN_INVOICE_MAX_BYTES, designInvoiceUploadSchema, type DesignInvoice, type DesignInvoiceList } from '../../../shared/designInvoices';
import { designInvoicesApi } from '../../lib/api/designInvoices';
import { errorMessage } from '../../lib/api/client';
import { looksLike } from '../../lib/checklistUpload';
import { useLatestRequest } from '../../lib/latestRequest';
import { uploadToTicket } from '../../lib/uploadToTicket';
import { sizeText } from '../ai-studio/evidenceText';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { PageTitle } from '../layout/shell';
import { btn, Card, Dialog, ErrorBanner, Field, inputCls, Spinner, useDebounced } from '../team-member/pipeline/shared';

interface Draft { key: string; file: File; title: string; invoiceNumber: string; clientName: string; invoiceDate: string; error?: string; busy?: boolean }
const mimeOf = (name: string) => DESIGN_INVOICE_EXTENSIONS[name.split('.').pop()?.toLowerCase() ?? ''];
const dateText = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
function fileProblem(f: File): string | null {
  if (!mimeOf(f.name)) return 'only PDF, JPG and PNG files can be uploaded';
  if (!f.size) return 'this file is empty';
  return f.size > DESIGN_INVOICE_MAX_BYTES ? 'a file can be at most 10 MB' : null;
}

/**
 * Upload Invoice (20270722000100): Amuwa Design Studio's own invoice documents, for its Department Head and the Super Admin. Storage only: nothing
 * here creates or changes an Accounts invoice. The database decides who may open it.
 */
const DesignInvoices: React.FC = () => {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<DesignInvoiceList | null>(null);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [busyId, setBusyId] = useState('');
  const [viewing, setViewing] = useState<{ invoice: DesignInvoice; url: string } | null>(null);
  const latest = useLatestRequest();

  const load = useCallback(async () => {
    const isLatest = latest();
    try {
      const d = await designInvoicesApi.list(page, q);
      if (!isLatest()) return;
      setError('');
      // the last invoice of the last page was deleted: show the page before it
      if (!d.rows.length && page > 1) setPage(p => p - 1); else setData(d);
    } catch (e) { if (isLatest()) setError(errorMessage(e)); }
  }, [page, q, latest]);
  useEffect(() => { void load(); }, [load]);

  const choose = (files: FileList | null | undefined) => {
    const list = Array.from(files ?? []);
    if (!list.length || uploading) return;
    setRejected(list.flatMap(f => { const p = fileProblem(f); return p ? [`${f.name}: ${p}.`] : []; }));
    setDrafts(d => [...d, ...list.filter(f => !fileProblem(f)).map(file => ({ key: crypto.randomUUID(), file, title: file.name.replace(/\.[^.]+$/, '').slice(0, 150), invoiceNumber: '', clientName: '', invoiceDate: '' }))]);
  };
  const edit = (key: string, patch: Partial<Draft>) => setDrafts(d => d.map(x => (x.key === key ? { ...x, ...patch } : x)));

  const uploadOne = async (d: Draft) => {
    const mime = mimeOf(d.file.name);
    const body = designInvoiceUploadSchema.safeParse({ title: d.title, invoiceNumber: d.invoiceNumber, clientName: d.clientName, invoiceDate: d.invoiceDate, fileName: d.file.name, mimeType: mime, sizeBytes: d.file.size });
    if (!body.success) throw new Error(body.error.issues[0].message);
    if (!(await looksLike(d.file, mime))) throw new Error('This is not a real PDF, JPG or PNG file.');
    const ticket = await designInvoicesApi.beginUpload(body.data);
    try {
      await uploadToTicket(ticket, d.file, mime);
      await designInvoicesApi.completeUpload(ticket.attachment.id);
    } catch (e) {
      void designInvoicesApi.abortUpload(ticket.attachment.id).catch(() => undefined);
      throw e;
    }
  };
  // one after another; a file that fails stays in the list with its reason, the others are stored
  const uploadAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploading || !drafts.length) return;
    setUploading(true); setRejected([]);
    let done = 0;
    for (const d of drafts) {
      edit(d.key, { busy: true, error: undefined });
      try { await uploadOne(d); done++; setDrafts(x => x.filter(y => y.key !== d.key)); } catch (err) { edit(d.key, { busy: false, error: errorMessage(err) }); }
    }
    setUploading(false);
    if (done) { toast.success(`${done} invoice${done === 1 ? '' : 's'} uploaded.`); if (page === 1) void load(); else setPage(1); }
  };

  const open = async (r: DesignInvoice, action: 'view' | 'download') => {
    if (busyId) return;
    setBusyId(r.id); setError('');
    try {
      const { url } = await designInvoicesApi.open(r.id, action);
      if (action === 'view') setViewing({ invoice: r, url }); else window.location.assign(url);   // the link answers as an attachment: the page stays
    } catch (e) { setError(errorMessage(e)); } finally { setBusyId(''); }
  };
  const remove = async (r: DesignInvoice) => {
    if (busyId || !(await confirmAction({ title: 'Delete this invoice?', description: `“${r.title}” (${r.fileName}) is removed for good. This cannot be undone.`, confirmLabel: 'Delete invoice', variant: 'destructive' }))) return;
    setBusyId(r.id); setError('');
    try { await designInvoicesApi.remove(r.id); toast.success('The invoice was deleted.'); } catch (e) { setError(errorMessage(e)); } finally { setBusyId(''); void load(); }
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <div className="space-y-5" data-testid="design-invoices">
      <PageTitle title="Upload Invoice" subtitle="Store Amuwa Design Studio’s invoices. Only its Department Head and the Super Admin can open them." />
      <form onSubmit={uploadAll} noValidate>
        <Card className="p-4 sm:p-5 space-y-4">
          <input ref={picker} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png" aria-label="Invoice files" data-testid="invoice-files" onChange={e => { choose(e.target.files); e.target.value = ''; }} />
          <div onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); choose(e.dataTransfer.files); }} data-testid="invoice-drop"
            className={`rounded-xl border-2 border-dashed px-4 py-8 text-center ${over ? 'border-indigo-400 bg-indigo-50' : 'border-slate-300 bg-slate-50'}`}>
            <Upload className="mx-auto h-7 w-7 text-indigo-600" aria-hidden />
            <p className="mt-2 text-sm font-semibold text-slate-800">Choose files or drag and drop</p>
            <p className="mt-1 text-xs text-slate-500">PDF, JPG, PNG · Multiple files supported · up to 10 MB each</p>
            <button type="button" className={`${drafts.length ? btn.secondary : btn.primary} mt-3`} disabled={uploading} onClick={() => picker.current?.click()}>Select Invoices</button>
          </div>
          {rejected.length > 0 && <ErrorBanner message={rejected.join(' ')} />}
          {drafts.map(d => (
            <fieldset key={d.key} disabled={uploading} data-testid="invoice-draft" className={`rounded-xl border p-3 space-y-3 ${d.error ? 'border-rose-200 bg-rose-50/40' : 'border-slate-200'}`}>
              <div className="flex items-center gap-2 text-xs">
                {d.busy ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-indigo-600" aria-label="Uploading" /> : <FileText className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden />}
                <p className="min-w-0 flex-1 truncate font-semibold text-slate-800">{d.file.name} <span className="font-normal text-slate-500">{sizeText(d.file.size)}</span></p>
                <button type="button" aria-label={`Remove ${d.file.name}`} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" onClick={() => setDrafts(x => x.filter(y => y.key !== d.key))}><X className="h-4 w-4" aria-hidden /></button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Invoice title" required htmlFor={`t${d.key}`}><input id={`t${d.key}`} className={inputCls} maxLength={150} value={d.title} onChange={e => edit(d.key, { title: e.target.value })} /></Field>
                <Field label="Invoice number (optional)" htmlFor={`n${d.key}`}><input id={`n${d.key}`} className={inputCls} maxLength={60} value={d.invoiceNumber} onChange={e => edit(d.key, { invoiceNumber: e.target.value })} /></Field>
                <Field label="Client name (optional)" htmlFor={`c${d.key}`}><input id={`c${d.key}`} className={inputCls} maxLength={150} value={d.clientName} onChange={e => edit(d.key, { clientName: e.target.value })} /></Field>
                <Field label="Invoice date (optional)" htmlFor={`d${d.key}`}><input id={`d${d.key}`} type="date" className={inputCls} value={d.invoiceDate} onChange={e => edit(d.key, { invoiceDate: e.target.value })} /></Field>
              </div>
              {d.error && <p role="alert" className="text-xs text-rose-700">{d.error}</p>}
            </fieldset>
          ))}
          {drafts.length > 0 && <div className="flex justify-end"><button type="submit" className={btn.primary} disabled={uploading}>{uploading ? 'Uploading…' : `Upload ${drafts.length} invoice${drafts.length === 1 ? '' : 's'}`}</button></div>}
        </Card>
      </form>

      <section aria-label="Uploaded Invoices">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
            <div><h2 className="text-sm font-bold text-slate-900">Uploaded Invoices</h2>{data && <p className="text-xs text-slate-500" data-testid="invoice-count">{data.total} invoice{data.total === 1 ? '' : 's'}</p>}</div>
            <input type="search" aria-label="Search invoices" placeholder="Search title, number or client" className={`${inputCls} sm:!w-64`} value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
          </div>
          {error && <div className="p-4"><ErrorBanner message={error} onRetry={() => void load()} /></div>}
          {!data ? !error && <Spinner /> : data.rows.length === 0 ? (
            <div className="p-8 text-center"><Inbox className="mx-auto h-8 w-8 text-slate-300" aria-hidden /><p className="mt-2 text-sm text-slate-600">{q ? 'No invoice matches.' : 'No invoices uploaded yet.'}</p></div>
          ) : (
            <ul className="divide-y divide-slate-100">{data.rows.map(r => {
              const Icon = r.mimeType === 'application/pdf' ? FileText : FileImage;
              return (
                <li key={r.id} data-testid="invoice-row" className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <Icon className="hidden h-5 w-5 shrink-0 text-indigo-600 sm:block" aria-hidden />
                  <div className="min-w-0 flex-1 text-xs text-slate-500">
                    <p className="break-words text-sm font-semibold text-slate-900">{r.title}</p>
                    <p>Uploaded: {dateText(r.uploadedAt)} by {r.uploaderName}</p>
                    <p className="break-words">{[r.invoiceNumber && `No. ${r.invoiceNumber}`, r.clientName, r.invoiceDate && `Dated ${dateText(r.invoiceDate)}`, `${r.fileName} (${sizeText(r.sizeBytes)})`].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={btn.secondary} disabled={!!busyId} aria-label={`View ${r.title}`} onClick={() => void open(r, 'view')}><Eye className="h-3.5 w-3.5" aria-hidden /> View</button>
                    <button type="button" className={btn.secondary} disabled={!!busyId} aria-label={`Download ${r.title}`} onClick={() => void open(r, 'download')}><Download className="h-3.5 w-3.5" aria-hidden /> Download</button>
                    <button type="button" className={btn.danger} disabled={!!busyId} aria-label={`Delete ${r.title}`} onClick={() => void remove(r)}><Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete</button>
                  </div>
                </li>
              );
            })}</ul>
          )}
          {pages > 1 && (
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 p-3 text-xs text-slate-600">
              <button type="button" className={btn.secondary} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>Page {page} of {pages}
              <button type="button" className={btn.secondary} disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Next</button>
            </div>
          )}
        </Card>
      </section>
      {viewing && (
        <Dialog title={viewing.invoice.title} description={viewing.invoice.fileName} onClose={() => setViewing(null)} wide>
          {viewing.invoice.mimeType === 'application/pdf'
            ? <iframe title={`Preview of ${viewing.invoice.title}`} src={viewing.url} className="h-[70vh] w-full rounded-xl border border-slate-200 bg-slate-50" />
            : <img src={viewing.url} alt={viewing.invoice.title} className="mx-auto max-h-[70vh] rounded-xl border border-slate-200 object-contain" />}
          <div className="flex justify-end gap-2">
            {/* phones show only the first page of a PDF in a frame, or nothing */}
            <a href={viewing.url} target="_blank" rel="noopener noreferrer" className={btn.secondary}>Open in a new tab</a>
            <button type="button" className={btn.secondary} onClick={() => void open(viewing.invoice, 'download')}><Download className="h-3.5 w-3.5" aria-hidden /> Download</button>
          </div>
        </Dialog>
      )}
    </div>
  );
};
export default DesignInvoices;

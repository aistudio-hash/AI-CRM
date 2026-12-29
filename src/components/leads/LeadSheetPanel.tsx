import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, ExternalLink, KeyRound, RefreshCw, Unlink } from 'lucide-react';
import { LEAD_SHEET_COLUMNS, LEAD_SHEET_KEY_COLUMN, LEAD_SHEET_RESULT_COLUMNS, type LeadSheetStatus, type LeadSheetUploadStatus } from '../../../shared/leadSheet';
import { leadSheetApi } from '../../lib/api/endpoints';
import { userMessage } from '../../lib/feedback/errors';
import { buildLeadSheetScript } from '../../lib/leadSheetScript';
import { saveBlob, writeXlsx } from '../../lib/xlsxWriter';
import { confirmAction } from '../feedback/AppFeedback';
import { btn, ErrorBanner, Pill, Spinner } from '../team-member/pipeline/shared';

/**
 * Upload Leads from Google Sheets (docs/PERSONAL_LEAD_SHEET.md): the four steps, the person's key (shown once), and what their sheet has uploaded.
 * The uploading itself happens in the sheet ("Amuwa CRM" menu); this window never receives the leads.
 */
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null);
const count = (n: number) => n.toLocaleString('en-IN');
const UPLOAD_STATUS: Record<LeadSheetUploadStatus, { label: string; tone: 'green' | 'orange' | 'red' | 'indigo' }> = {
  OK: { label: 'All uploaded', tone: 'green' },
  PARTIAL: { label: 'Some rows not uploaded', tone: 'orange' },
  NONE: { label: 'Nothing uploaded', tone: 'red' },
  RUNNING: { label: 'Uploading now', tone: 'indigo' },
  STOPPED: { label: 'Stopped before the end', tone: 'orange' }
};

/** A "Copy" button that says when it has copied; without clipboard access the text itself can be selected. */
const CopyButton: React.FC<{ text: () => string; label: string; className: string; testId: string; onBlocked: () => void }> = ({ text, label, className, testId, onBlocked }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 3000);
    } catch {
      onBlocked();
    }
  };
  return (
    <button type="button" className={className} onClick={() => void copy()} data-testid={testId}>
      {copied ? <Check className="w-4 h-4" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />} <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
};

const Step: React.FC<{ n: number; title: string; children: React.ReactNode }> = ({ n, title, children }) => (
  <li className="flex gap-3">
    <span className="w-6 h-6 shrink-0 rounded-full bg-indigo-50 text-indigo-700 text-xs font-bold inline-flex items-center justify-center" aria-hidden="true">{n}</span>
    <div className="min-w-0 flex-1 space-y-2">
      <h3 className="text-sm font-bold text-slate-900 leading-6">{title}</h3>
      {children}
    </div>
  </li>
);

const Figure: React.FC<{ label: string; value: string; testId: string; wide?: boolean }> = ({ label, value, testId, wide }) => (
  <div className={`rounded-xl bg-slate-50 p-3 ${wide ? 'col-span-2' : ''}`}>
    <dt className="text-xs text-slate-500">{label}</dt>
    <dd className="text-sm font-bold text-slate-900" data-testid={testId}>{value}</dd>
  </div>
);

export const LeadSheetPanel: React.FC = () => {
  const [status, setStatus] = useState<LeadSheetStatus | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [showScript, setShowScript] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setStatus(await leadSheetApi.status());
    } catch (e) {
      setError(userMessage(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const connect = async () => {
    if (status?.connection && !(await confirmAction({
      title: 'Get a new key?', description: 'Your present key stops working at once. You then paste the new key in your sheet: Amuwa CRM > Connect to Amuwa CRM.', confirmLabel: 'Get a new key', cancelLabel: 'Keep the present key'
    }))) return;
    setBusy(true);
    setError(null);
    try {
      const r = await leadSheetApi.connect();
      setStatus(r.status);
      setKey(r.key);
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const disconnect = async () => {
    if (!(await confirmAction({
      title: 'Disconnect your Google Sheet?', description: 'Your key stops working at once, so the sheet cannot send leads any more. Leads already uploaded stay in the CRM.', confirmLabel: 'Disconnect', cancelLabel: 'Keep it connected'
    }))) return;
    setBusy(true);
    setError(null);
    try {
      await leadSheetApi.disconnect();
      setKey(null);
      await load();
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const template = async () => {
    const headings = [...LEAD_SHEET_COLUMNS.map(c => c.label + (c.required ? ' *' : '')), ...LEAD_SHEET_RESULT_COLUMNS];
    saveBlob(await writeXlsx('Leads', [headings, LEAD_SHEET_COLUMNS.map(c => c.example)], headings.map(h => Math.max(16, h.length + 3))), 'Amuwa CRM leads template.xlsx');
  };
  const script = () => buildLeadSheetScript(`${window.location.origin}/api/v1`);

  if (!status) return error ? <ErrorBanner message={error} onRetry={() => void load()} /> : <Spinner label="Loading…" />;
  const { connection, totals, history } = status;
  return (
    <div className="space-y-5" data-testid="lead-sheet">
      {error && <ErrorBanner message={error} />}

      <section aria-label="Connection" className="rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold text-slate-900 mr-1">Connection</h3>
          <span data-testid="lead-sheet-state">{connection ? <Pill tone="green">Connected</Pill> : <Pill tone="slate">Not connected</Pill>}</span>
          {connection && (
            <span className="text-xs text-slate-500">
              Key ending {connection.keyHint}, made {when(connection.createdAt)}. {connection.lastUsedAt ? `Last used ${when(connection.lastUsedAt)}.` : 'Not used yet.'}
            </span>
          )}
        </div>
        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <Figure label="Total rows sent" value={count(totals.rows)} testId="lead-sheet-total" />
          <Figure label="Leads uploaded" value={count(totals.created)} testId="lead-sheet-created" />
          <Figure label="Failed" value={count(totals.failed)} testId="lead-sheet-failed" />
          <Figure label="Duplicates" value={count(totals.duplicates)} testId="lead-sheet-duplicates" />
          <Figure label="Last successful upload" value={when(status.lastSuccessAt) ?? 'None yet'} testId="lead-sheet-last" wide />
          <Figure label="Status of the last upload" value={history[0] ? UPLOAD_STATUS[history[0].status].label : 'No upload yet'} testId="lead-sheet-sync" wide />
        </dl>
      </section>

      <ol className="space-y-5" aria-label="How to connect your sheet">
        <Step n={1} title="Get the sheet">
          <p className="text-xs text-slate-600">Open a new Google Sheet: the script in step 2 writes the headings. Or download the template and open it in Google Sheets with File &gt; Import.</p>
          <div className="flex flex-wrap gap-2">
            <a href="https://sheets.new" target="_blank" rel="noopener noreferrer" className={btn.secondary}><ExternalLink className="w-4 h-4" aria-hidden="true" /> Open a new Google Sheet</a>
            <button type="button" className={btn.secondary} onClick={() => void template()} data-testid="lead-sheet-template"><Download className="w-4 h-4" aria-hidden="true" /> Download the template</button>
          </div>
        </Step>
        <Step n={2} title="Add the Amuwa CRM menu to it">
          <p className="text-xs text-slate-600">In the sheet, open Extensions &gt; Apps Script. Delete what is there, paste the script, click Save, and reload the sheet.</p>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={script} label="Copy the script" className={btn.secondary} testId="lead-sheet-copy-script" onBlocked={() => setShowScript(true)} />
            <button type="button" className={btn.secondary} onClick={() => setShowScript(v => !v)} aria-expanded={showScript}>{showScript ? 'Hide the script' : 'Show the script'}</button>
          </div>
          {showScript && (
            <textarea readOnly value={script()} aria-label="Apps Script" data-testid="lead-sheet-script" onFocus={e => e.currentTarget.select()}
              className="w-full h-40 font-mono text-[11px] rounded-xl border border-slate-200 p-2 bg-slate-50" />
          )}
        </Step>
        <Step n={3} title="Connect it with your key">
          <p className="text-xs text-slate-600">In the sheet, click Amuwa CRM &gt; Connect to Amuwa CRM and paste your key. Leads from the sheet are saved as yours, with your permissions, so do not share the key.</p>
          {key && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-2" role="status">
              <p className="text-xs font-semibold text-slate-800">Copy your key now. It is not shown again.</p>
              <div className="flex flex-wrap items-center gap-2">
                <input readOnly value={key} aria-label="Your upload key" data-testid="lead-sheet-key" onFocus={e => e.currentTarget.select()}
                  className="flex-1 min-w-0 basis-56 font-mono text-xs rounded-lg border border-slate-200 bg-white px-3 py-2" />
                <CopyButton text={() => key} label="Copy the key" className={btn.primary} testId="lead-sheet-copy-key" onBlocked={() => setError('The browser blocked copying. Click in the key and copy it with Ctrl+C.')} />
              </div>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {connection ? (
              <>
                <button type="button" className={btn.secondary} onClick={() => void connect()} disabled={busy} data-testid="lead-sheet-replace"><RefreshCw className="w-4 h-4" aria-hidden="true" /> Get a new key</button>
                <button type="button" className={btn.secondary} onClick={() => void disconnect()} disabled={busy} data-testid="lead-sheet-disconnect"><Unlink className="w-4 h-4" aria-hidden="true" /> Disconnect</button>
              </>
            ) : (
              <button type="button" className={btn.primary} onClick={() => void connect()} disabled={busy} data-testid="lead-sheet-connect"><KeyRound className="w-4 h-4" aria-hidden="true" /> {busy ? 'Making your key…' : 'Get my key'}</button>
            )}
          </div>
        </Step>
        <Step n={4} title="Upload your leads">
          <p className="text-xs text-slate-600">
            Fill one lead per row and click Amuwa CRM &gt; Upload All New Leads. Each row then shows Uploaded with its CRM Lead ID, Duplicate, or Failed with the reason.
            Correct a failed row and click again: rows already uploaded are not added twice.
          </p>
          <details className="text-xs text-slate-600">
            <summary className="cursor-pointer font-semibold text-slate-700">The columns and what goes in them</summary>
            <ul className="mt-2 grid sm:grid-cols-2 gap-x-6 gap-y-1">
              {LEAD_SHEET_COLUMNS.map(c => (
                <li key={c.key}><strong className="text-slate-800">{c.label}</strong>{c.note && `: ${c.note}`}</li>
              ))}
            </ul>
            <p className="mt-2">The script fills in {LEAD_SHEET_RESULT_COLUMNS.join(', ')}. The hidden column {LEAD_SHEET_KEY_COLUMN} stops a lead from being added twice: leave it in the sheet.</p>
          </details>
        </Step>
      </ol>

      <section aria-label="Upload history" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">Upload history</h3>
          <button type="button" className="text-xs font-semibold text-indigo-700 hover:underline inline-flex items-center gap-1" onClick={() => void load()}><RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh</button>
        </div>
        {history.length === 0 ? (
          <p className="text-xs text-slate-500">No uploads yet. Your first upload from the sheet appears here.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 px-3" data-testid="lead-sheet-history">
            {history.map(h => (
              <li key={h.id} className="py-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="font-semibold text-slate-800">{when(h.at)}</span>
                <span className="text-slate-500 truncate max-w-[12rem]">{h.sheet}</span>
                <span className="text-slate-600">{count(h.created)} of {count(h.rows)} uploaded, {count(h.failed)} failed, {count(h.duplicates)} duplicates</span>
                <span className="ml-auto"><Pill tone={UPLOAD_STATUS[h.status].tone}>{UPLOAD_STATUS[h.status].label}</Pill></span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

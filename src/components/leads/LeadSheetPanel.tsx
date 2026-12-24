import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, FileSpreadsheet, Link2, RefreshCw, Unlink } from 'lucide-react';
import { LEAD_SHEET_INPUT_COLUMNS, LEAD_SHEET_KEY_COLUMN, LEAD_SHEET_RESULT_COLUMNS, type LeadSheetConnectResult, type LeadSheetConnection } from '../../../shared/leadSheet';
import { api } from '../../lib/api/client';
import { buildLeadSheetScript } from '../../lib/leadSheetScript';
import { userMessage } from '../../lib/feedback/errors';
import { useAuth } from '../../context/AuthContext';
import { saveBlob, writeXlsx } from '../../lib/xlsxWriter';
import { btn, ErrorBanner, Pill, Spinner } from '../team-member/pipeline/shared';

/**
 * Upload Leads from Google Sheets (docs/LEAD_SHEET_UPLOAD.md): connect your sheet once, paste the script, then "Amuwa CRM > Upload All New Leads"
 * in the sheet sends the new rows. The key is shown once, inside the script; the CRM keeps only its hash.
 */
const UPLOAD_PATH = '/api/v1';
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never');

const Stat: React.FC<{ label: string; value: React.ReactNode; testId?: string }> = ({ label, value, testId }) => (
  <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-3">
    <dt className="text-slate-500">{label}</dt>
    <dd className="font-bold text-slate-900" data-testid={testId}>{value}</dd>
  </div>
);

export const LeadSheetPanel: React.FC = () => {
  const { profile } = useAuth();
  const [conn, setConn] = useState<LeadSheetConnection | null | undefined>(undefined);
  const [script, setScript] = useState<string | null>(null);
  const [busy, setBusy] = useState<'' | 'connect' | 'disconnect'>('');
  const [confirm, setConfirm] = useState<'' | 'replace' | 'disconnect'>('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setConn(await api.get<LeadSheetConnection | null>('/lead-sheet'));
    } catch (e) {
      setConn(null);
      setError(userMessage(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  const connect = async () => {
    setBusy('connect');
    setError(null);
    setConfirm('');
    try {
      const r = await api.post<LeadSheetConnectResult>('/lead-sheet', {});
      setConn(r.connection);
      setScript(buildLeadSheetScript({
        url: `${window.location.origin}${UPLOAD_PATH}`, key: r.key, connectedBy: profile?.fullName ?? 'you',
        date: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
      }));
      setCopied(false);
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy('');
    }
  };
  const disconnect = async () => {
    setBusy('disconnect');
    setError(null);
    setConfirm('');
    try {
      await api.delete('/lead-sheet');
      setScript(null);
      await load();
    } catch (e) {
      setError(userMessage(e));
    } finally {
      setBusy('');
    }
  };
  const copy = async () => {
    if (!script) return;
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
    } catch {
      setError('Copying was blocked by the browser. Select the script below and copy it with Ctrl+C.');
    }
  };
  const downloadTemplate = async () => {
    const headings = [...LEAD_SHEET_INPUT_COLUMNS.map(c => c.label + (c.required ? ' *' : '')), ...LEAD_SHEET_RESULT_COLUMNS, LEAD_SHEET_KEY_COLUMN];
    const example = LEAD_SHEET_INPUT_COLUMNS.map(c => c.example);
    saveBlob(await writeXlsx('Leads', [headings, example], headings.map(h => Math.max(16, h.length + 2))), 'Amuwa CRM leads sheet template.xlsx');
  };

  if (conn === undefined) return <Spinner label="Loading…" />;
  const uploaded = conn?.totals;
  return (
    <div className="space-y-4" data-testid="lead-sheet">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Link2 className="w-4 h-4 text-indigo-600" aria-hidden="true" /> Google Sheets connection
            {conn ? <Pill tone="green">Connected</Pill> : <Pill tone="slate">Not connected</Pill>}
          </h3>
          <p className="text-xs text-slate-500 mt-1">
            Keep your leads in a Google Sheet. Click <b>Amuwa CRM &gt; Upload All New Leads</b> inside the sheet and they go straight into the CRM: each row gets its
            CRM Lead ID or the exact reason it failed, a lead is never created twice, and the leads are saved with your permissions.
          </p>
        </div>
        {!conn && (
          <button type="button" className={btn.primary} onClick={() => void connect()} disabled={!!busy} data-testid="lead-sheet-connect">
            <Link2 className="w-4 h-4" aria-hidden="true" /> {busy === 'connect' ? 'Connecting…' : 'Connect Google Sheet'}
          </button>
        )}
      </div>

      {error && <ErrorBanner message={error} />}

      <ol className="list-decimal pl-5 text-xs text-slate-700 space-y-1">
        <li>Get the sheet: <button type="button" className="font-semibold text-indigo-700 underline" onClick={() => void downloadTemplate()} data-testid="lead-sheet-template"><Download className="inline w-3 h-3" aria-hidden="true" /> download the template</button>,
          then in Google Sheets: <b>File &gt; Import &gt; Upload</b> (or open a blank sheet: the script adds the headings by itself).</li>
        <li>Click <b>Connect Google Sheet</b> here and copy the script (shown once).</li>
        <li>In your sheet: <b>Extensions &gt; Apps Script</b>, delete what is there, paste the script, <b>Save</b>, and reload the sheet.</li>
        <li>Use the new <b>Amuwa CRM</b> menu: Connect, Validate Leads, Preview Leads, Upload Selected Rows, <b>Upload All New Leads</b>, Check Upload History, View Failed Rows.</li>
      </ol>
      <details className="text-xs text-slate-600">
        <summary className="cursor-pointer font-semibold text-slate-700">The columns and what goes in them</summary>
        <ul className="mt-2 grid sm:grid-cols-2 gap-x-6 gap-y-1">
          {LEAD_SHEET_INPUT_COLUMNS.map(c => (
            <li key={c.key}><strong className="text-slate-800">{c.label}</strong>{c.required && <span className="text-rose-600"> *</span>}{c.note && ` — ${c.note}`}</li>
          ))}
          <li><strong className="text-slate-800">{LEAD_SHEET_RESULT_COLUMNS.join(', ')}</strong> — written by the script. <b>{LEAD_SHEET_KEY_COLUMN}</b> (hidden) is what stops a lead being created twice: do not delete it.</li>
        </ul>
        <p className="mt-2">Who gets a lead is decided by the CRM, not by the sheet: an employee e-mail only works for people you may already give leads to (your team or department).</p>
      </details>

      {conn && uploaded && (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <Stat label="Last successful upload" value={when(conn.lastUploadAt)} testId="lead-sheet-last" />
            <Stat label="Total uploaded leads" value={uploaded.uploaded} testId="lead-sheet-total" />
            <Stat label="Successful records" value={uploaded.successful} testId="lead-sheet-ok" />
            <Stat label="Failed records" value={uploaded.failed} testId="lead-sheet-failed" />
            <Stat label="Duplicate records" value={uploaded.duplicates} testId="lead-sheet-dups" />
            <Stat label="Sync status" value={conn.history[0] ? (conn.history[0].outcome === 'OK' ? 'Last upload: OK' : conn.history[0].outcome === 'PARTIAL' ? 'Last upload: some rows to fix' : 'Last upload: failed') : 'Waiting for the first upload'} />
            <Stat label="Key" value={`…${conn.keyHint}`} />
            <Stat label="Connected" value={when(conn.createdAt)} />
          </dl>
          {conn.history.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs" data-testid="lead-sheet-history">
                <caption className="sr-only">Upload history</caption>
                <thead><tr className="text-left text-slate-500"><th className="py-1 pr-3 font-semibold">When</th><th className="pr-3 font-semibold">Sheet</th><th className="pr-3 font-semibold">Rows</th><th className="pr-3 font-semibold">Uploaded</th><th className="pr-3 font-semibold">Duplicates</th><th className="pr-3 font-semibold">Failed</th></tr></thead>
                <tbody>
                  {conn.history.map(h => (
                    <tr key={h.uploadId} className="border-t border-slate-100">
                      <td className="py-1 pr-3">{when(h.at)}</td><td className="pr-3">{h.sheet ?? ''}</td><td className="pr-3">{h.rows}</td><td className="pr-3">{h.created + h.already}</td><td className="pr-3">{h.duplicates}</td><td className="pr-3">{h.failed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {!script && (
            <div className="flex flex-wrap items-center gap-2">
              {confirm === 'replace' ? (
                <>
                  <span className="text-xs text-slate-700">The script in your sheet stops working; you paste the new one. Continue?</span>
                  <button type="button" className={btn.primary} onClick={() => void connect()} disabled={!!busy}>Yes, get a new script</button>
                  <button type="button" className={btn.secondary} onClick={() => setConfirm('')}>Cancel</button>
                </>
              ) : confirm === 'disconnect' ? (
                <>
                  <span className="text-xs text-slate-700">The sheet can no longer send leads to the CRM. Leads already saved stay. Continue?</span>
                  <button type="button" className={btn.secondary} onClick={() => void disconnect()} disabled={!!busy} data-testid="lead-sheet-disconnect-yes">Yes, disconnect</button>
                  <button type="button" className={btn.secondary} onClick={() => setConfirm('')}>Cancel</button>
                </>
              ) : (
                <>
                  <button type="button" className={btn.secondary} onClick={() => setConfirm('replace')} disabled={!!busy} data-testid="lead-sheet-replace">
                    <RefreshCw className="w-4 h-4" aria-hidden="true" /> Get a new script (replaces the key)
                  </button>
                  <button type="button" className={btn.secondary} onClick={() => setConfirm('disconnect')} disabled={!!busy} data-testid="lead-sheet-disconnect">
                    <Unlink className="w-4 h-4" aria-hidden="true" /> Disconnect
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {script && (
        <div className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-4">
          <p className="text-xs text-slate-700"><FileSpreadsheet className="inline w-3.5 h-3.5 mr-1" aria-hidden="true" />Copy the script below. <b>It is shown only now</b>: it holds your secret upload key. Paste it into <b>Extensions &gt; Apps Script</b> of your sheet.</p>
          <div className="flex gap-2">
            <button type="button" className={btn.primary} onClick={() => void copy()} data-testid="lead-sheet-copy">
              {copied ? <Check className="w-4 h-4" aria-hidden="true" /> : <Copy className="w-4 h-4" aria-hidden="true" />} {copied ? 'Copied' : 'Copy script'}
            </button>
            <button type="button" className={btn.secondary} onClick={() => setScript(null)}>Done</button>
          </div>
          <label className="block text-[11px] font-semibold text-slate-600" htmlFor="lead-sheet-script">Apps Script</label>
          <textarea id="lead-sheet-script" readOnly value={script} data-testid="lead-sheet-script" className="w-full h-48 font-mono text-[11px] rounded-xl border border-slate-200 p-2 bg-white" onFocus={e => e.currentTarget.select()} />
        </div>
      )}
    </div>
  );
};

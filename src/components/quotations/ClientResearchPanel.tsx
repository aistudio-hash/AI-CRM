import React, { useCallback, useEffect, useState } from 'react';
import type { ClientResearch } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { quotationClientsApi } from '../../lib/api/endpoints';
import { draftInsights } from '../../lib/proposalInsights';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { dateText, tcBtn } from '../telecaller/ui';
import { InsightFields, fromText, toText, type InsightText } from './InsightFields';

const webLink = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; } };

/**
 * Review and edit the client's saved research on the quotation page (every authorised Sales role). The report itself never changes; the edited points are
 * kept for the client and used by the next proposal. Nothing here starts a paid run.
 */
export const ClientResearchPanel: React.FC<{ customerId: string; readOnly?: boolean }> = ({ customerId, readOnly }) => {
  const [r, setR] = useState<ClientResearch | null>(null);
  const [text, setText] = useState<InsightText>(toText({}));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const take = (d: ClientResearch) => { setR(d); setText(toText(d.insights ?? draftInsights(d.report?.report, d.requirements))); setDirty(false); };
  const load = useCallback(() => { setError(null); quotationClientsApi.research(customerId).then(take, e => setError(errorMessage(e))); }, [customerId]);
  useEffect(load, [load]);

  const save = async () => {
    if (busy || !r?.report) return;
    setBusy(true); setError(null); setNotice(null);
    try { take(await quotationClientsApi.saveInsights(customerId, r.report.id, fromText(text))); setNotice('Saved. The next proposal for this client uses these points.'); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  if (!r && !error) return <Spinner label="Loading the research…" />;
  const report = r?.report?.report;
  const sources = (report?.sources ?? []).map(s => ({ url: webLink(s.url), title: s.title })).filter(s => s.url);
  return (
    <section className="mt-3 rounded-xl border border-slate-200 p-4 space-y-4" aria-label="Business research" data-testid="research-review">
      {error && <ErrorBanner message={error} onRetry={r ? undefined : load} />}
      {notice && <p role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{notice}</p>}
      {r?.report && report && <>
        <p className="text-xs text-slate-500">Researched on {dateText(r.report.createdAt)}
          {r.insightsUpdatedAt ? ` · edited on ${dateText(r.insightsUpdatedAt)}${r.insightsUpdatedBy ? ` by ${r.insightsUpdatedBy}` : ''}` : ' · not edited yet'}</p>
        {report.summary?.text && <p className="text-sm text-slate-700 whitespace-pre-wrap">{report.summary.text}</p>}
        <fieldset className="space-y-3" disabled={busy || readOnly}>
          <legend className="text-sm font-bold text-slate-900">Insights used in the proposal</legend>
          <p className="text-xs text-slate-500">Taken only from what the research verified. The client reads these as facts, so remove anything unconfirmed. One point per line, at most 6. Untick "Show in proposal" to keep a section for yourself.</p>
          <InsightFields idPrefix="cr" text={text} onChange={t => { setText(t); setDirty(true); setNotice(null); }} />
        </fieldset>
        {!readOnly && <button type="button" className={tcBtn.primary} disabled={busy || !dirty} onClick={() => void save()}>{busy ? 'Saving…' : 'Save research insights'}</button>}
        {sources.length > 0 && <details className="text-xs text-slate-600"><summary className="cursor-pointer font-semibold">Sources ({sources.length})</summary>
          <ul className="mt-2 space-y-1 break-words">{sources.map(s => <li key={s.url}><a className="text-blue-700 underline" href={s.url!} target="_blank" rel="noopener noreferrer nofollow">{s.title || s.url}</a></li>)}</ul></details>}
      </>}
    </section>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink, Microscope, RefreshCw, XCircle } from 'lucide-react';
import type { BaContactDetail, BaResearchJob, BaResearchJobStatus, BaResearchReport, BaResearchStatus, ResearchFinding, ResearchFindingKey } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { buildPitch, pitchText } from '../../lib/baPitch';
import { comparisonTable, competitorInsights, completeness, failedChecks, findingLabel, googleReviewsLink, STATE_TEXT, summaryCards, workerOfflineSuspected } from '../../lib/baResearch';
import { PageTitle } from '../layout/shell';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, TemperatureBadge, dateTimeText, tcBtn } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';

const TABS = ['Overview', 'Website', 'Social media', 'Google reviews', 'Competitors', 'Digital presence', 'Missing features', 'Recommended products', 'Sales pitch', 'Research sources'] as const;
type Tab = (typeof TABS)[number];

const JOB_TEXT: Record<BaResearchJobStatus, string> = { QUEUED: 'Queued', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', PARTIAL: 'Partially completed', FAILED: 'Failed', CANCELLED: 'Cancelled' };
const STATE_STYLE: Record<string, string> = {
  VERIFIED_PRESENT: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  NOT_DETECTED: 'bg-amber-50 text-amber-800 ring-amber-200',
  NO_VERIFIED_RESULT: 'bg-amber-50 text-amber-800 ring-amber-200'
};
const TONE = { good: 'text-emerald-600', gap: 'text-orange-600', neutral: 'text-slate-900' } as const;
const WEBSITE_KEYS: ResearchFindingKey[] = ['website', 'mobile', 'contact_form', 'booking', 'whatsapp', 'chat', 'ecommerce', 'ads_pixel'];
const REMEMBER_KEY = 'ba.research.contact';
const rememberedContact = () => { try { return window.sessionStorage.getItem(REMEMBER_KEY) || undefined; } catch { return undefined; } };
const safeUrl = (u: string | null | undefined) => { try { const x = new URL(u || ''); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; } };
// The database function is missing until the migration has been run.
const NOT_SET_UP = /ba_research|schema cache|could not find the function/i;
const active = (j: BaResearchJob | null | undefined) => !!j && (j.status === 'QUEUED' || j.status === 'IN_PROGRESS');

const Pending: React.FC = () => <p className="text-sm text-slate-600">Not researched yet. This part of the research is added in a later step; nothing is shown until it has a source.</p>;

const FindingRow: React.FC<{ f: ResearchFinding }> = ({ f }) => {
  const link = safeUrl(f.evidenceUrl);
  return (
    <li className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 py-2 text-sm">
      <span className="sm:w-56 shrink-0 font-medium text-slate-800">{findingLabel(f.key)}</span>
      <span className={`self-start inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ring-1 ring-inset ${STATE_STYLE[f.state] ?? 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{STATE_TEXT[f.state]}</span>
      <span className="flex-1 min-w-0 text-slate-600 break-words">{f.detail}</span>
      <span className="text-xs text-slate-400 shrink-0 flex items-center gap-2">
        {link && <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline inline-flex items-center gap-0.5" aria-label={`Source for ${findingLabel(f.key)}`}>Source <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>}
        {dateTimeText(f.checkedAt)}
      </span>
    </li>
  );
};
const FindingList: React.FC<{ rows: ResearchFinding[] }> = ({ rows }) => (rows.length === 0 ? <Pending /> : <ul className="divide-y divide-slate-100">{rows.map(f => <FindingRow key={f.key} f={f} />)}</ul>);

const StateBadge: React.FC<{ state: ResearchFinding['state'] }> = ({ state }) => (
  <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ring-1 ring-inset ${STATE_STYLE[state] ?? 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{STATE_TEXT[state]}</span>
);

/** The sales pitch built from the stored report. The BA can edit it; the edit is kept in this browser only (per saved report) and "Reset" rebuilds it from the research. */
const PitchTab: React.FC<{ reportId: string; report: BaResearchReport }> = ({ reportId, report }) => {
  const key = `ba.pitch.${reportId}`;
  const built = pitchText(buildPitch(report));
  const read = () => { try { return window.localStorage.getItem(key); } catch { return null; } };
  const [text, setText] = useState(() => read() ?? built);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { setText(read() ?? built); setNote(null); }, [key, built]); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (v: string) => { setText(v); setNote(null); try { window.localStorage.setItem(key, v); } catch { /* private mode: the edit stays on screen only */ } };
  const reset = () => { setText(built); setNote('Rebuilt from the research.'); try { window.localStorage.removeItem(key); } catch { /* nothing saved to remove */ } };
  const copy = () => { navigator.clipboard?.writeText(text).then(() => setNote('Copied.'), () => setNote('Could not copy. Select the text and copy it by hand.')); };
  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-600">Built only from what the research verified. Edit it freely: your changes stay in this browser for this research and are not saved to the CRM.</p>
      <textarea aria-label="Sales pitch" value={text} onChange={e => edit(e.target.value)} rows={18} className="w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500" />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={tcBtn.primary} onClick={copy}>Copy pitch</button>
        <button type="button" className={tcBtn.secondary} onClick={reset}>Reset to the research</button>
        {note && <span role="status" className="text-xs text-slate-600">{note}</span>}
      </div>
    </div>
  );
};

/** Competitors from the stored lookup (free open map data) and how their websites compare with the client's. Nothing here is filled in from guesses. */
const CompetitorsTab: React.FC<{ report: BaResearchReport }> = ({ report }) => {
  const section = report.competitors;
  if (!section) return <Pending />;
  const table = comparisonTable(report);
  const insights = competitorInsights(report);
  return (
    <div className="space-y-3 text-sm">
      <p className="flex flex-wrap items-center gap-2"><StateBadge state={section.state} /><span className="text-slate-600">{section.detail}</span></p>
      {insights.length > 0 && <ul className="list-disc pl-5 space-y-1 text-slate-800">{insights.map(i => <li key={i}>{i}</li>)}</ul>}
      {table && (
        <div className="overflow-x-auto">
          <table className="min-w-full text-left">
            <thead><tr className="text-xs text-slate-500"><th className="py-2 pr-4 font-semibold">Business</th>{table.columns.map(c => <th key={c.key} className="py-2 pr-4 font-semibold whitespace-nowrap">{c.label}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100">
              {table.rows.map(r => (
                <tr key={r.name} className={r.isClient ? 'bg-blue-50/50' : undefined}>
                  <td className="py-2 pr-4 font-medium text-slate-900">{safeUrl(r.link) ? <a href={safeUrl(r.link)!} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">{r.name}</a> : r.name}{r.note && <span className="block text-xs font-normal text-amber-800">Website: {r.note}</span>}</td>
                  {r.cells.map((c, i) => <td key={i} className="py-2 pr-4"><StateBadge state={c} /></td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {section.screening?.applied === false && section.screening.note && <p className="text-xs text-amber-800">{section.screening.note}</p>}
      {section.screening?.applied && <p className="text-xs text-slate-600">Each business was checked for what it sells against the client{section.screening.ownNiche ? ` (${section.screening.ownNiche})` : ' (what the client sells could not be confirmed, so nobody is called a direct competitor)'}. {section.items.some(i => i.relevance === 'adjacent') && 'Businesses marked "related" sell something close, not the same.'}</p>}
      {section.items.some(i => i.reason) && <ul className="text-xs text-slate-600 space-y-0.5">{section.items.filter(i => i.reason).map(i => <li key={i.name}><span className="font-medium">{i.name}</span> ({i.relevance === 'direct' ? 'direct' : 'related'}): {i.reason}</li>)}</ul>}
      {((section.rejected?.length ?? 0) > 0 || (section.reference?.length ?? 0) > 0) && (
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-medium text-slate-700">Not shown as competitors ({(section.rejected?.length ?? 0) + (section.reference?.length ?? 0)})</summary>
          <ul className="mt-1 space-y-0.5">
            {[...(section.reference ?? []).map(x => ({ ...x, kind: 'reference' })), ...(section.rejected ?? []).map(x => ({ ...x, kind: 'rejected' }))].map(x => <li key={`${x.kind}|${x.name}`}><span className="font-medium">{x.name}</span>: {x.reason ?? 'could not be judged'}{safeUrl(x.sourceUrl) && <> <a href={safeUrl(x.sourceUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">source</a></>}</li>)}
          </ul>
        </details>
      )}
      <p className="text-xs text-slate-500">Businesses come from free open map data (OpenStreetMap), so the list can be incomplete. "Requires manual confirmation" means no website is listed for that business or it could not be read, not that it has none.</p>
    </div>
  );
};

/**
 * Business research workspace of one client. The research runs in a separate worker (a program on a computer with a browser); this page only asks for it,
 * shows its real stage while it runs and reads the stored report. Every figure comes from a stored finding with its source; nothing is invented.
 */
export const ResearchWorkspacePage: React.FC<{ go: BaNavigate; initialContactId?: string }> = ({ go, initialContactId: opened }) => {
  const contactId = opened ?? rememberedContact();
  useEffect(() => { if (opened) { try { window.sessionStorage.setItem(REMEMBER_KEY, opened); } catch { /* storage blocked: only the reload memory is lost */ } } }, [opened]);

  const [contact, setContact] = useState<BaContactDetail | null>(null);
  const [status, setStatus] = useState<BaResearchStatus | undefined>(undefined);
  const [tab, setTab] = useState<Tab>('Overview');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const timer = useRef<number | undefined>(undefined);

  const loadStatus = useCallback(() => {
    if (!contactId) return;
    businessAssociateApi.researchStatus(contactId).then(s => { setStatus(s); setNow(Date.now()); }, err => { const m = errorMessage(err); if (NOT_SET_UP.test(m)) setNotSetUp(true); else setError(m); setStatus(s => s ?? { job: null, report: null }); });
  }, [contactId]);
  const load = useCallback(() => {
    if (!contactId) return;
    setError(null);
    businessAssociateApi.contact(contactId).then(setContact, err => setError(errorMessage(err)));
    loadStatus();
  }, [contactId, loadStatus]);
  useEffect(load, [load]);

  // The worker runs outside this page, so while a job is active the page asks again every 5 seconds (and stops as soon as it ends).
  const running = active(status?.job);
  useEffect(() => {
    if (!running) return undefined;
    timer.current = window.setInterval(loadStatus, 5000);
    return () => window.clearInterval(timer.current);
  }, [running, loadStatus]);

  const act = async (fn: () => Promise<BaResearchJob>) => {
    if (!contactId || busy) return;
    setBusy(true); setError(null);
    try { await fn(); loadStatus(); } catch (err) { const m = errorMessage(err); if (NOT_SET_UP.test(m)) setNotSetUp(true); else setError(m); } finally { setBusy(false); }
  };

  if (!contactId) {
    return (
      <div className="space-y-4">
        <PageTitle title="Business Research" subtitle="Open a client first: the research is opened from a lead." />
        <EmptyState title="No client selected">Open a client from Lead Pipeline and choose Business research.</EmptyState>
        <button type="button" className={tcBtn.primary} onClick={() => go('tasks')}>Go to Lead Pipeline</button>
      </div>
    );
  }

  const job = status?.job ?? null;
  const report = status?.report?.report ?? null;
  const findings = report?.findings ?? [];
  const cards = summaryCards(report, status?.report ? dateTimeText(status.report.createdAt) : null);
  const comp = completeness(report);
  const failed = failedChecks(report);
  const gaps = findings.filter(f => f.state === 'NOT_DETECTED' || f.state === 'NO_VERIFIED_RESULT');
  const sources = [...(report?.sources ?? []).map(s => ({ url: s.url, label: s.title || s.url, note: `${s.provider} · ${dateTimeText(s.checkedAt)}` })),
    ...findings.filter(f => safeUrl(f.evidenceUrl)).map(f => ({ url: f.evidenceUrl as string, label: findingLabel(f.key), note: dateTimeText(f.checkedAt) }))];

  return (
    <div className="space-y-5">
      <button type="button" className={tcBtn.secondary} onClick={() => go('tasks', { contactId })}><ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to the client</button>
      <PageTitle
        title={contact ? `Business Research: ${contact.company || contact.name}` : 'Business Research'}
        subtitle={contact?.address || undefined}
        actions={contact ? <TemperatureBadge value={contact.leadTemperature} /> : undefined}
      />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {notSetUp && <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">Business research is not set up on this database yet. Ask the owner to run the latest migration; the rest of the dashboard is not affected.</div>}

      <section className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex-1 min-w-0 text-sm">
          <p className="font-bold text-slate-900">{job ? `${job.retry ? 'Retry of failed checks: ' : ''}${JOB_TEXT[job.status]}` : 'Not researched yet'}{job?.stage && running ? `: ${job.stage}` : ''}</p>
          {job?.stagesDone.length ? <p className="text-xs text-emerald-700 mt-0.5">Done: {job.stagesDone.join(' · ')}</p> : null}
          {job?.error && <p className="text-xs text-amber-800 mt-0.5">Could not be done: {job.error}</p>}
          {!running && failed.length > 0 && <p className="text-xs text-amber-800 mt-0.5">Could not be verified last time: {failed.join(', ')}. "Retry failed checks" tries only these again and keeps everything already verified.</p>}
          {report && <p className="text-xs text-slate-500 mt-0.5">Last researched {dateTimeText(status!.report!.createdAt)}. Opening this page never starts new research.</p>}
          {report?.reusedFrom && <p className="text-xs text-slate-600 mt-0.5">{report.reusedFrom.refreshed.length ? `Reuses the research saved ${report.reusedFrom.savedAt ? dateTimeText(report.reusedFrom.savedAt) : 'earlier'}; researched again: ${report.reusedFrom.refreshed.join(', ')}.` : `Reuses the research saved ${report.reusedFrom.savedAt ? dateTimeText(report.reusedFrom.savedAt) : 'earlier'}: it was still fresh, so nothing was researched again.`}</p>}
        </div>
        {running
          ? <button type="button" className={tcBtn.secondary} disabled={busy} onClick={() => void act(() => businessAssociateApi.cancelResearch(contactId))}><XCircle className="w-4 h-4" aria-hidden="true" /> Cancel research</button>
          : <div className="flex flex-wrap gap-2">
            {failed.length > 0 && <button type="button" className={tcBtn.secondary} disabled={busy || notSetUp} onClick={() => void act(() => businessAssociateApi.retryResearch(contactId))}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Retry failed checks ({failed.length})</button>}
            <button type="button" className={tcBtn.primary} disabled={busy || notSetUp || status === undefined} onClick={() => void act(() => businessAssociateApi.requestResearch(contactId))}>
              {busy ? <><RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" /> Starting…</> : <><Microscope className="w-4 h-4" aria-hidden="true" /> {report ? 'Refresh research' : 'Generate Full Business Research'}</>}
            </button></div>}
      </section>
      {workerOfflineSuspected(job, now) && <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">The research worker is offline: this request has been waiting for more than 5 minutes. The research runs on a computer with a browser; it will start when that program is running. You can cancel and ask again later.</div>}
      {status === undefined && !error && <Spinner label="Loading the research…" />}

      <section aria-label="Summary" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map(c => (
          <div key={c.label} className="rounded-xl border border-slate-200 bg-white p-3">
            <p className="text-xs text-slate-500">{c.label}</p>
            <p className={`mt-1 text-sm font-bold ${TONE[c.tone]}`}>{c.value}</p>
          </div>
        ))}
      </section>

      <div role="tablist" aria-label="Research sections" className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-2 text-sm whitespace-nowrap border-b-2 ${tab === t ? 'border-blue-700 text-blue-800 font-bold' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{t}</button>)}
      </div>

      <section role="tabpanel" className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        {tab === 'Overview' && (
          <>
            <h2 className="text-sm font-bold text-slate-900">Digital presence assessment</h2>
            {!report ? <Pending /> : <FindingList rows={findings.filter(f => ['website', 'instagram', 'google_listing', 'booking'].includes(f.key))} />}
            {report && <p className="text-xs text-slate-500">{comp.resolved} of {comp.total} checks reached a result; anything else says why it could not be verified.</p>}
            {report?.identity && <p className="text-xs text-slate-600">Business identity: {report.identity.confidence.toLowerCase()}. Evidence: {report.identity.evidence.join('; ') || 'none recorded'}.</p>}
          </>
        )}
        {tab === 'Website' && <FindingList rows={WEBSITE_KEYS.map(k => findings.find(f => f.key === k)).filter((f): f is ResearchFinding => !!f)} />}
        {tab === 'Social media' && (
          <div className="space-y-3 text-sm">
            <FindingList rows={findings.filter(f => f.key === 'instagram' || f.key === 'social_activity')} />
            {report && <p className="text-xs text-slate-500">Only the Instagram account the client's website links to is opened, and only what Instagram shows a visitor who is not logged in. Nothing is searched, so "Requires manual confirmation" means no link was found: ask the client for the handle.</p>}
          </div>
        )}
        {tab === 'Google reviews' && (
          <div className="space-y-3 text-sm">
            <FindingList rows={findings.filter(f => f.key === 'google_listing')} />
            {report?.reviews && (
              <p className="flex flex-wrap items-center gap-2"><StateBadge state={report.reviews.state} /><span className="text-slate-600">{report.reviews.detail ?? 'No rating is stated on the client website. Ask the client or check the listing by hand.'}</span></p>
            )}
            {report && (
              <div className="space-y-2">
                {googleReviewsLink(report) && <a href={googleReviewsLink(report)!} target="_blank" rel="noopener noreferrer" className={`${tcBtn.secondary} inline-flex`}>Open Google Reviews <ExternalLink className="w-4 h-4" aria-hidden="true" /></a>}
                <p className="text-xs text-slate-500">Requires manual verification: the rating, the review count and the reviews are read by you on Google. Google's terms do not allow automated copying of its listings, so the CRM does not store them. This button opens the listing the client's website links to, or the official Google Maps search for the business name and city. Check that the address, phone number and branch match the client before you use any figure.</p>
              </div>
            )}
          </div>
        )}
        {tab === 'Competitors' && (report ? <CompetitorsTab report={report} /> : <Pending />)}
        {tab === 'Digital presence' && <FindingList rows={findings} />}
        {tab === 'Missing features' && (
          <>
            {!report ? <Pending /> : gaps.length === 0 ? <p className="text-sm text-slate-600">Nothing was found missing on the inspected pages.</p> : <FindingList rows={gaps} />}
            {report && report.toConfirm.length > 0 && <p className="text-sm text-slate-700">Could not be verified, so confirm with the client: {report.toConfirm.map(findingLabel).join(', ')}.</p>}
          </>
        )}
        {tab === 'Recommended products' && (!report ? <Pending /> : <div className="space-y-4">{report.recommendations.length === 0 ? <p className="text-sm text-slate-600">No Amuwa service is recommended from the verified findings.</p> : (
          <ul className="space-y-3">
            {report.recommendations.map(r => (
              <li key={r.serviceCode} className="rounded-xl border border-slate-200 p-4 text-sm space-y-1">
                <p className="font-bold text-slate-900">{r.serviceName} <span className="ml-2 text-xs font-semibold text-slate-500">{r.priority === 'HIGH' ? 'High priority' : r.priority === 'MEDIUM' ? 'Medium priority' : 'Potential opportunity'} · {r.confidence === 'HIGH' ? 'High' : 'Medium'} confidence</span></p>
                <p><span className="font-medium">Finding:</span> {r.finding}{safeUrl(r.evidenceUrl) && <> <a href={safeUrl(r.evidenceUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">source</a></>}</p>
                <p><span className="font-medium">Possible problem:</span> {r.problem}</p>
                <p><span className="font-medium">Why it fits:</span> {r.why}</p>
                <p><span className="font-medium">Possible benefit:</span> {r.benefit}</p>
                <p><span className="font-medium">Ask the client:</span> {r.discoveryQuestion}</p>
                <p><span className="font-medium">Show in the demo:</span> {r.demoFeature}</p>
              </li>
            ))}
          </ul>
        )}
          {(report.suggestions?.length ?? 0) > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-semibold text-slate-900">General suggestions <span className="font-normal text-slate-500">(not based on anything found about this client)</span></p>
              <ul className="space-y-2">{report.suggestions!.map(s => <li key={s.serviceCode} className="rounded-xl border border-dashed border-slate-300 p-3 text-sm"><span className="font-bold text-slate-900">{s.serviceName}</span> <span className="text-xs font-semibold text-slate-500">Suggestion</span><span className="block text-slate-600">{s.why}</span></li>)}</ul>
            </div>
          )}</div>)}
        {tab === 'Sales pitch' && (report && status?.report ? <PitchTab reportId={status.report.id} report={report} /> : <Pending />)}
        {tab === 'Research sources' && (sources.length === 0 ? <Pending /> : (
          <ul className="divide-y divide-slate-100 text-sm">
            {sources.map((s, i) => <li key={`${s.url}|${i}`} className="py-2 flex flex-wrap gap-x-3"><a href={safeUrl(s.url) ?? undefined} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline break-all">{s.label}</a><span className="text-xs text-slate-500">{s.note}</span></li>)}
          </ul>
        ))}
      </section>
    </div>
  );
};

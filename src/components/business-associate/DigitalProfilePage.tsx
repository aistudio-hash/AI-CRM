import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Globe, RefreshCw } from 'lucide-react';
import type { BaClientResearch, BaContactDetail, BaDigitalProfile, DpCheck, DpGroup, DpPlatform, DpStatus } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { observedGaps, statusText } from '../../lib/baDigitalProfile';
import { PageTitle } from '../layout/shell';
import { ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, TemperatureBadge, dateTimeText, tcBtn, tcInput } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';

const GROUPS: [DpGroup, string][] = [
  ['BASICS', 'Basics'], ['CONTENT', 'Content'], ['MOBILE', 'Mobile'], ['CONTACT', 'Contact and conversion'], ['TOOLS', 'Tools recognised on the page'], ['FILES', 'Site files']
];
const STATUS_STYLE: Record<DpStatus, string> = {
  FOUND: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  NOT_FOUND: 'bg-amber-50 text-amber-800 ring-amber-200',
  UNKNOWN: 'bg-slate-100 text-slate-600 ring-slate-200'
};
const WEBSITE_SOURCE = { TYPED: 'Typed by you', SCOPE_PROFILE: 'From the Scope profile', RESEARCH: 'Found in research' } as const;
const PLATFORM: Record<DpPlatform, string> = { INSTAGRAM: 'Instagram', FACEBOOK: 'Facebook', LINKEDIN: 'LinkedIn', YOUTUBE: 'YouTube', X: 'X (Twitter)', PINTEREST: 'Pinterest' };
// The database function is missing until the migration has been run (the old-database case).
const NOT_SET_UP = /ba_digital_profile|schema cache|could not find the function/i;

const safeUrl = (u: string | null | undefined) => { try { const x = new URL(u || ''); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; } };

const Block: React.FC<{ title: string; note?: string; children: React.ReactNode }> = ({ title, note, children }) => (
  <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
    <div><h2 className="text-sm font-bold text-slate-900">{title}</h2>{note && <p className="text-xs text-slate-500 mt-0.5">{note}</p>}</div>
    {children}
  </section>
);

const CheckRow: React.FC<{ c: DpCheck }> = ({ c }) => {
  const link = safeUrl(c.evidenceUrl);
  return (
    <li className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 py-2 text-sm">
      <span className="sm:w-56 shrink-0 font-medium text-slate-800">{c.label}</span>
      <span className={`self-start inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ring-1 ring-inset ${STATUS_STYLE[c.status]}`}>{statusText(c)}</span>
      <span className="flex-1 min-w-0 text-slate-600 break-words">{c.detail}</span>
      <span className="text-xs text-slate-400 shrink-0 flex items-center gap-2">
        {link && <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline inline-flex items-center gap-0.5" aria-label={`Evidence for ${c.label}`}>Source <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>}
        {dateTimeText(c.checkedAt)}
      </span>
    </li>
  );
};

/**
 * Digital Profile of one client: what the website and social links show. Every finding has its source and time; "Not found on the home page"
 * only means that one page was read and did not show it. Nothing here is written by an AI, and nothing is copied into the Scope automatically.
 */
const REMEMBER_KEY = 'ba.digitalProfile.contact';
// The address does not carry the client, so a page reload would forget it: remember it for this browser tab only.
const rememberedContact = () => { try { return window.sessionStorage.getItem(REMEMBER_KEY) || undefined; } catch { return undefined; } };

export const DigitalProfilePage: React.FC<{ go: BaNavigate; initialContactId?: string }> = ({ go, initialContactId: opened }) => {
  const initialContactId = opened ?? rememberedContact();
  useEffect(() => { if (opened) { try { window.sessionStorage.setItem(REMEMBER_KEY, opened); } catch { /* storage blocked: only the reload memory is lost */ } } }, [opened]);
  const [contact, setContact] = useState<BaContactDetail | null>(null);
  const [profile, setProfile] = useState<BaDigitalProfile | null | undefined>(undefined);
  const [research, setResearch] = useState<BaClientResearch | null>(null);
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);

  const load = useCallback(() => {
    if (!initialContactId) return;
    setError(null); setNotSetUp(false);
    businessAssociateApi.contact(initialContactId).then(setContact, err => setError(errorMessage(err)));
    businessAssociateApi.research(initialContactId).then(setResearch, () => setResearch(null));
    businessAssociateApi.digitalProfile(initialContactId).then(p => { setProfile(p); setWebsite(w => w || p?.websiteUrl || ''); }, err => {
      const m = errorMessage(err);
      if (NOT_SET_UP.test(m)) setNotSetUp(true); else setError(m);
      setProfile(null);
    });
  }, [initialContactId]);
  useEffect(load, [load]);

  const run = async () => {
    if (!initialContactId || busy) return;
    setBusy(true); setError(null);
    try {
      const p = await businessAssociateApi.runDigitalProfile(initialContactId, website.trim() || undefined);
      setProfile(p); setWebsite(p.websiteUrl || website);
    } catch (err) {
      const m = errorMessage(err);
      if (NOT_SET_UP.test(m)) setNotSetUp(true); else setError(m);
    } finally {
      setBusy(false);
    }
  };

  if (!initialContactId) {
    return (
      <div className="space-y-4">
        <PageTitle title="Digital Profile" subtitle="Open a client first: the Digital Profile is opened from a lead." />
        <EmptyState title="No client selected">Open a client from Lead Pipeline and choose Digital profile.</EmptyState>
        <button type="button" className={tcBtn.primary} onClick={() => go('tasks')}>Go to Lead Pipeline</button>
      </div>
    );
  }

  const checks = profile?.analysis.checks ?? [];
  const gaps = observedGaps(checks);
  const site = profile?.websiteUrl ?? null;

  return (
    <div className="space-y-5">
      <button type="button" className={tcBtn.secondary} onClick={() => go('tasks', { contactId: initialContactId })}><ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to the client</button>
      <PageTitle
        title={contact ? `Digital Profile: ${contact.company || contact.name}` : 'Digital Profile'}
        subtitle={profile ? `Last checked ${dateTimeText(profile.createdAt)}` : 'Not checked yet'}
        actions={contact ? <TemperatureBadge value={contact.leadTemperature} /> : undefined}
      />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {notSetUp && <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">The Digital Profile is not set up on this database yet. Ask the owner to run the latest migration; the rest of the dashboard is not affected.</div>}

      {research?.suggestions.summary && (
        <Block title="Business summary" note="From the last web research (Scope of Project). Read-only here.">
          <p className="text-sm text-slate-800">{research.suggestions.summary}</p>
          <button type="button" className={tcBtn.link} onClick={() => go('scope', { contactId: initialContactId })}>Open Scope of Project to use its suggestions</button>
        </Block>
      )}

      <Block title="Website" note="Read from the website's own pages: the home page, robots.txt and sitemap.xml. No AI is used and no credits are spent.">
        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="flex-1"><Field label="Website address" htmlFor="dp-site">
            <input id="dp-site" className={tcInput} inputMode="url" maxLength={300} value={website} onChange={e => setWebsite(e.target.value)} placeholder="example.com (leave empty to use the one on file)" disabled={busy || notSetUp} />
          </Field></div>
          <button type="button" className={`${tcBtn.primary} shrink-0`} disabled={busy || notSetUp || !contact} onClick={() => void run()}>
            {busy ? <><RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" /> Checking…</> : <><Globe className="w-4 h-4" aria-hidden="true" /> {profile ? 'Check again' : 'Check website'}</>}
          </button>
        </div>
        {profile === undefined && !error && !notSetUp && <Spinner label="Loading the profile…" />}
        {profile && !site && <p className="text-sm text-slate-700">No verified website found. Type the client's website above to check it.</p>}
        {profile && site && (
          <p className="text-xs text-slate-500">
            Checked <a href={safeUrl(site) ?? undefined} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline break-all">{site}</a>
            {profile.websiteSource && <> · {WEBSITE_SOURCE[profile.websiteSource]}</>}
          </p>
        )}
        {profile?.analysis.jsRendered && <p className="text-xs rounded-lg bg-amber-50 border border-amber-200 text-amber-900 p-2">This page builds itself with JavaScript, so some checks cannot be made from the page source.</p>}
        {checks.length > 0 && GROUPS.map(([g, label]) => {
          const rows = checks.filter(c => c.group === g);
          return rows.length === 0 ? null : (
            <div key={g}><h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-1">{label}</h3><ul className="divide-y divide-slate-100">{rows.map(c => <CheckRow key={c.key} c={c} />)}</ul></div>
          );
        })}
      </Block>

      {profile && (
        <Block title="Social profiles" note="The profile links found on the website and in the last research. Followers, posts and activity are not collected: platforms restrict automated access.">
          {profile.social.length === 0 ? <p className="text-sm text-slate-600">No social profile found.</p> : (
            <ul className="divide-y divide-slate-100">
              {profile.social.map(s => {
                const link = safeUrl(s.url); const src = safeUrl(s.sourceUrl);
                return (
                  <li key={`${s.platform}|${s.handle}`} className="py-2 text-sm flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="w-28 font-medium text-slate-800">{PLATFORM[s.platform]}</span>
                    {link ? <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline break-all">{s.handle || link}</a> : <span>{s.handle}</span>}
                    <span className="text-xs text-slate-500">{s.source === 'WEBSITE' ? 'Found on the website' : 'Found in research'}{src && <> · <a href={src} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">source</a></>}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </Block>
      )}

      {profile && checks.length > 0 && (
        <Block title="Observed gaps" note="Talking points taken only from checks that found nothing on the home page. They are not proof that the client has none.">
          {gaps.length === 0 ? <p className="text-sm text-slate-600">None found on the home page.</p> : <ul className="list-disc pl-5 text-sm text-slate-800 space-y-0.5">{gaps.map(g => <li key={g}>{g}</li>)}</ul>}
        </Block>
      )}
    </div>
  );
};

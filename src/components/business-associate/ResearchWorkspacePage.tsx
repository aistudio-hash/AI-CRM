import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Building2, ChevronDown, Download, ExternalLink, FileDown, Film, Globe, Instagram, Lightbulb, Link2, MapPin, MessageSquare, Microscope, RefreshCw, Users, XCircle } from 'lucide-react';
import type { BaContactDetail, BaContactRow, BaResearchGoogle, BaResearchJob, BaResearchJobStatus, BaResearchPitch, BaResearchReport, BaResearchStatus, BaVideoPrompt, ResearchFinding, ResearchFindingKey, ResearchNarrative, ResearchNarrativePoint } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { confirmAction } from '../feedback/AppFeedback';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { PROFILE_FIELDS } from '../../../shared/baContent';
import { ResearchInputsCard } from './ResearchInputsCard';
import { clientLacks } from '../../../shared/baCompetitors';
import { buildPitch, pitchText } from '../../lib/baPitch';
import { buildVideoPrompt, defaultVideoSettings, VIDEO_LANGUAGES, VIDEO_LENGTHS, VIDEO_STYLES, VIDEO_VOICES, videoOptions, videoSettingsFor, type VideoLanguage, type VideoSetting, type VideoSettings, type VideoStyle, type VideoVoice } from '../../lib/baVideoPrompt';
import { buildResearchDoc, type ResearchDoc } from '../../lib/baResearchDoc';
import { comparisonTable, competitorAdvantagesOf, competitorInsights, completeness, failedChecks, findingLabel, STATE_TEXT, trustedReport, usesGooglePlaces, withGoogleDetails, workerOfflineSuspected } from '../../lib/baResearch';
import { PageTitle } from '../layout/shell';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, TemperatureBadge, dateTimeText, tcBtn, tcInput } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';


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
    <li className="py-3 text-sm space-y-1">
      <div className="flex items-start justify-between gap-3">
        <span className="font-medium text-slate-800">{findingLabel(f.key)}</span>
        <StateBadge state={f.state} />
      </div>
      {f.detail && <p className="text-slate-600 break-words">{f.detail}</p>}
      <p className="text-xs text-slate-400 flex flex-wrap items-center gap-x-3">
        {link && <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline inline-flex items-center gap-0.5" aria-label={`Source for ${findingLabel(f.key)}`}>Source <ExternalLink className="w-3 h-3" aria-hidden="true" /></a>}
        {dateTimeText(f.checkedAt)}
      </p>
    </li>
  );
};
const FindingList: React.FC<{ rows: ResearchFinding[] }> = ({ rows }) => (rows.length === 0 ? <Pending /> : <ul className="divide-y divide-slate-100">{rows.map(f => <FindingRow key={f.key} f={f} />)}</ul>);

const StateBadge: React.FC<{ state: ResearchFinding['state'] }> = ({ state }) => (
  <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap ring-1 ring-inset ${STATE_STYLE[state] ?? 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{STATE_TEXT[state]}</span>
);

/** A card's one-line headline in plain words for a non-technical reader: found, not found, or to confirm. */
const plain = (state: ResearchFinding['state'] | undefined): { text: string; tone: keyof typeof TONE } =>
  !state ? { text: 'Not researched yet', tone: 'neutral' } : state === 'VERIFIED_PRESENT' ? { text: 'Found', tone: 'good' }
    : state === 'NOT_DETECTED' || state === 'NO_VERIFIED_RESULT' ? { text: 'Not found', tone: 'gap' } : { text: 'To confirm with the client', tone: 'neutral' };

/** One research section as a tappable card: icon, title and one headline; tapping opens it in place. */
const SectionCard: React.FC<{ id: string; title: string; icon: React.ReactNode; headline: string; tone?: keyof typeof TONE; open: boolean; onToggle: () => void; children: React.ReactNode }> = ({ id, title, icon, headline, tone = 'neutral', open, onToggle, children }) => (
  <section id={`research-${id}`} className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden scroll-mt-4">
    <button type="button" aria-expanded={open} aria-controls={`research-${id}-body`} onClick={onToggle} className="w-full flex items-center gap-3 p-4 text-left min-h-[64px] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500">
      <span className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 grid place-items-center shrink-0" aria-hidden="true">{icon}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-slate-900">{title}</span>
        <span className={`block text-sm ${TONE[tone]} ${tone === 'neutral' ? '!text-slate-500' : ''}`}>{headline}</span>
      </span>
      <ChevronDown className={`w-5 h-5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
    </button>
    {open && <div id={`research-${id}-body`} className="px-4 pb-4 pt-3 border-t border-slate-100 space-y-3">{children}</div>}
  </section>
);

/**
 * The sales pitch. Built from the stored report until the Business Associate saves their own version in the CRM. A saved pitch is never replaced by newer
 * research on its own: the screen says newer research exists and the Business Associate chooses (and still has to save).
 */
const PitchTab: React.FC<{ contactId: string; reportId: string; report: BaResearchReport }> = ({ contactId, reportId, report }) => {
  const built = pitchText(buildPitch(report));
  const [saved, setSaved] = useState<BaResearchPitch | null | undefined>(undefined);
  const [text, setText] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [textFrom, setTextFrom] = useState<string | null>(reportId);   // the report the text in the box was written from
  // An unsaved edit survives switching tabs and a research refresh (this browser tab only), with the report it was written from; it is cleared once saved.
  const draftKey = `ba.pitch.draft.${contactId}`;
  const readDraft = (): { reportId: string | null; text: string } | null => {
    try { const raw = window.sessionStorage.getItem(draftKey); if (raw === null) return null; const d = JSON.parse(raw); return typeof d?.text === 'string' ? { reportId: d.reportId ?? null, text: d.text } : null; } catch { return null; }
  };
  const writeDraft = (v: { reportId: string | null; text: string } | null) => { try { if (v === null) window.sessionStorage.removeItem(draftKey); else window.sessionStorage.setItem(draftKey, JSON.stringify(v)); } catch { /* storage blocked: the edit stays on screen only */ } };
  const change = (v: string, from = textFrom) => { setText(v); setTextFrom(from); writeDraft({ reportId: from, text: v }); };
  useEffect(() => {
    let live = true;
    setSaved(undefined); setErr(null); setNote(null); setConfirmReplace(false);
    const show = (p: BaResearchPitch | null) => { const d = readDraft(); setText(d?.text ?? p?.body ?? built); setTextFrom(d ? d.reportId : p ? p.reportId : reportId); };
    businessAssociateApi.researchPitch(contactId).then(p => { if (live) { setSaved(p); show(p); } },
      e => { if (live) { setSaved(null); show(null); setErr(NOT_SET_UP.test(errorMessage(e)) ? 'Saving pitches is not set up on this database yet (migration 20270403000500). You can still edit and copy it.' : errorMessage(e)); } });
    return () => { live = false; };
  }, [contactId, reportId, built]); // eslint-disable-line react-hooks/exhaustive-deps
  if (saved === undefined) return <Spinner label="Loading the pitch…" />;
  const dirty = text !== (saved?.body ?? built);
  const olderResearch = textFrom !== reportId;   // a saved pitch or an unsaved edit written from earlier research
  const save = async () => {
    setSaving(true); setErr(null); setNote(null);
    try { const p = await businessAssociateApi.saveResearchPitch(contactId, reportId, text); setSaved(p); setText(p.body); setTextFrom(p.reportId); writeDraft(null); setNote('Saved in the CRM.'); }
    catch (e) { setErr(errorMessage(e)); } finally { setSaving(false); }
  };
  const copy = () => { navigator.clipboard?.writeText(text).then(() => setNote('Copied.'), () => setNote('Could not copy. Select the text and copy it by hand.')); };
  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-600">{saved ? `Your saved pitch (last saved ${dateTimeText(saved.updatedAt)}${saved.updatedBy ? ` by ${saved.updatedBy}` : ''}).` : 'Built only from what the research verified. Edit it and save it: the saved pitch stays in the CRM.'}</p>
      {olderResearch && !confirmReplace && (
        <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex flex-wrap items-center gap-2">
          <span className="flex-1 min-w-0">This pitch was written from earlier research. Newer research exists; your text has not been changed.</span>
          <button type="button" className={tcBtn.secondary} onClick={() => setConfirmReplace(true)}>Use the new research's pitch</button>
        </div>
      )}
      {confirmReplace && (
        <div role="alertdialog" aria-label="Replace the pitch" className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 flex flex-wrap items-center gap-2">
          <span className="flex-1 min-w-0">Replace the text in the box with the pitch built from the new research? Your saved pitch stays as it is until you press Save.</span>
          <button type="button" className={tcBtn.primary} onClick={() => { change(built, reportId); setConfirmReplace(false); setNote('Rebuilt from the new research. Not saved yet.'); }}>Replace the text</button>
          <button type="button" className={tcBtn.secondary} onClick={() => setConfirmReplace(false)}>Keep mine</button>
        </div>
      )}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <textarea aria-label="Sales pitch" value={text} onChange={e => { change(e.target.value); setNote(null); }} rows={20} maxLength={20000} className="w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500" />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={tcBtn.primary} disabled={saving || (!dirty && !olderResearch && !!saved) || !text.trim()} onClick={() => void save()}>{saving ? 'Saving…' : 'Save pitch'}</button>
        <button type="button" className={tcBtn.secondary} onClick={copy}>Copy pitch</button>
        {text !== built && <button type="button" className={tcBtn.secondary} onClick={() => { change(built, reportId); setNote('Rebuilt from the research. Not saved yet.'); }}>Rebuild from the research</button>}
        {dirty && !note && <span className="text-xs text-amber-800">Unsaved changes</span>}
        {note && <span role="status" className="text-xs text-slate-600">{note}</span>}
      </div>
    </div>
  );
};

/**
 * "Personalized Business Journey Video": a prompt for a video tool, written here from the stored report by a fixed template (src/lib/baVideoPrompt.ts).
 * Generating, changing the language and regenerating run no research and cost nothing; nothing is sent to the customer. Each save is a new version.
 */
const VideoTab: React.FC<{ contactId: string; reportId: string; report: BaResearchReport }> = ({ contactId, reportId, report }) => {
  const options = videoOptions(report);
  const [settings, setSettings] = useState<VideoSettings>(() => defaultVideoSettings(report));
  const [text, setText] = useState('');
  const [generated, setGenerated] = useState('');   // the last text the template wrote; a different text in the box is the BA's edit
  const [history, setHistory] = useState<BaVideoPrompt[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    setSettings(defaultVideoSettings(report)); setText(''); setGenerated(''); setErr(null); setNote(null);
    businessAssociateApi.videoPrompts(contactId).then(h => { if (live) setHistory(h); },
      e => { if (live) { setHistory([]); setErr(NOT_SET_UP.test(errorMessage(e)) || /ba_video|database update/i.test(errorMessage(e)) ? 'Saving video prompts is not set up on this database yet (migration 20270420000100). You can still generate, edit and copy them.' : errorMessage(e)); } });
    return () => { live = false; };
  }, [contactId, reportId]); // eslint-disable-line react-hooks/exhaustive-deps
  const edited = text !== generated;
  const generate = (s = settings) => { const t = buildVideoPrompt(report, s); setText(t); setGenerated(t); setNote(null); };
  // a setting change rewrites the prompt at once unless the BA has edited the text by hand (then Regenerate applies it)
  const set = (patch: Partial<VideoSettings>) => { const s = { ...settings, ...patch }; setSettings(s); if (text && !edited) generate(s); };
  const toggle = (key: 'facts' | 'opportunities' | 'competitors' | 'products', id: string) =>
    set({ [key]: settings[key].includes(id) ? settings[key].filter(x => x !== id) : [...settings[key], id] } as Partial<VideoSettings>);
  // one key per prompt text and settings: a retry after a lost reply or a second click returns the version already saved (20270420000200)
  const saveKey = useRef('');
  useEffect(() => { saveKey.current = crypto.randomUUID(); }, [text, settings]);
  const reloadHistory = () => businessAssociateApi.videoPrompts(contactId).then(setHistory);
  const save = async () => {
    if (saving) return;
    setSaving(true); setErr(null); setNote(null);
    try {
      const v = await businessAssociateApi.saveVideoPrompt(contactId, { reportId, language: settings.language === 'other' ? (settings.customLanguage.trim() || 'other') : settings.language, settings: { ...settings }, body: text, requestKey: saveKey.current });
      const already = history?.some(h => h.id === v.id);
      await reloadHistory().catch(() => setHistory(h => already ? h : [v, ...(h ?? [])].slice(0, 20)));
      setNote(already ? 'Already saved: no new version was added.' : 'Saved in the CRM as a new version.');
    } catch (e) { setErr(errorMessage(e)); } finally { setSaving(false); }
  };
  const remove = async (v: BaVideoPrompt) => {
    setErr(null); setNote(null);
    const done = await confirmAction({
      title: 'Delete this saved video prompt?', variant: 'destructive', confirmLabel: 'Delete',
      description: 'This version is removed from the CRM for good. The research and the other versions stay.',
      details: [`Saved ${dateTimeText(v.createdAt)} · ${v.language}${v.createdBy ? ` · ${v.createdBy}` : ''}`],
      onConfirm: () => businessAssociateApi.deleteVideoPrompt(v.id)
    });
    if (!done) return;
    setNote('Deleted.');
    await reloadHistory().catch(() => setHistory(h => (h ?? []).filter(x => x.id !== v.id)));
  };
  const copy = () => { navigator.clipboard?.writeText(text).then(() => setNote('Copied.'), () => setNote('Could not copy. Select the text and copy it by hand.')); };
  const open = (v: BaVideoPrompt) => {
    const base = defaultVideoSettings(report);
    const m = { ...base, ...(v.settings as Partial<VideoSettings>) };
    // versions saved before the dropdowns (8 Dec 2026) hold free text: fall back to the defaults for those choices
    if (!VIDEO_STYLES.some(x => x.value === m.style)) m.style = base.style;
    if (!VIDEO_VOICES.some(x => x.value === m.voice)) m.voice = base.voice;
    if (!videoSettingsFor(report).some(x => x.value === m.setting)) m.setting = base.setting;
    if (!(VIDEO_LENGTHS as readonly number[]).includes(m.durationSec)) m.durationSec = base.durationSec;
    setSettings(m); setText(v.body); setGenerated(''); setShowHistory(false);
    setNote(`Opened the version saved ${dateTimeText(v.createdAt)}${v.reportId && v.reportId !== reportId ? ' (written from earlier research)' : ''}.`);
  };
  const box = 'rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 w-full';
  const pickList = (title: string, key: 'facts' | 'opportunities' | 'competitors' | 'products', rows: { id: string; label: string; detail: string; confidence?: string }[], empty: string) => (
    <fieldset className="space-y-1">
      <legend className="font-semibold text-slate-900">{title}</legend>
      {rows.length === 0 ? <p className="text-slate-500">{empty}</p> : rows.map(r => (
        <label key={r.id} className="flex items-start gap-2 py-0.5">
          <input type="checkbox" className="mt-1" checked={settings[key].includes(r.id)} onChange={() => toggle(key, r.id)} />
          <span><span className="font-medium">{r.label}</span>{r.confidence && <span className="text-xs text-slate-500"> ({r.confidence.toLowerCase()})</span>}{r.detail && <span className="text-slate-600">: {r.detail}</span>}</span>
        </label>
      ))}
    </fieldset>
  );
  return (
    <div className="space-y-4 text-sm">
      <p className="text-slate-600">A prompt for a video tool, written from this research only: verified facts with sources, nothing invented. Generating, changing the language and regenerating cost nothing and run no research. Nothing is sent to the client.</p>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1"><span className="font-medium text-slate-700">Language</span>
          <select className={box} value={settings.language} onChange={e => set({ language: e.target.value as VideoLanguage })}>{VIDEO_LANGUAGES.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}</select></label>
        {settings.language === 'other' && <label className="space-y-1"><span className="font-medium text-slate-700">Which language</span>
          <input className={box} value={settings.customLanguage} maxLength={40} onChange={e => set({ customLanguage: e.target.value })} placeholder="e.g. Tamil" /></label>}
        <label className="space-y-1"><span className="font-medium text-slate-700">Length</span>
          <select className={box} value={settings.durationSec} onChange={e => set({ durationSec: Number(e.target.value) })}>{VIDEO_LENGTHS.map(n => <option key={n} value={n}>{n} seconds{n === 100 ? ' (recommended)' : ''}</option>)}</select></label>
        <label className="space-y-1"><span className="font-medium text-slate-700">Video style</span>
          <select className={box} value={settings.style} onChange={e => set({ style: e.target.value as VideoStyle })}>{VIDEO_STYLES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
        <label className="space-y-1"><span className="font-medium text-slate-700">Narrator</span>
          <select className={box} value={settings.voice} onChange={e => set({ voice: e.target.value as VideoVoice })}>{VIDEO_VOICES.map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
        <label className="space-y-1 sm:col-span-2"><span className="font-medium text-slate-700">Setting / background</span>
          <select className={box} value={settings.setting} onChange={e => set({ setting: e.target.value as VideoSetting })}>{videoSettingsFor(report).map(x => <option key={x.value} value={x.value}>{x.label}</option>)}</select></label>
        <label className="space-y-1 sm:col-span-2"><span className="font-medium text-slate-700">Anything to add (optional)</span>
          <textarea className={box} rows={2} value={settings.requirements} maxLength={2000} onChange={e => set({ requirements: e.target.value })} placeholder="e.g. show the sea face, mention the bridal packages" /></label>
      </div>
      <details className="rounded-xl border border-slate-200 p-3">
        <summary className="cursor-pointer font-semibold text-slate-900">What the video may use</summary>
        <div className="mt-3 space-y-3">
          {pickList('Verified findings', 'facts', options.facts, 'No verified, cited facts: the video states none.')}
          {pickList('Opportunities (not seen in the research)', 'opportunities', options.opportunities, 'None.')}
          {pickList('Competitors to name', 'competitors', options.competitors, 'No competitor with a source: none is named.')}
          {pickList('Amuwa products (2-3)', 'products', options.products, 'No product recommended by the research.')}
        </div>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        {!text ? <button type="button" className={tcBtn.primary} onClick={() => generate()}>Generate Cinematic Video Prompt</button>
          : <button type="button" className={tcBtn.secondary} onClick={() => { generate(); setNote(edited ? 'Regenerated: your hand edits were replaced. Not saved yet.' : 'Regenerated.'); }}>Regenerate</button>}
        {history && history.length > 0 && <button type="button" className={tcBtn.secondary} aria-expanded={showHistory} onClick={() => setShowHistory(v => !v)}>Previous prompts ({history.length})</button>}
      </div>
      {showHistory && history && (
        <ul className="rounded-xl border border-slate-200 divide-y divide-slate-100">
          {history.map(v => (
            <li key={v.id} className="p-3 flex flex-wrap items-center gap-2">
              <span className="flex-1 min-w-0">{dateTimeText(v.createdAt)} · {v.language}{v.createdBy ? ` · ${v.createdBy}` : ''}{v.reportId && v.reportId !== reportId ? ' · earlier research' : ''}</span>
              <button type="button" className={tcBtn.secondary} onClick={() => open(v)}>Open</button>
              <button type="button" className={tcBtn.secondary} aria-label={`Delete the version saved ${dateTimeText(v.createdAt)}`} onClick={() => void remove(v)}>Delete</button>
            </li>
          ))}
        </ul>
      )}
      {text && <>
        <textarea aria-label="Video prompt" value={text} onChange={e => { setText(e.target.value); setNote(null); }} rows={24} maxLength={40000} className="w-full rounded-xl border border-slate-300 p-3 font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500" />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={tcBtn.primary} disabled={saving || !text.trim()} onClick={() => void save()}>{saving ? 'Saving…' : 'Save prompt'}</button>
          <button type="button" className={tcBtn.secondary} onClick={copy}>Copy prompt</button>
          {edited && generated && !note && <span className="text-xs text-amber-800">Edited by hand: setting changes apply when you press Regenerate</span>}
          {note && <span role="status" className="text-xs text-slate-600">{note}</span>}
        </div>
        <p className="text-xs text-slate-500">Review it before use. Every scene's people and places are illustrative. Do not send the video to the client before it is reviewed and approved.</p>
      </>}
    </div>
  );
};

/**
 * The whole research as an editable document, downloaded as a PDF. It starts from the stored report (and the saved pitch); edits stay in this browser
 * tab until the report changes, and are not stored in the CRM. "Rebuild from the research" starts again from the report.
 */
const DocTab: React.FC<{ contactId: string; reportId: string; report: BaResearchReport; contact: BaContactDetail | null; researchedAt: string }> = ({ contactId, reportId, report, contact, researchedAt }) => {
  const draftKey = `ba.research.doc.${contactId}.${reportId}`;
  const [doc, setDoc] = useState<ResearchDoc | null>(null);
  const [fresh, setFresh] = useState<ResearchDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const show = (pitch: string | null) => {
      if (!live) return;
      const built = buildResearchDoc(report, { name: contact?.name ?? '', company: contact?.company ?? null, address: contact?.address ?? null, phone: contact?.phone ?? null, category: contact?.category ?? null }, researchedAt, pitch);
      setFresh(built);
      let draft: ResearchDoc | null = null;
      try { const raw = window.sessionStorage.getItem(draftKey); if (raw) draft = JSON.parse(raw) as ResearchDoc; } catch { draft = null; }
      setDoc(draft && Array.isArray(draft.sections) ? draft : built);
    };
    businessAssociateApi.researchPitch(contactId).then(p => show(p?.body ?? pitchText(buildPitch(report))), () => show(pitchText(buildPitch(report))));
    return () => { live = false; };
  }, [contactId, reportId, report, contact, researchedAt, draftKey]);
  if (!doc || !fresh) return <Spinner label="Preparing the document…" />;
  const change = (next: ResearchDoc) => { setDoc(next); setNote(null); try { window.sessionStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* storage blocked: the edit stays on screen only */ } };
  const setSection = (i: number, patch: Partial<ResearchDoc['sections'][number]>) => change({ ...doc, sections: doc.sections.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const edited = JSON.stringify(doc) !== JSON.stringify(fresh);
  const download = async () => {
    setBusy(true); setErr(null); setNote(null);
    try {
      const f = await businessAssociateApi.researchPdf(contactId, { title: doc.title, subtitle: doc.subtitle || null, sections: doc.sections.filter(x => x.heading.trim() || x.body.trim()) });
      const bytes = Uint8Array.from(atob(f.base64), ch => ch.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const a = document.createElement('a');
      a.href = url; a.download = f.fileName;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      setNote(`Downloaded ${f.fileName}.`);
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4 text-sm">
      <p className="text-slate-600">Edit any part of the research below, then download it as a PDF. Lines that start with "- " become bullet points. Your edits stay in this browser tab; they are not saved in the CRM.</p>
      <label className="block text-xs font-medium text-slate-600">Title
        <input className={`${tcInput} mt-1`} maxLength={200} value={doc.title} onChange={e => change({ ...doc, title: e.target.value })} />
      </label>
      <label className="block text-xs font-medium text-slate-600">Subtitle
        <input className={`${tcInput} mt-1`} maxLength={300} value={doc.subtitle} onChange={e => change({ ...doc, subtitle: e.target.value })} />
      </label>
      {doc.sections.map((x, i) => (
        <div key={i} className="rounded-xl border border-slate-200 p-3 space-y-2">
          <div className="flex items-center gap-2">
            <input aria-label={`Heading of section ${i + 1}`} className={`${tcInput} font-semibold`} maxLength={200} value={x.heading} onChange={e => setSection(i, { heading: e.target.value })} />
            <button type="button" className={tcBtn.row} onClick={() => change({ ...doc, sections: doc.sections.filter((_, j) => j !== i) })} aria-label={`Remove the section ${x.heading || i + 1}`}>Remove</button>
          </div>
          <textarea aria-label={`Text of ${x.heading || `section ${i + 1}`}`} value={x.body} onChange={e => setSection(i, { body: e.target.value })} rows={Math.min(14, Math.max(3, x.body.split('\n').length + 1))} maxLength={20000} className="w-full rounded-xl border border-slate-300 p-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500" />
        </div>
      ))}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={tcBtn.primary} disabled={busy || !doc.title.trim() || doc.sections.length === 0} onClick={() => void download()}><Download className="w-4 h-4" aria-hidden="true" /> {busy ? 'Making the PDF…' : 'Download PDF'}</button>
        {doc.sections.length < 30 && <button type="button" className={tcBtn.secondary} onClick={() => change({ ...doc, sections: [...doc.sections, { heading: 'Notes', body: '' }] })}>Add a section</button>}
        {edited && <button type="button" className={tcBtn.secondary} onClick={() => { setDoc(fresh); setNote('Rebuilt from the research.'); try { window.sessionStorage.removeItem(draftKey); } catch { /* nothing to clear */ } }}>Rebuild from the research</button>}
        {note && <span role="status" className="text-xs text-slate-600">{note}</span>}
      </div>
    </div>
  );
};

/** Google's attribution for Places details shown without a map: the text "Google Maps", unchanged, untranslated, on one line (Google's policy). */
const GoogleMapsAttribution: React.FC = () => (
  <p className="text-xs text-slate-500">Details from <span translate="no" className="whitespace-nowrap font-normal text-[12px] text-[#5E5E5E]" style={{ fontFamily: 'Roboto, sans-serif' }}>Google Maps</span>, read live when this page opened; the CRM does not store them.</p>
);

const CONFIDENCE_TEXT = { CONFIRMED: 'Confirmed', LIKELY: 'Likely', UNVERIFIED: 'Unverified' } as const;

/** Competitors from the stored lookup (Google Maps or free open map data) and how their websites compare with the client's. Nothing here is filled in from guesses. */
const CompetitorsTab: React.FC<{ report: BaResearchReport }> = ({ report }) => {
  const section = report.competitors;
  if (!section) return <Pending />;
  const table = comparisonTable(report);
  const insights = competitorInsights(report);
  const advantages = competitorAdvantagesOf(report);
  const chip = 'rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ring-inset';
  return (
    <div className="space-y-3 text-sm">
      <p className="flex flex-wrap items-center gap-2"><StateBadge state={section.state} /><span className="text-slate-600">{section.detail}</span></p>
      {insights.length > 0 && advantages.length === 0 && <ul className="rounded-xl bg-orange-50 border border-orange-200 p-3 list-disc pl-8 space-y-1 text-orange-900 font-medium">{insights.map(i => <li key={i}>{i}</li>)}</ul>}
      {advantages.length > 0 && (
        <div className="space-y-2">
          <p className="font-semibold text-slate-900">What competitors have</p>
          <ul className="space-y-2">
            {advantages.map(a => (
              <li key={a.key} className={`rounded-xl border p-3 ${a.kind === 'gap' ? 'border-orange-200 bg-orange-50' : 'border-slate-200'}`}>
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{a.label}</span>
                  <span className={`${chip} ${a.kind === 'gap' ? 'bg-white text-orange-800 ring-orange-200' : 'bg-slate-50 text-slate-700 ring-slate-200'}`}>{a.kind === 'gap' ? 'Not found for this client' : 'Ask the client'}</span>
                </p>
                <p className="mt-1 text-xs text-slate-700">
                  {a.evidence.map((e, i) => { const u = safeUrl(e.url); return <React.Fragment key={e.name}>{i > 0 && ', '}{u ? <a href={u} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">{e.name}</a> : e.name}{e.detail && `: ${e.detail}`}</React.Fragment>; })}
                </p>
                {a.serviceName && <p className="mt-1 text-xs text-slate-700"><span className="font-medium">Amuwa:</span> {a.serviceName}</p>}
                <p className="mt-1 text-xs text-slate-700"><span className="font-medium">Ask:</span> {a.question}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {table && (
        <ul className="space-y-2">
          {table.rows.filter(r => !r.isClient).map((r, idx) => {
            const item = section.items[idx];
            const ahead = table.columns.filter((c, i) => r.cells[i] === 'VERIFIED_PRESENT' && clientLacks(report, c.key));
            const ask = table.columns.filter((c, i) => r.cells[i] === 'VERIFIED_PRESENT' && !clientLacks(report, c.key) && table.rows[0].cells[i] !== 'VERIFIED_PRESENT');
            const both = table.columns.filter((_, i) => r.cells[i] === 'VERIFIED_PRESENT' && table.rows[0].cells[i] === 'VERIFIED_PRESENT');
            const link = safeUrl(r.link);
            const facts = [
              !item?.confidenceEvidence?.length && item?.distanceM != null && `about ${item.distanceM >= 1000 ? `${Math.round(item.distanceM / 100) / 10} km` : `${Math.round(item.distanceM / 10) * 10} m`} away`,
              item?.specialty,
              item?.google?.rating != null && `Google ${item.google.rating} / 5${item.google.reviews != null ? ` (${item.google.reviews} reviews)` : ''}`,
              item?.instagram?.followers != null && `Instagram ${item.instagram.followersText || item.instagram.followers}${item.instagram.posts != null ? `, ${item.instagram.posts} posts` : ''}`
            ].filter(Boolean);
            return (
              <li key={r.name} className="rounded-xl border border-slate-200 p-3">
                <p className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                  {link ? <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">{r.name}</a> : r.name}
                  {item?.confidence && <span className={`${chip} ${item.confidence === 'CONFIRMED' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-slate-50 text-slate-700 ring-slate-200'}`} title={item.confidenceEvidence?.join('; ')}>{CONFIDENCE_TEXT[item.confidence]}</span>}
                </p>
                {facts.length > 0 && <p className="text-xs text-slate-600">{facts.join(' · ')}</p>}
                {item?.confidenceEvidence && item.confidenceEvidence.length > 0 && <p className="text-xs text-slate-500">Why: {item.confidenceEvidence.join('; ')}</p>}
                {r.note && <p className="text-xs text-amber-800">Website: {r.note}</p>}
                {ahead.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-semibold text-orange-700">They have it, not found for this client</p>
                    <div className="mt-1 flex flex-wrap gap-1">{ahead.map(c => <span key={c.key} className={`${chip} bg-orange-50 text-orange-800 ring-orange-200`}>{c.label}</span>)}</div>
                  </div>
                )}
                {ask.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-semibold text-slate-600">They have it, ask the client</p>
                    <div className="mt-1 flex flex-wrap gap-1">{ask.map(c => <span key={c.key} className={`${chip} bg-slate-50 text-slate-700 ring-slate-200`}>{c.label}</span>)}</div>
                  </div>
                )}
                {both.length > 0 && <p className="mt-2 text-xs text-slate-500">Both have: {both.map(c => c.label).join(', ')}</p>}
                {ahead.length === 0 && ask.length === 0 && both.length === 0 && <p className="mt-1 text-xs text-slate-500">Nothing could be checked for this business yet.</p>}
              </li>
            );
          })}
        </ul>
      )}
      {(section.nearby?.length ?? 0) > 0 && (
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-medium text-slate-700">Also nearby on the map, not confirmed ({section.nearby!.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {section.nearby!.map(x => <li key={x.name}><span className="font-medium">{x.name}</span>: {x.evidence.join('; ')}{safeUrl(x.sourceUrl) && <> <a href={safeUrl(x.sourceUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">map</a></>}</li>)}
          </ul>
        </details>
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
      {usesGooglePlaces(report) ? <GoogleMapsAttribution /> : <p className="text-xs text-slate-500">Businesses come from free open map data (OpenStreetMap), so the list can be incomplete. "Requires manual confirmation" means no website is listed for that business or it could not be read, not that it has none.</p>}
    </div>
  );
};

/** Business Research opened from the menu: the Business Associate's clients, searchable, each opening its research in one click. */
const ClientPicker: React.FC<{ go: BaNavigate }> = ({ go }) => {
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<BaContactRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      setError(null);
      businessAssociateApi.contacts({ search: search.trim() || undefined, pageSize: 100 }).then(l => { if (live) { setRows(l.items); setTotal(l.total); } }, e => { if (live) { setError(errorMessage(e)); setRows([]); } });
    }, search ? 300 : 0);
    return () => { live = false; window.clearTimeout(t); };
  }, [search]);
  return (
    <div className="space-y-4">
      <PageTitle title="Business Research" subtitle="Choose a client to see, run or download their research." />
      <input className={`${tcInput} max-w-md`} type="search" aria-label="Search clients" placeholder="Search by name, business or phone" value={search} onChange={e => setSearch(e.target.value)} />
      {error && <ErrorBanner message={error} />}
      {rows && total > rows.length && <p className="text-xs text-slate-500">Showing {rows.length} of {total} clients. Search to find the others.</p>}
      {rows === null ? <Spinner label="Loading your clients…" /> : rows.length === 0 ? <EmptyState title={search ? 'No client matches this search' : 'No clients assigned to you yet'}>Clients appear here once a Telecaller hands a lead to you.</EmptyState> : (
        <ul className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {rows.map(r => (
            <li key={r.id}>
              <button type="button" onClick={() => go('research', { contactId: r.id })} className="w-full h-full text-left rounded-xl border border-slate-200 bg-white p-4 hover:border-blue-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                <span className="block font-semibold text-slate-900">{r.company || r.name}</span>
                <span className="block text-xs text-slate-500 mt-0.5">{[r.company ? r.name : null, r.category, r.location].filter(Boolean).join(' · ') || '\u00a0'}</span>
                <span className={`mt-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${r.researchedAt ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{r.researchedAt ? `Researched ${dateTimeText(r.researchedAt)}` : 'Not researched yet'}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

/** The n8n research's own written summary: what it found, strengths and opportunities, each with its source when it has one. */
const NarrativeBlock: React.FC<{ summary: ResearchNarrative }> = ({ summary }) => {
  const list = (title: string, rows: ResearchNarrativePoint[]) => rows.length > 0 && (
    <div><p className="font-semibold text-slate-900">{title}</p>
      <ul className="list-disc pl-5 space-y-1">{rows.map((r, i) => <li key={`${r.title}|${i}`}><span className="font-medium">{r.title}</span>{r.detail && <>: {r.detail}</>}{safeUrl(r.sourceUrl) && <> <a href={safeUrl(r.sourceUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">source</a></>}</li>)}</ul></div>
  );
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm space-y-2">
      {summary.headline && <p className="font-bold text-slate-900">{summary.headline}</p>}
      {summary.text && <p className="text-slate-700">{summary.text}</p>}
      {list('Strengths', summary.strengths)}
      {list('Opportunities', summary.opportunities)}
      {list('Could not be established', summary.unknowns)}
      <p className="text-xs text-slate-500">Researched with {summary.researchedWith}. Check anything you use with the client.</p>
    </div>
  );
};

/**
 * Business research workspace of one client. The research runs in n8n (server/ba/n8nResearch.ts); this page only asks for it,
 * shows its real stage while it runs and reads the stored report. Every figure comes from a stored finding with its source; nothing is invented.
 */
export const ResearchWorkspacePage: React.FC<{ go: BaNavigate; initialContactId?: string; restoreLast?: boolean }> = ({ go, initialContactId: opened, restoreLast }) => {
  // a reload keeps the client that was open; the menu always starts from the client list
  const contactId = opened ?? (restoreLast ? rememberedContact() : undefined);
  useEffect(() => { if (opened) { try { window.sessionStorage.setItem(REMEMBER_KEY, opened); } catch { /* storage blocked: only the reload memory is lost */ } } }, [opened]);

  const [contact, setContact] = useState<BaContactDetail | null>(null);
  const [status, setStatus] = useState<BaResearchStatus | undefined>(undefined);
  const [open, setOpen] = useState<Set<string>>(() => new Set());   // the cards that are open: all start closed so a phone shows the short list first
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notSetUp, setNotSetUp] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [site, setSite] = useState<string | null>(null);   // the website box; null: not edited, shows the one on the client's profile
  const timer = useRef<number | undefined>(undefined);
  const [google, setGoogle] = useState<BaResearchGoogle | null>(null);   // live Google Maps details of the places the report names (never stored)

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

  const reportId = status?.report?.id ?? null;
  const needsGoogle = usesGooglePlaces(status?.report?.report ?? null);
  useEffect(() => {
    if (!contactId || !reportId || !needsGoogle) { setGoogle(null); return; }
    let live = true;
    businessAssociateApi.researchGoogle(contactId).then(g => { if (live) setGoogle(g); }, () => { if (live) setGoogle({ configured: false, places: {} }); });
    return () => { live = false; };
  }, [contactId, reportId, needsGoogle]);

  // The research runs outside this page, so while a job is active the page asks again every 5 seconds (and stops as soon as it ends).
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

  const siteValue = site ?? contact?.profile?.website ?? '';
  // The website typed here is saved on the client's profile before the research starts; empty: the research
  // looks the business up on the free map by name and city.
  const startResearch = () => act(async () => {
    const typed = siteValue.trim();
    if (contact && contactId && typed !== (contact.profile?.website ?? '').trim()) {
      // only the profile's own fields: the save refuses any other key
      const profile: Record<string, string> = Object.fromEntries(PROFILE_FIELDS.map(p => [p.key, contact.profile?.[p.key]]).filter(([, v]) => typeof v === 'string' && v));
      if (typed) profile.website = typed; else delete profile.website;
      setContact(await businessAssociateApi.updateContact(contactId, { profile }));
      setSite(null);
    }
    return businessAssociateApi.requestResearch(contactId as string);
  });

  if (!contactId) return <ClientPicker go={go} />;

  const job = status?.job ?? null;
  const report = withGoogleDetails(trustedReport(status?.report?.report ?? null), google);
  const findings = report?.findings ?? [];
  const comp = completeness(report);
  // n8n reports have no partial retry: a new run researches everything again (and is paid for), so they offer only "Refresh research"
  // An n8n report (it has a written summary) is paid research: one per client, never refreshed (owner's decision, 7 Dec 2026; the server refuses too).
  const researchedOnce = !!report?.summary;
  const failed = researchedOnce ? [] : failedChecks(report);
  const gaps = findings.filter(f => f.state === 'NOT_DETECTED' || f.state === 'NO_VERIFIED_RESULT');
  const strengths = findings.filter(f => f.state === 'VERIFIED_PRESENT');
  const unverified = findings.filter(f => f.state === 'UNABLE_TO_VERIFY' || f.state === 'ACCESS_RESTRICTED' || f.state === 'REQUIRES_CONFIRMATION');
  const sources = [...(report?.sources ?? []).map(s => ({ url: s.url, label: s.title || s.url, note: `${s.provider} · ${dateTimeText(s.checkedAt)}` })),
    ...findings.filter(f => safeUrl(f.evidenceUrl)).map(f => ({ url: f.evidenceUrl as string, label: findingLabel(f.key), note: dateTimeText(f.checkedAt) }))];

  const toggle = (id: string) => setOpen(o => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const openPdf = () => { setOpen(o => new Set(o).add('pdf')); window.setTimeout(() => document.getElementById('research-pdf')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0); };
  const state = (k: ResearchFindingKey) => findings.find(f => f.key === k)?.state;
  const websiteRows = WEBSITE_KEYS.map(k => findings.find(f => f.key === k)).filter((f): f is ResearchFinding => !!f);
  const websiteHead = plain(state('website'));
  const competitorCount = report?.competitors?.state === 'VERIFIED_PRESENT' ? report.competitors.items.length : 0;
  const card = (id: string, title: string, icon: React.ReactNode, headline: string, tone: keyof typeof TONE, children: React.ReactNode) =>
    <SectionCard key={id} id={id} title={title} icon={icon} headline={headline} tone={tone} open={open.has(id)} onToggle={() => toggle(id)}>{children}</SectionCard>;
  const ico = 'w-5 h-5';

  return (
    <div className="max-w-2xl mx-auto space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <button type="button" className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline min-h-[44px]" onClick={() => go('tasks', { contactId })}><ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to the client</button>
        <button type="button" className="font-medium text-slate-600 hover:underline min-h-[44px]" onClick={() => go('research')}>Research another client</button>
      </div>
      <PageTitle
        title={contact ? contact.company || contact.name : 'Business Research'}
        subtitle={[contact?.category || report?.business?.category, report?.business?.city].filter(Boolean).join(' · ') || contact?.address || undefined}
        actions={contact ? <TemperatureBadge value={contact.leadTemperature} /> : undefined}
      />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {notSetUp && <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">Business research is not set up on this database yet. Ask the owner to run the latest migration; the rest of the dashboard is not affected.</div>}

      <section aria-label="Research status" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="text-sm">
          <p className="font-bold text-slate-900">{job ? `${job.retry ? 'Retry of failed checks: ' : ''}${JOB_TEXT[job.status]}` : 'Not researched yet'}{job?.stage && running ? `: ${job.stage}` : ''}</p>
          {report && <p className="text-xs text-slate-500 mt-0.5">Researched {dateTimeText(status!.report!.createdAt)}</p>}
          {job?.stagesDone.length && running ? <p className="text-xs text-emerald-700 mt-0.5">Done: {job.stagesDone.join(' · ')}</p> : null}
          {job?.error && <p className="text-xs text-amber-800 mt-0.5">Could not be done: {job.error}</p>}
          {!running && failed.length > 0 && <p className="text-xs text-amber-800 mt-0.5">Could not be verified last time: {failed.join(', ')}.</p>}
          {researchedOnce && <p className="text-xs text-slate-500 mt-0.5">Research is done once per client to save credit.</p>}
          {!report && !running && <p className="text-xs text-slate-500 mt-0.5">Opening this page never starts research: it starts only when you press the button.</p>}
          {report?.reusedFrom && <p className="text-xs text-slate-500 mt-0.5">{report.reusedFrom.refreshed.length ? `Reuses the research saved ${report.reusedFrom.savedAt ? dateTimeText(report.reusedFrom.savedAt) : 'earlier'}; researched again: ${report.reusedFrom.refreshed.join(', ')}.` : `Reuses the research saved ${report.reusedFrom.savedAt ? dateTimeText(report.reusedFrom.savedAt) : 'earlier'}.`}</p>}
        </div>
        {!running && contact && !researchedOnce && <ResearchInputsCard contact={contact} website={siteValue} onSaved={load} />}
        {!running && contact && !researchedOnce && (
          <label className="block text-xs text-slate-600">
            Client website <span className="text-slate-400">(optional: leave empty and the research searches for it)</span>
            <input className={`${tcInput} mt-1`} inputMode="url" maxLength={300} value={siteValue} placeholder="example.com" disabled={busy} onChange={e => setSite(e.target.value)} />
          </label>
        )}
        {running
          ? <button type="button" className={`${tcBtn.secondary} w-full sm:w-auto justify-center`} disabled={busy} onClick={() => void act(() => businessAssociateApi.cancelResearch(contactId))}><XCircle className="w-4 h-4" aria-hidden="true" /> Cancel research</button>
          : <div className="flex flex-col sm:flex-row gap-2">
            {!researchedOnce && <button type="button" className={`${tcBtn.primary} w-full sm:w-auto justify-center`} disabled={busy || notSetUp || status === undefined} onClick={() => void startResearch()}>
              {busy ? <><RefreshCw className="w-4 h-4 animate-spin" aria-hidden="true" /> Starting…</> : <><Microscope className="w-4 h-4" aria-hidden="true" /> {report ? 'Refresh research' : 'Generate Full Business Research'}</>}
            </button>}
            {failed.length > 0 && <button type="button" className={`${tcBtn.secondary} w-full sm:w-auto justify-center`} disabled={busy || notSetUp} onClick={() => void act(() => businessAssociateApi.retryResearch(contactId))}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Retry failed checks ({failed.length})</button>}
            {report && <button type="button" className={`${researchedOnce ? tcBtn.primary : tcBtn.secondary} w-full sm:w-auto justify-center`} onClick={openPdf}><Download className="w-4 h-4" aria-hidden="true" /> Edit & download PDF</button>}
          </div>}
      </section>
      {workerOfflineSuspected(job, now) && <div role="status" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm">This research is taking much longer than usual (it normally finishes in about a minute). Cancel it and ask again; if it happens again, tell the owner.</div>}
      {status === undefined && !error && <Spinner label="Loading the research…" />}

      {report?.identity && report.identity.confidence !== 'CONFIRMED' && (
        <div role={report.identity.confidence === 'UNCERTAIN' ? 'alert' : undefined} className={`p-3 rounded-xl text-sm border ${report.identity.confidence === 'UNCERTAIN' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
          <p className="font-semibold">{report.identity.confidence === 'LIKELY' ? 'This is probably the right business' : 'Not sure this is the right business: check before using these findings'}</p>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">{report.identity.evidence.map(e => <li key={e}>{e}</li>)}</ul>
        </div>
      )}

      {status !== undefined && (
        <div className="space-y-3">
          {card('overview', 'Overview', <Building2 className={ico} />, report?.summary?.headline || (report ? `${comp.resolved} of ${comp.total} checks done` : 'Not researched yet'), 'neutral', <>
            {report?.summary && <NarrativeBlock summary={report.summary} />}
            {report?.cost && <p className="text-xs text-slate-500">Research cost (estimate from the token counts): ₹{report.cost.totalInr.toFixed(2)} · {report.cost.searches} web {report.cost.searches === 1 ? 'search' : 'searches'} · report written by {report.cost.writer ?? 'unknown'}</p>}
            {contact && (
              <dl className="text-sm divide-y divide-slate-100">
                {([['Business', contact.company || contact.name], ['Category', contact.category || report?.business?.category], ['City', report?.business?.city], ['Address', contact.address], ['On the free map', report?.business?.mapListing ? (report.business.mapListing.address ?? 'Listed') : null], ['Phone (from the lead)', contact.phone], ['Lead temperature', contact.leadTemperature]] as const)
                  .filter(([, v]) => v).map(([k, v]) => <div key={k} className="py-1.5 flex flex-col sm:flex-row sm:gap-2"><dt className="sm:w-40 shrink-0 text-xs sm:text-sm text-slate-500">{k}</dt><dd className="text-slate-900 break-words">{v}</dd></div>)}
              </dl>
            )}
            {report && report.identity?.confidence === 'CONFIRMED' && <p className="text-xs text-emerald-700">Business identity confirmed: {report.identity.evidence.join('; ')}</p>}
          </>)}
          {card('website', 'Website', <Globe className={ico} />, report ? `${websiteHead.text}${websiteRows.length ? ` · ${websiteRows.filter(f => f.state === 'VERIFIED_PRESENT').length} of ${websiteRows.length} features found` : ''}` : 'Not researched yet', report ? websiteHead.tone : 'neutral',
            <FindingList rows={websiteRows} />)}
          {card('social', 'Instagram & social', <Instagram className={ico} />, plain(state('instagram')).text, plain(state('instagram')).tone, <>
            <FindingList rows={findings.filter(f => f.key === 'instagram' || f.key === 'social_activity')} />
            {report && <p className="text-xs text-slate-500">"To confirm" means no account was found: ask the client for their handle.</p>}
          </>)}
          {card('google', 'Google listing', <MapPin className={ico} />, plain(state('google_listing')).text, plain(state('google_listing')).tone, <>
            <FindingList rows={findings.filter(f => f.key === 'google_listing')} />
            {report?.business?.googlePlaceId && <GoogleMapsAttribution />}
          </>)}
          {card('competitors', 'Competitors', <Users className={ico} />, !report ? 'Not researched yet' : competitorCount ? `${competitorCount} found nearby` : plain(report.competitors?.state).text, 'neutral',
            report ? <CompetitorsTab report={report} /> : <Pending />)}
          {card('ideas', 'Gaps & products to offer', <Lightbulb className={ico} />, report ? `${report.recommendations.length} product ${report.recommendations.length === 1 ? 'idea' : 'ideas'} · ${gaps.length} ${gaps.length === 1 ? 'gap' : 'gaps'}` : 'Not researched yet', report?.recommendations.length ? 'good' : 'neutral', !report ? <Pending /> : <>
            <h3 className="text-sm font-bold text-slate-900">Products to offer</h3>
            {report.recommendations.length === 0 ? <p className="text-sm text-slate-600">No Amuwa service is recommended from the verified findings.</p> : (
              <ul className="space-y-2">
                {report.recommendations.map(r => (
                  <li key={r.serviceCode} className="rounded-xl border border-slate-200 p-3 text-sm space-y-1">
                    <p className="flex flex-wrap items-center gap-2"><span className="font-bold text-slate-900">{r.serviceName}</span><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ring-inset ${r.priority === 'HIGH' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'}`}>{r.priority === 'HIGH' ? 'High priority' : r.priority === 'MEDIUM' ? 'Medium priority' : 'Possible'}</span></p>
                    <p className="text-slate-700">{r.finding}{safeUrl(r.evidenceUrl) && <> <a href={safeUrl(r.evidenceUrl)!} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline">source</a></>}</p>
                    <p><span className="font-medium">Ask the client:</span> {r.discoveryQuestion}</p>
                    <p><span className="font-medium">Show in the demo:</span> {r.demoFeature}</p>
                    <details className="text-slate-600"><summary className="cursor-pointer text-xs font-medium text-blue-700">Why it fits</summary>
                      <p className="mt-1"><span className="font-medium">Possible problem:</span> {r.problem}</p>
                      <p><span className="font-medium">Why it fits:</span> {r.why}</p>
                      <p><span className="font-medium">Possible benefit:</span> {r.benefit}</p>
                      <p className="text-xs text-slate-500">{r.confidence === 'HIGH' ? 'High' : 'Medium'} confidence</p>
                    </details>
                  </li>
                ))}
              </ul>
            )}
            {(report.suggestions?.length ?? 0) > 0 && <>
              <h3 className="text-sm font-bold text-slate-900 pt-1">Also pitch</h3>
              <ul className="space-y-1 text-sm text-slate-700">
                {report.suggestions!.map(x => <li key={x.serviceCode}><span className="font-semibold text-slate-900">{x.serviceName}</span>{x.problem ? `: ${x.why}` : ''}{x.discoveryQuestion && <span className="block text-xs text-slate-500">Ask: {x.discoveryQuestion}</span>}</li>)}
              </ul>
              <p className="text-xs text-slate-500">Offered to every client, not based on a gap found in this research.</p>
            </>}
            <h3 className="text-sm font-bold text-slate-900 pt-1">Gaps found</h3>
            {gaps.length === 0 ? <p className="text-sm text-slate-600">Nothing was found missing.</p> : <FindingList rows={gaps} />}
            {gaps.length > 0 && <p className="text-xs text-slate-500">"Not detected" means it was looked for and not seen. Confirm it with the client before you say it.</p>}
            {strengths.length > 0 && <><h3 className="text-sm font-bold text-slate-900 pt-1">Already doing well</h3><p className="text-sm text-slate-700">{strengths.map(f => findingLabel(f.key)).join(', ')}</p></>}
            {(unverified.length > 0 || report.toConfirm.length > 0) && <><h3 className="text-sm font-bold text-slate-900 pt-1">Ask the client to confirm</h3>
              <p className="text-sm text-slate-700">{[...new Set([...unverified.map(f => findingLabel(f.key)), ...report.toConfirm.map(findingLabel)])].join(', ')}</p></>}
          </>)}
          {card('pitch', 'Sales pitch', <MessageSquare className={ico} />, report ? 'Ready to edit, save and copy' : 'Not researched yet', 'neutral',
            report && status?.report ? <PitchTab contactId={contactId} reportId={status.report.id} report={report} /> : <Pending />)}
          {card('video', 'Personalized Business Journey Video', <Film className={ico} />, report ? 'Generate a cinematic video prompt, in Hinglish by default' : 'Not researched yet', 'neutral',
            report && status?.report ? <VideoTab contactId={contactId} reportId={status.report.id} report={report} /> : <Pending />)}
          {card('sources', 'Sources', <Link2 className={ico} />, sources.length ? `${sources.length} ${sources.length === 1 ? 'link' : 'links'} checked` : 'None yet', 'neutral', sources.length === 0 ? <Pending /> : (
            <ul className="divide-y divide-slate-100 text-sm">
              {sources.map((x, i) => <li key={`${x.url}|${i}`} className="py-2"><a href={safeUrl(x.url) ?? undefined} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-700 hover:underline break-all">{x.label}</a><span className="block text-xs text-slate-500">{x.note}</span></li>)}
            </ul>
          ))}
          {card('pdf', 'Edit & download PDF', <FileDown className={ico} />, report ? 'Edit the report, then download it' : 'Not researched yet', 'neutral',
            report && status?.report ? <DocTab contactId={contactId} reportId={status.report.id} report={report} contact={contact} researchedAt={dateTimeText(status.report.createdAt)} /> : <Pending />)}
        </div>
      )}
    </div>
  );
};

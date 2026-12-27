import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { BaAssignee, DemoConfig, StaffLocale, TelecallerAssignee, TelecallerBaLink } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi, demoPipelineApi, telecallerApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { Card, CardHead } from '../tasks/head/headParts';
import { ErrorBanner, Field, Pager, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';
import { LANGUAGES, languageName, timeZones } from './locales';

const HEADLINES: [DemoConfig['headlineMetric'], string][] = [
  ['DEMOS_COMPLETED', 'Demos completed successfully'], ['SHOW_RATE', 'Show rate'], ['DEMO_TO_SALE', 'Demo to sale'], ['DEMOS_BOOKED', 'Demos booked']
];

/**
 * Demo setup: everyone's own languages and time zone; for a Department Head, the products each Business Associate demos and their daily
 * limit; for the CEO / MD, how long each product's demo takes; for the MD, the headline metric of telecaller performance.
 */
export const DemoSetupPage: React.FC<{ manage?: boolean }> = ({ manage = false }) => {
  const [config, setConfig] = useState<DemoConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { demoPipelineApi.config().then(setConfig, err => setError(errorMessage(err))); }, []);
  return (
    <div className="space-y-5">
      <PageTitle title="Demo setup" subtitle="Telecallers book demos during the call; the system picks the Business Associate by product, language, working hours and load." />
      {error && <ErrorBanner message={error} />}
      <MyLanguages />
      {manage && config && <BusinessAssociates products={config.products} />}
      {manage && <TelecallerLinks />}
      {config && config.canEditProducts && <ProductLengths config={config} onSaved={setConfig} />}
      {config && config.canEditProducts && config.defaultHours && <DefaultHoursCard config={config} onSaved={setConfig} />}
      {config && config.canEditHeadline && <Headline config={config} onSaved={setConfig} />}
    </div>
  );
};

const LanguageEditor: React.FC<{ value: StaffLocale['languages']; onChange: (v: StaffLocale['languages']) => void; idPrefix: string }> = ({ value, onChange, idPrefix }) => (
  <div className="space-y-2">
    {value.map((l, i) => (
      <div key={i} className="flex gap-2">
        <select className={tcInput} aria-label={`Language ${i + 1}`} value={l.code} onChange={e => onChange(value.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))}>
          {LANGUAGES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
        </select>
        <select className={tcInput} aria-label={`Level of language ${i + 1}`} value={l.level} onChange={e => onChange(value.map((x, j) => (j === i ? { ...x, level: e.target.value as typeof x.level } : x)))}>
          <option value="NATIVE">Native</option><option value="FLUENT">Fluent</option><option value="WORKING">Working</option>
        </select>
        <button type="button" className={tcBtn.secondary} onClick={() => onChange(value.filter((_, j) => j !== i))} aria-label={`Remove language ${i + 1}`}>Remove</button>
      </div>
    ))}
    <button type="button" id={`${idPrefix}-add`} className={tcBtn.secondary} onClick={() => onChange([...value, { code: 'en', level: 'FLUENT' }])}>Add a language</button>
  </div>
);

const MyLanguages: React.FC = () => {
  const [me, setMe] = useState<StaffLocale | null>(null);
  const [langs, setLangs] = useState<StaffLocale['languages']>([]);
  const [tz, setTz] = useState('');
  const [country, setCountry] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const zones = useMemo(timeZones, []);
  useEffect(() => { demoPipelineApi.myLocale().then(m => { setMe(m); setLangs(m.languages); setTz(m.timezone); setCountry(m.country || ''); }, err => setError(errorMessage(err))); }, []);
  const save = async () => {
    setError(null); setMsg(null);
    try { const m = await demoPipelineApi.setMyLocale({ languages: langs, timezone: tz || null, country: country || null }); setMe(m); setMsg('Saved.'); } catch (err) { setError(errorMessage(err)); }
  };
  return (
    <Card>
      <CardHead title="My languages and time zone" hint="Demos are matched to people who speak the client's language; times are worked out in your time zone." />
      <div className="px-5 pb-5 space-y-3">
        {error && <ErrorBanner message={error} />}
        {!me ? <Spinner label="Loading…" /> : <>
          <LanguageEditor value={langs} onChange={setLangs} idPrefix="me" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Time zone" htmlFor="me-tz"><select id="me-tz" className={tcInput} value={tz} onChange={e => setTz(e.target.value)}>{zones.map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}</select></Field>
            <Field label="Country (2 letters)" htmlFor="me-country"><input id="me-country" className={tcInput} maxLength={2} value={country} onChange={e => setCountry(e.target.value.toUpperCase())} placeholder="IN" /></Field>
          </div>
          <div className="flex items-center gap-3"><button type="button" className={tcBtn.primary} onClick={() => void save()}>Save</button>{msg && <span role="status" className="text-sm text-emerald-700">{msg}</span>}</div>
        </>}
      </div>
    </Card>
  );
};

const BusinessAssociates: React.FC<{ products: DemoConfig['products'] }> = ({ products }) => {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; items: StaffLocale[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { demoPipelineApi.businessAssociates(page, 10).then(setData, err => (setError(errorMessage(err)), setData({ total: 0, items: [] }))); }, [page]);
  useEffect(load, [load]);
  return (
    <Card>
      <CardHead title="Business Associates" hint="The products each one demos and how many demos a day. Only people with a product are offered for it." />
      <div className="px-5 pb-5 space-y-3">
        {error && <ErrorBanner message={error} />}
        {data === null ? <Spinner label="Loading…" /> : data.items.length === 0 ? <p className="text-sm text-slate-500">No Business Associate yet.</p> :
          data.items.map(b => <BaRow key={b.profileId} ba={b} products={products} />)}
        {data && data.total > 10 && <Pager page={page} pageSize={10} total={data.total} noun="Business Associates" onPage={setPage} />}
      </div>
    </Card>
  );
};

const BaRow: React.FC<{ ba: StaffLocale; products: DemoConfig['products'] }> = ({ ba, products }) => {
  const [skills, setSkills] = useState<string[]>(ba.skills);
  const [max, setMax] = useState(String(ba.maxDemosPerDay));
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null); setMsg(null);
    try { await demoPipelineApi.setBusinessAssociate(ba.profileId, { skills, maxDemosPerDay: Number(max) || 6 }); setMsg('Saved.'); } catch (err) { setError(errorMessage(err)); }
  };
  return (
    <div className="rounded-xl border border-slate-200 p-3 space-y-2" data-testid={`ba-${ba.profileId}`}>
      <div className="flex flex-wrap items-baseline gap-2"><span className="font-semibold text-slate-900">{ba.name}</span>
        <span className="text-xs text-slate-500">{ba.languages.length ? ba.languages.map(l => languageName(l.code)).join(', ') : 'No language set'} · {ba.timezone.replace(/_/g, ' ')}</span></div>
      {error && <ErrorBanner message={error} />}
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {products.map(p => (
          <label key={p.serviceCode} className="inline-flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={skills.includes(p.serviceCode)} onChange={e => setSkills(s => (e.target.checked ? [...s, p.serviceCode] : s.filter(x => x !== p.serviceCode)))} /> {p.name}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Demos a day (at most)" htmlFor={`max-${ba.profileId}`}><input id={`max-${ba.profileId}`} type="number" min={1} max={30} className={`${tcInput} w-28`} value={max} onChange={e => setMax(e.target.value)} /></Field>
        <button type="button" className={tcBtn.primary} onClick={() => void save()}>Save</button>{msg && <span role="status" className="text-sm text-emerald-700">{msg}</span>}
      </div>
    </div>
  );
};

const ProductLengths: React.FC<{ config: DemoConfig; onSaved: (c: DemoConfig) => void }> = ({ config, onSaved }) => {
  const [error, setError] = useState<string | null>(null);
  const [edit, setEdit] = useState<Record<string, { d: string; b: string }>>({});
  const save = async (code: string) => {
    const e = edit[code];
    if (!e) return;
    setError(null);
    try { onSaved(await demoPipelineApi.saveProduct(code, { durationMinutes: Number(e.d), bufferMinutes: Number(e.b) })); setEdit(x => { const n = { ...x }; delete n[code]; return n; }); } catch (err) { setError(errorMessage(err)); }
  };
  return (
    <Card>
      <CardHead title="How long each product's demo takes" hint="The buffer after a demo is kept free, so a demo that runs a little long does not make the next client wait." />
      <div className="px-5 pb-5 space-y-2">
        {error && <ErrorBanner message={error} />}
        {config.products.map(p => {
          const e = edit[p.serviceCode] ?? { d: String(p.durationMinutes), b: String(p.bufferMinutes) };
          return (
            <div key={p.serviceCode} className="flex flex-wrap items-end gap-2">
              <span className="flex-1 min-w-[10rem] text-sm font-medium text-slate-800">{p.name}
                {p.actual && <span className="block text-xs font-normal text-slate-500" data-testid={`actual-${p.serviceCode}`}>Real demos (last 90 days, {p.actual.demos}): usually {p.actual.medianMinutes} min, 8 in 10 within {p.actual.p80Minutes} min</span>}</span>
              <Field label="Minutes" htmlFor={`dur-${p.serviceCode}`}><input id={`dur-${p.serviceCode}`} type="number" min={15} max={240} className={`${tcInput} w-24`} value={e.d} onChange={ev => setEdit(x => ({ ...x, [p.serviceCode]: { ...e, d: ev.target.value } }))} /></Field>
              <Field label="Buffer" htmlFor={`buf-${p.serviceCode}`}><input id={`buf-${p.serviceCode}`} type="number" min={0} max={120} className={`${tcInput} w-24`} value={e.b} onChange={ev => setEdit(x => ({ ...x, [p.serviceCode]: { ...e, b: ev.target.value } }))} /></Field>
              <button type="button" className={tcBtn.secondary} disabled={!edit[p.serviceCode]} onClick={() => void save(p.serviceCode)}>Save</button>
            </div>
          );
        })}
      </div>
    </Card>
  );
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** (20270627000100) When demos can be booked with a Business Associate who has not set My availability yet, and how soon a demo may start. */
const DefaultHoursCard: React.FC<{ config: DemoConfig; onSaved: (c: DemoConfig) => void }> = ({ config, onSaved }) => {
  const [h, setH] = useState(config.defaultHours!);
  const [notice, setNotice] = useState(String(config.minNoticeMinutes));
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const save = async () => {
    setError(null); setMsg(null);
    try { onSaved(await demoPipelineApi.saveSettings({ defaultHours: h, minNoticeMinutes: Number(notice) || 0 })); setMsg('Saved.'); } catch (err) { setError(errorMessage(err)); }
  };
  return (
    <Card>
      <CardHead title="Default demo hours" hint="Used only for a Business Associate who has not set their own hours in My availability. Their own hours always win." />
      <div className="px-5 pb-5 space-y-3">
        {error && <ErrorBanner message={error} />}
        <div className="flex flex-wrap items-end gap-3">
          <Field label="From" htmlFor="dh-start"><input id="dh-start" type="time" step={900} className={`${tcInput} w-32`} value={h.start} onChange={e => setH({ ...h, start: e.target.value })} /></Field>
          <Field label="To" htmlFor="dh-end"><input id="dh-end" type="time" step={900} className={`${tcInput} w-32`} value={h.end === '24:00' ? '00:00' : h.end} onChange={e => setH({ ...h, end: e.target.value === '00:00' ? '24:00' : e.target.value })} /></Field>
          <Field label="Notice before a demo (minutes)" htmlFor="dh-notice"><input id="dh-notice" type="number" min={0} max={1440} className={`${tcInput} w-32`} value={notice} onChange={e => setNotice(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1" role="group" aria-label="Default days">
          {[1, 2, 3, 4, 5, 6, 0].map(d => (
            <label key={d} className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={h.weekdays.includes(d)} onChange={e => setH({ ...h, weekdays: e.target.checked ? [...h.weekdays, d] : h.weekdays.filter(x => x !== d) })} /> {DAYS[d]}</label>
          ))}
        </div>
        <div className="flex items-center gap-3"><button type="button" className={tcBtn.primary} onClick={() => void save()}>Save</button>{msg && <span role="status" className="text-sm text-emerald-700">{msg}</span>}</div>
      </div>
    </Card>
  );
};

const Headline: React.FC<{ config: DemoConfig; onSaved: (c: DemoConfig) => void }> = ({ config, onSaved }) => {
  const [error, setError] = useState<string | null>(null);
  return (
    <Card>
      <CardHead title="Telecaller headline metric" hint="What telecaller performance ranks by. The other figures are shown alongside." />
      <div className="px-5 pb-5">
        {error && <ErrorBanner message={error} />}
        <select className={`${tcInput} max-w-sm`} aria-label="Headline metric" value={config.headlineMetric}
          onChange={e => { setError(null); demoPipelineApi.saveSettings({ headlineMetric: e.target.value as DemoConfig['headlineMetric'] }).then(onSaved, err => setError(errorMessage(err))); }}>
          {HEADLINES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
    </Card>
  );
};

/**
 * Telecaller -> Business Associate links (20270327000100): the Business Associate who receives a Telecaller's leads and demo requests. A lead the
 * Telecaller saves is handed to that Business Associate straight away (the same lead, one contact per lead). A Telecaller without a link keeps
 * the Convert button. The Department Head sets links inside their own department; the database checks it.
 */
const TelecallerLinks: React.FC = () => {
  const [telecallers, setTelecallers] = useState<TelecallerAssignee[] | null>(null);
  const [bas, setBas] = useState<BaAssignee[]>([]);
  const [links, setLinks] = useState<TelecallerBaLink[]>([]);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const load = useCallback(() => {
    Promise.all([telecallerApi.assignable(), businessAssociateApi.assignees(), businessAssociateApi.baLinks()]).then(
      ([t, b, l]) => { setTelecallers(t); setBas(b); setLinks(l); setChoice(Object.fromEntries(l.map(x => [x.telecallerId, x.baId]))); },
      err => { setError(errorMessage(err)); setTelecallers([]); }
    );
  }, []);
  useEffect(load, [load]);
  const save = async (t: TelecallerAssignee, baId: string | null) => {
    setSaving(t.id); setMsg(null); setError(null);
    try { await businessAssociateApi.setBaLink(t.id, baId); setMsg(baId ? `${t.name}'s leads now go to ${bas.find(b => b.id === baId)?.name ?? 'the Business Associate'}.` : `${t.name} has no linked Business Associate.`); load(); } catch (err) { setError(errorMessage(err)); } finally { setSaving(null); }
  };
  return (
    <Card label="Telecaller links">
      <CardHead title="Telecaller → Business Associate" hint="Leads a Telecaller saves go to the linked Business Associate automatically" />
      <div className="px-5 pb-5 space-y-3">
        {error && <ErrorBanner message={error} />}
        {msg && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{msg}</div>}
        {telecallers === null ? <Spinner label="Loading…" /> : telecallers.length === 0 ? <p className="text-sm text-slate-500">No Telecaller in your department yet.</p> : (
          <ul className="divide-y divide-slate-100">
            {telecallers.map(t => {
              const current = links.find(l => l.telecallerId === t.id)?.baId ?? '';
              return (
                <li key={t.id} className="py-2.5 flex flex-wrap items-center gap-3">
                  <span className="min-w-[10rem] flex-1 text-sm font-semibold text-slate-900">{t.name}</span>
                  <label className="sr-only" htmlFor={`tl-${t.id}`}>Business Associate for {t.name}</label>
                  <select id={`tl-${t.id}`} className={`${tcInput} max-w-xs`} value={choice[t.id] ?? ''} onChange={e => setChoice(c => ({ ...c, [t.id]: e.target.value }))}>
                    <option value="">No linked Business Associate</option>
                    {bas.filter(b => b.departmentId === t.departmentId).map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </select>
                  <button type="button" className={tcBtn.secondary} disabled={saving === t.id || (choice[t.id] ?? '') === current} onClick={() => void save(t, choice[t.id] || null)}>{saving === t.id ? 'Saving…' : 'Save'}</button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Card>
  );
};

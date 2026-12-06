import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ARRANGEMENT_HELP, ARRANGEMENT_LABEL, ARRANGEMENTS, arrangementApi, arrangementProblems, ArrangementsNotInstalled, cleanDraft, daysText,
  newRequestId, WEEKDAYS,
  type Arrangement, type ArrangementDraft, type BulkPreview, type Policy, type PolicyChoice, type PolicyFilter, type PolicyList,
  type PolicyOffice, type PolicyRow
} from '../../lib/workArrangements';

/**
 * Attendance → Work arrangements (company HR staff and the Super Admin). Migration 20270414000100.
 * Where each employee is meant to work: one office, several offices, hybrid, work from home or field. Not used by Punch In / Punch Out
 * yet. Nobody is mapped automatically; a change starts on a date and never rewrites past days. The database checks every rule again.
 */
const PAGE = 100;
const input = 'w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm';
const btn = 'h-10 px-4 rounded-xl text-sm font-bold border disabled:opacity-50';
const primary = `${btn} bg-blue-600 border-blue-600 text-white`;
const plain = `${btn} bg-white border-slate-300 text-slate-700`;
const day = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }) : '');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '');

const Note: React.FC<{ tone?: 'error' | 'ok' | 'info' | 'warn'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <div role={tone === 'error' ? 'alert' : 'status'} className={`text-sm rounded-xl px-3 py-2 border ${tone === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800'
    : tone === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : tone === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900'
    : 'bg-slate-50 border-slate-200 text-slate-700'}`}>{children}</div>
);

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); return null; } finally { setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

const officeText = (o: PolicyOffice) => `${o.name} (${o.code})`;

/** One line for an arrangement, and whether any of its offices cannot be used for checks yet. */
export function describePolicy(p: Policy): { text: string; notReady: PolicyOffice[] } {
  const offices = [p.primaryOffice, ...p.extraOffices].filter((o): o is PolicyOffice => !!o);
  const notReady = offices.filter(o => !o.ready);
  const text = p.arrangement === 'OFFICE' ? `One office: ${p.primaryOffice ? officeText(p.primaryOffice) : '-'}`
    : p.arrangement === 'MULTI_OFFICE' ? `Several offices: ${offices.map(o => o.code).join(', ')}`
    : p.arrangement === 'HYBRID' ? `Hybrid: ${offices.map(o => o.code).join(', ')}; from home on ${daysText(p.remoteDays)}`
    : p.arrangement === 'REMOTE' ? 'Work from home'
    : `Field${p.primaryOffice ? `, home office ${p.primaryOffice.code}` : ''}${p.fieldPunchOutAllowed ? '; may punch out in the field' : ''}`;
  return { text, notReady };
}

const PolicyLine: React.FC<{ p: Policy; today: string }> = ({ p, today }) => {
  const d = describePolicy(p);
  return (
    <span>
      <span className="font-semibold text-slate-800">{d.text}</span>
      {p.effectiveFrom > today ? <span className="text-slate-500"> from {day(p.effectiveFrom)}</span> : null}
      {p.effectiveTo ? <span className="text-slate-500"> until {day(p.effectiveTo)}</span> : null}
      {d.notReady.length ? <span className="block text-xs text-amber-800">Not checked yet: {d.notReady.map(o => o.code).join(', ')} {d.notReady.length === 1 ? 'is' : 'are'} not
        confirmed and switched on (Offices tab).</span> : null}
    </span>
  );
};

/** The arrangement fields, shared by "Change" (one person) and the bulk panel. */
const ArrangementForm: React.FC<{
  idPrefix: string; offices: PolicyOffice[]; today: string; initial: Policy | null; preset?: Partial<ArrangementDraft>;
  busy: boolean; submitLabel: string; onSubmit: (c: PolicyChoice) => void; onCancel: () => void; error: string | null;
}> = ({ idPrefix, offices, today, initial, preset, busy, submitLabel, onSubmit, onCancel, error }) => {
  const [d, setD] = useState<ArrangementDraft>(() => ({
    arrangement: initial?.arrangement ?? '', primaryOffice: initial?.primaryOffice?.id ?? null,
    extraOffices: initial?.extraOffices.map(o => o.id) ?? [], remoteDays: initial?.remoteDays ?? [],
    fieldPunchOutAllowed: initial?.fieldPunchOutAllowed ?? false, effectiveFrom: today, reason: '', ...preset
  }));
  const [tried, setTried] = useState(false);
  const clean = cleanDraft(d);
  const problems = arrangementProblems(clean, today);
  const a = d.arrangement;
  const set = <K extends keyof ArrangementDraft>(k: K, v: ArrangementDraft[K]) => setD(x => ({ ...x, [k]: v }));
  const toggle = (k: 'extraOffices' | 'remoteDays', v: string | number) =>
    setD(x => ({ ...x, [k]: (x[k] as (string | number)[]).includes(v) ? (x[k] as (string | number)[]).filter(y => y !== v) : [...(x[k] as (string | number)[]), v] }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (problems.length || !clean.arrangement) return;
    onSubmit({ ...clean, arrangement: clean.arrangement as Arrangement });
  };
  const hasOffice = a === 'OFFICE' || a === 'MULTI_OFFICE' || a === 'HYBRID' || a === 'FIELD';
  return (
    <form className="space-y-3" onSubmit={submit} noValidate>
      <fieldset>
        <legend className="text-sm font-semibold text-slate-700">Work arrangement</legend>
        <div className="mt-1 grid gap-2 sm:grid-cols-2">
          {ARRANGEMENTS.map(x => (
            <label key={x} className={`flex gap-2 rounded-xl border px-3 py-2 text-sm cursor-pointer ${a === x ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white'}`}>
              <input type="radio" name={`${idPrefix}-arr`} value={x} checked={a === x} onChange={() => set('arrangement', x)} className="mt-0.5" />
              <span><span className="font-bold text-slate-800">{ARRANGEMENT_LABEL[x]}</span><span className="block text-xs text-slate-600">{ARRANGEMENT_HELP[x]}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {hasOffice ? (
        <label className="block text-sm font-semibold text-slate-700" htmlFor={`${idPrefix}-office`}>{a === 'FIELD' ? 'Home office (optional)' : 'Main office'}
          <select id={`${idPrefix}-office`} className={input} value={d.primaryOffice ?? ''} onChange={e => set('primaryOffice', e.target.value || null)}>
            <option value="">{a === 'FIELD' ? 'None' : 'Choose an office'}</option>
            {offices.map(o => <option key={o.id} value={o.id}>{officeText(o)}{o.ready ? '' : ' - not switched on yet'}</option>)}
          </select></label>
      ) : null}
      {a === 'MULTI_OFFICE' || a === 'HYBRID' ? (
        <fieldset>
          <legend className="text-sm font-semibold text-slate-700">{a === 'MULTI_OFFICE' ? 'Extra offices' : 'Extra offices (optional)'}</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {offices.filter(o => o.id !== d.primaryOffice).map(o => (
              <label key={o.id} className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 h-10 text-sm">
                <input type="checkbox" checked={d.extraOffices.includes(o.id)} onChange={() => toggle('extraOffices', o.id)} />{officeText(o)}</label>
            ))}
            {offices.length < 2 ? <span className="text-sm text-slate-500">Add another office on the Offices tab first.</span> : null}
          </div>
        </fieldset>
      ) : null}
      {a === 'HYBRID' ? (
        <fieldset>
          <legend className="text-sm font-semibold text-slate-700">Weekdays from home</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {WEEKDAYS.map(w => (
              <label key={w.n} className={`flex items-center gap-2 rounded-xl border px-3 h-10 text-sm ${d.remoteDays.includes(w.n) ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white'}`}>
                <input type="checkbox" checked={d.remoteDays.includes(w.n)} onChange={() => toggle('remoteDays', w.n)} aria-label={w.long} />{w.short}</label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {a === 'FIELD' ? (
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={d.fieldPunchOutAllowed} onChange={e => set('fieldPunchOutAllowed', e.target.checked)} className="mt-1" />
          <span><span className="font-semibold">May punch out in the field</span> (standing permission: Punch Out at a customer without a field duty for that day)</span></label>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold text-slate-700" htmlFor={`${idPrefix}-from`}>Starts on
          <input id={`${idPrefix}-from`} type="date" className={input} min={today} value={d.effectiveFrom} onChange={e => set('effectiveFrom', e.target.value)} /></label>
        <label className="block text-sm font-semibold text-slate-700" htmlFor={`${idPrefix}-reason`}>Reason (5 to 500 characters)
          <input id={`${idPrefix}-reason`} className={input} value={d.reason} maxLength={500} onChange={e => set('reason', e.target.value)}
            placeholder="e.g. works from the Pune office" /></label>
      </div>
      {tried && problems.length ? <Note tone="error"><ul className="list-disc pl-5">{problems.map(p => <li key={p}>{p}</li>)}</ul></Note> : null}
      {error ? <Note tone="error">{error}</Note> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
        <button type="button" className={plain} onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
};

const ClearForm: React.FC<{ row: PolicyRow; today: string; onDone: () => void }> = ({ row, today, onDone }) => {
  const a = useAction();
  const [from, setFrom] = useState(today);
  const [reason, setReason] = useState('');
  const ok = reason.trim().length >= 5 && from >= today;
  return (
    <form className="space-y-2 border-t border-slate-200 pt-3" onSubmit={async e => {
      e.preventDefault();
      const r = await a.run(() => arrangementApi.clear(row.profileId, from, reason));
      if (r) onDone();
    }}>
      <h4 className="font-bold text-slate-800">Remove the arrangement</h4>
      <p className="text-sm text-slate-600">From this date {row.name} is "not configured" again and punches exactly as today. Earlier days and the history are kept.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold text-slate-700" htmlFor={`clr-from-${row.profileId}`}>From
          <input id={`clr-from-${row.profileId}`} type="date" className={input} min={today} value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className="block text-sm font-semibold text-slate-700" htmlFor={`clr-reason-${row.profileId}`}>Reason (5 to 500 characters)
          <input id={`clr-reason-${row.profileId}`} className={input} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} /></label>
      </div>
      {a.error ? <Note tone="error">{a.error}</Note> : null}
      <button type="submit" className={plain} disabled={a.busy || !ok}>{a.busy ? 'Removing…' : 'Remove the arrangement'}</button>
    </form>
  );
};

const HistoryPanel: React.FC<{ row: PolicyRow; today: string }> = ({ row, today }) => {
  const [items, setItems] = useState<Policy[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { arrangementApi.history(row.profileId).then(setItems, e => setError(e instanceof Error ? e.message : 'Could not load the history.')); }, [row.profileId]);
  if (error) return <Note tone="error">{error}</Note>;
  if (!items) return <p role="status" className="text-sm text-slate-500">Loading history…</p>;
  if (!items.length) return <p className="text-sm text-slate-500">No arrangement has been set for {row.name}.</p>;
  return (
    <ol className="space-y-2 text-sm">
      {items.map(p => (
        <li key={p.id} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <div><span className="font-bold text-slate-700">Version {p.version}</span>{p.supersededAt ? <span className="ml-2 text-xs font-bold text-slate-500">replaced before it started</span> : null}</div>
          <PolicyLine p={p} today={today} />
          <div className="text-slate-600">From {day(p.effectiveFrom)}{p.effectiveTo ? ` to ${day(p.effectiveTo)}` : ''}. Set {when(p.setAt)} by {p.setBy?.name ?? '-'}: {p.reason}</div>
        </li>
      ))}
    </ol>
  );
};

const RowCard: React.FC<{
  row: PolicyRow; data: PolicyList; selected: boolean; onSelect: (on: boolean) => void; onChanged: () => void;
}> = ({ row, data, selected, onSelect, onChanged }) => {
  const [panel, setPanel] = useState<'edit' | 'history' | null>(null);
  const a = useAction();
  const request = useRef(newRequestId());
  const self = row.profileId === data.me;
  const save = async (c: PolicyChoice) => {
    const r = await a.run(() => arrangementApi.set(row.profileId, c, request.current));
    if (r) { request.current = newRequestId(); setPanel(null); onChanged(); }
  };
  const toggle = (p: 'edit' | 'history') => setPanel(x => (x === p ? null : p));
  return (
    <li className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2" aria-label={row.name}>
      <div className="flex flex-wrap items-start gap-3">
        <input type="checkbox" className="mt-1.5 h-4 w-4" checked={selected} disabled={self} onChange={e => onSelect(e.target.checked)}
          aria-label={`Select ${row.name}`} />
        <div className="min-w-0 flex-1">
          <div className="font-bold text-slate-900">{row.name}</div>
          <div className="text-xs text-slate-500">{[row.designation, row.department?.name].filter(Boolean).join(' · ') || '-'}</div>
          <div className="mt-1 text-sm">
            {row.current ? <PolicyLine p={row.current} today={data.today} />
              : <span className="inline-block rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700">Not configured</span>}
            {row.next ? <div className="text-sm text-slate-600">Next: <PolicyLine p={row.next} today={data.today} /></div> : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {self ? <span className="text-xs text-slate-500 self-center">Another HR member sets yours</span>
            : <button type="button" className={plain} aria-expanded={panel === 'edit'} onClick={() => toggle('edit')}>{row.current || row.next ? 'Change' : 'Set arrangement'}</button>}
          <button type="button" className={plain} aria-expanded={panel === 'history'} onClick={() => toggle('history')}>History</button>
        </div>
      </div>
      {panel === 'edit' ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
          <ArrangementForm idPrefix={`wa-${row.profileId}`} offices={data.offices} today={data.today} initial={row.next ?? row.current}
            busy={a.busy} error={a.error} submitLabel="Save arrangement" onSubmit={save} onCancel={() => setPanel(null)} />
          {row.current || row.next ? <ClearForm row={row} today={data.today} onDone={() => { setPanel(null); onChanged(); }} /> : null}
        </div>
      ) : panel === 'history' ? <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"><HistoryPanel row={row} today={data.today} /></div> : null}
    </li>
  );
};

/** The same arrangement for the ticked people: a check first (nothing written), then all or nothing. */
const BulkPanel: React.FC<{
  data: PolicyList; selected: Map<string, string>; preset?: Partial<ArrangementDraft>; onUntick: (ids: string[]) => void; onDone: (msg: string) => void; onCancel: () => void;
}> = ({ data, selected, preset, onUntick, onDone, onCancel }) => {
  const a = useAction();
  const batch = useRef(newRequestId());
  const [choice, setChoice] = useState<PolicyChoice | null>(null);
  const [preview, setPreview] = useState<BulkPreview | null>(null);
  const ids = useMemo(() => [...selected.keys()], [selected]);
  // a different selection or choice is a different batch
  useEffect(() => { setPreview(null); batch.current = newRequestId(); }, [ids.join(',')]);
  const check = async (c: PolicyChoice) => {
    setChoice(c); setPreview(null); batch.current = newRequestId();
    const p = await a.run(() => arrangementApi.bulkPreview(ids, c, batch.current));
    if (p) setPreview(p);
  };
  const apply = async () => {
    if (!choice) return;
    const r = await a.run(() => arrangementApi.bulkApply(ids, choice, batch.current));
    if (r) onDone(`Saved for ${r.created} ${r.created === 1 ? 'person' : 'people'}${r.unchanged ? `; ${r.unchanged} already had it` : ''}.`);
  };
  const refused = preview?.rows.filter(r => r.change === 'REFUSED') ?? [];
  return (
    <section className="rounded-2xl border border-blue-200 bg-white p-4 space-y-3" aria-labelledby="wa-bulk-title">
      <h3 id="wa-bulk-title" className="text-lg font-extrabold text-slate-900">Set the same arrangement for {ids.length} {ids.length === 1 ? 'person' : 'people'}</h3>
      <p className="text-sm text-slate-600">Check shows what would change for each person and saves nothing. Saving then applies to everyone or, if anyone is refused, to nobody.</p>
      <ArrangementForm idPrefix="wa-bulk" offices={data.offices} today={data.today} initial={null} preset={preset} busy={a.busy && !preview}
        error={preview ? null : a.error} submitLabel="Check" onSubmit={check} onCancel={onCancel} />
      {preview ? (
        <div className="space-y-2">
          <Note tone={refused.length ? 'warn' : 'info'}>{preview.new} will change, {preview.unchanged} already {preview.unchanged === 1 ? 'has' : 'have'} it
            {refused.length ? `, ${refused.length} cannot be included` : ''}.</Note>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-slate-500"><th className="py-1 pr-3">Employee</th><th className="py-1 pr-3">Now</th><th className="py-1">Result</th></tr></thead>
              <tbody>
                {preview.rows.map(r => (
                  <tr key={r.profileId} className="border-t border-slate-100 align-top">
                    <td className="py-1.5 pr-3 font-semibold text-slate-800">{r.name ?? r.profileId}</td>
                    <td className="py-1.5 pr-3 text-slate-600">{r.before ? describePolicy(r.before).text : 'Not configured'}</td>
                    <td className={`py-1.5 ${r.change === 'REFUSED' ? 'text-rose-700' : 'text-slate-700'}`}>
                      {r.change === 'NEW' ? 'Will change' : r.change === 'UNCHANGED' ? 'Already has it' : r.problem}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {a.error ? <Note tone="error">{a.error}</Note> : null}
          {refused.length
            ? <button type="button" className={plain} onClick={() => onUntick(refused.map(r => r.profileId))}>Untick the {refused.length} who cannot be included</button>
            : <button type="button" className={primary} disabled={a.busy || preview.new === 0} onClick={apply}>
                {a.busy ? 'Saving…' : `Save for ${preview.new} ${preview.new === 1 ? 'person' : 'people'}`}</button>}
        </div>
      ) : null}
    </section>
  );
};

const FILTERS: { id: PolicyFilter; label: string }[] = [
  { id: 'UNCONFIGURED', label: 'Not configured' }, { id: 'ALL', label: 'Everyone' }, { id: 'CONFIGURED', label: 'Configured' },
  ...ARRANGEMENTS.map(x => ({ id: x as PolicyFilter, label: ARRANGEMENT_LABEL[x] }))
];

const WorkArrangements: React.FC = () => {
  const [filter, setFilter] = useState<PolicyFilter>('UNCONFIGURED');
  const [department, setDepartment] = useState<string>('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<PolicyList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [notInstalled, setNotInstalled] = useState(false);
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const [bulk, setBulk] = useState<{ preset?: Partial<ArrangementDraft> } | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const seq = useRef(0);

  // the search is sent once typing pauses
  useEffect(() => { const t = setTimeout(() => { setQuery(search); setPage(0); }, 300); return () => clearTimeout(t); }, [search]);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setLoading(true); setError(null);
    arrangementApi.list(filter, department || null, query, PAGE, page * PAGE).then(d => { if (mine === seq.current) setData(d); }, e => {
      if (mine !== seq.current) return;
      if (e instanceof ArrangementsNotInstalled) setNotInstalled(true);
      else setError(e instanceof Error ? e.message : 'Could not load the work arrangements.');
    }).finally(() => { if (mine === seq.current) setLoading(false); });
  }, [filter, department, query, page]);
  useEffect(load, [load]);

  if (notInstalled) return <Note>Work arrangements are not available yet: the database update (migration 20270414000100) has not been run.</Note>;
  if (error && !data) return <div className="space-y-2"><Note tone="error">{error}</Note><button type="button" className={plain} onClick={load}>Try again</button></div>;
  if (!data) return <p role="status" className="text-sm text-slate-500">Loading work arrangements…</p>;

  const digitree = data.departments.find(d => d.slug === 'digitree');
  const pune = data.offices.find(o => o.code === 'PUNE');
  const pageRows = data.rows.filter(r => r.profileId !== data.me);
  const allOnPage = pageRows.length > 0 && pageRows.every(r => selected.has(r.profileId));
  const select = (r: PolicyRow, on: boolean) => setSelected(m => { const n = new Map(m); if (on) n.set(r.profileId, r.name); else n.delete(r.profileId); return n; });
  const changed = () => { setDone(null); load(); };
  const pages = Math.max(1, Math.ceil(data.total / PAGE));

  return (
    <section className="space-y-4" aria-labelledby="wa-title">
      <div>
        <h2 id="wa-title" className="text-xl font-extrabold text-slate-900">Work arrangements</h2>
        <p className="mt-1 text-sm text-slate-600 max-w-3xl">Where each employee is meant to work. Arrangements are <strong>not used for Punch In / Punch Out
          yet</strong>. Anyone not configured punches exactly as today and is never marked absent for it. A change starts on a date; past days are never rewritten.</p>
      </div>
      <dl className="flex flex-wrap gap-2 text-sm" aria-label="Totals">
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2"><dt className="text-slate-500">Employees</dt><dd className="text-lg font-extrabold">{data.counts.total}</dd></div>
        <div className="rounded-xl border border-slate-200 bg-white px-3 py-2"><dt className="text-slate-500">Configured</dt><dd className="text-lg font-extrabold">{data.counts.configured}</dd></div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2"><dt className="text-amber-800">Not configured</dt><dd className="text-lg font-extrabold text-amber-900">{data.counts.unconfigured}</dd></div>
      </dl>
      {digitree && pune && !bulk ? (
        <Note>Suggestion: people in <strong>{digitree.name}</strong> usually work from the <strong>{pune.name}</strong>. Nobody is set automatically.{' '}
          <button type="button" className="font-bold text-blue-700 underline" onClick={() => {
            setFilter('UNCONFIGURED'); setDepartment(digitree.id); setPage(0);
            setBulk({ preset: { arrangement: 'OFFICE', primaryOffice: pune.id } });
          }}>Show {digitree.name} staff who are not configured</button>
          {' '}(tick the ones who work from Pune).</Note>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold text-slate-700" htmlFor="wa-filter">Show
          <select id="wa-filter" className={input} value={filter} onChange={e => { setFilter(e.target.value as PolicyFilter); setPage(0); }}>
            {FILTERS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}</select></label>
        <label className="text-sm font-semibold text-slate-700" htmlFor="wa-dept">Department
          <select id="wa-dept" className={input} value={department} onChange={e => { setDepartment(e.target.value); setPage(0); }}>
            <option value="">All departments</option>
            {[...data.departments].sort((a, b) => a.name.localeCompare(b.name)).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="text-sm font-semibold text-slate-700 grow min-w-[12rem]" htmlFor="wa-search">Search
          <input id="wa-search" type="search" className={input} value={search} maxLength={100} placeholder="Name or designation" onChange={e => setSearch(e.target.value)} /></label>
      </div>
      {done ? <Note tone="ok">{done}</Note> : null}
      {error ? <Note tone="error">{error}</Note> : null}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label className="flex items-center gap-2 font-semibold text-slate-700">
          <input type="checkbox" className="h-4 w-4" checked={allOnPage} disabled={!pageRows.length}
            onChange={e => setSelected(m => { const n = new Map(m); pageRows.forEach(r => (e.target.checked ? n.set(r.profileId, r.name) : n.delete(r.profileId))); return n; })} />
          Select all shown</label>
        <span className="text-slate-500" aria-live="polite">{selected.size} selected</span>
        {selected.size ? <>
          <button type="button" className={primary} onClick={() => setBulk(b => b ?? {})}>Set arrangement for {selected.size} selected</button>
          <button type="button" className={plain} onClick={() => { setSelected(new Map()); setBulk(null); }}>Clear selection</button>
        </> : null}
        {loading ? <span role="status" className="text-slate-500">Loading…</span> : null}
      </div>
      {bulk && selected.size ? (
        <BulkPanel key={JSON.stringify(bulk.preset ?? {})} data={data} selected={selected} preset={bulk.preset}
          onUntick={ids => setSelected(m => { const n = new Map(m); ids.forEach(i => n.delete(i)); return n; })}
          onDone={msg => { setBulk(null); setSelected(new Map()); setDone(msg); load(); }} onCancel={() => setBulk(null)} />
      ) : bulk ? <Note>Tick the people to include, then choose "Set arrangement for … selected".</Note> : null}
      {data.rows.length
        ? <ul className="space-y-2">{data.rows.map(r => <RowCard key={r.profileId} row={r} data={data} selected={selected.has(r.profileId)} onSelect={on => select(r, on)} onChanged={changed} />)}</ul>
        : <p className="text-sm text-slate-500">{filter === 'UNCONFIGURED' && !query && !department ? 'Everyone has a work arrangement.' : 'Nobody matches.'}</p>}
      {pages > 1 ? (
        <nav className="flex items-center gap-2 text-sm" aria-label="Pages">
          <button type="button" className={plain} disabled={page === 0 || loading} onClick={() => setPage(p => p - 1)}>Previous</button>
          <span>Page {page + 1} of {pages}</span>
          <button type="button" className={plain} disabled={page + 1 >= pages || loading} onClick={() => setPage(p => p + 1)}>Next</button>
        </nav>
      ) : null}
    </section>
  );
};

export default WorkArrangements;

import React, { useCallback, useEffect, useState } from 'react';
import {
  captureHelp, captureReadings, combineReadings, distanceM, geofenceVerdict, googleMapsLink, officeApi, OfficesNotInstalled, osmEmbed,
  PIN_METHOD_LABEL, PIN_READING_MAX_M, PIN_STATUS_LABEL, VERDICT_TEXT,
  type GeofenceVerdict, type Office, type OfficeDetails, type OfficeHistoryEntry, type OfficeList, type OfficeTestResult, type Reading
} from '../../lib/officeLocations';

/**
 * Attendance → Offices (HR staff and the Super Admin; the HR Department Head and the Super Admin change them). Migration 20270411000100.
 * Offices are not used by Punch In / Punch Out yet. A pin is confirmed by a second person before an office can be switched on; the database
 * enforces every rule again.
 */
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '');
const input = 'w-full h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm';
const btn = 'h-10 px-4 rounded-xl text-sm font-bold border disabled:opacity-50';
const primary = `${btn} bg-blue-600 border-blue-600 text-white`;
const plain = `${btn} bg-white border-slate-300 text-slate-700`;
const VERDICT_TONE: Record<GeofenceVerdict, string> = {
  WITHIN: 'text-emerald-700', OUTSIDE: 'text-rose-700', UNCERTAIN: 'text-amber-700', LOW_ACCURACY: 'text-amber-700'
};

const Note: React.FC<{ tone?: 'error' | 'ok' | 'info'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <p role={tone === 'error' ? 'alert' : 'status'} className={`text-sm rounded-xl px-3 py-2 border ${tone === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800'
    : tone === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>{children}</p>
);

/** Runs one action at a time; shows the server's message on failure. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); return null; } finally { setBusy(false); }
  }, []);
  return { busy, error, setError, run };
}

const OfficeForm: React.FC<{ office: Office | null; onSaved: (o: Office) => void; onCancel: () => void }> = ({ office, onSaved, onCancel }) => {
  const [d, setD] = useState<OfficeDetails>(() => ({
    code: office?.code ?? '', name: office?.name ?? '', address: office?.address ?? '', kind: office?.kind ?? 'OFFICE',
    radiusM: office?.radiusM ?? 100, maxUncertaintyM: office?.maxUncertaintyM ?? 50, preferredAccuracyM: office?.preferredAccuracyM ?? 30,
    effectiveFrom: office?.effectiveFrom ?? null, effectiveTo: office?.effectiveTo ?? null
  }));
  const a = useAction();
  const set = (k: keyof OfficeDetails, v: string | number | null) => setD(x => ({ ...x, [k]: v }));
  const resets = !!office && office.pinStatus === 'VERIFIED' && (office.radiusM !== d.radiusM || office.maxUncertaintyM !== d.maxUncertaintyM);
  const id = office?.id ?? 'new';
  return (
    <form className="space-y-3" onSubmit={async e => { e.preventDefault(); const o = await a.run(() => officeApi.save(office?.id ?? null, d)); if (o) onSaved(o); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-code-${id}`}>Code
          <input id={`of-code-${id}`} className={input} value={d.code} disabled={!!office} required maxLength={20} placeholder="e.g. ULWE"
            onChange={e => set('code', e.target.value.toUpperCase())} /></label>
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-name-${id}`}>Name
          <input id={`of-name-${id}`} className={input} value={d.name} required maxLength={120} onChange={e => set('name', e.target.value)} /></label>
      </div>
      <label className="block text-sm font-semibold text-slate-700" htmlFor={`of-addr-${id}`}>Address
        <textarea id={`of-addr-${id}`} className={`${input} h-20 py-2`} value={d.address} maxLength={500} onChange={e => set('address', e.target.value)} /></label>
      <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-kind-${id}`}>Kind
          <select id={`of-kind-${id}`} className={input} value={d.kind} onChange={e => set('kind', e.target.value)}>
            <option value="OFFICE">Office</option><option value="TEMPORARY">Temporary business location</option></select></label>
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-r-${id}`}>Radius (m)
          <input id={`of-r-${id}`} className={input} type="number" min={25} max={1000} value={d.radiusM} onChange={e => set('radiusM', Number(e.target.value))} /></label>
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-u-${id}`}>Largest accepted uncertainty (m)
          <input id={`of-u-${id}`} className={input} type="number" min={10} max={200} value={d.maxUncertaintyM} onChange={e => set('maxUncertaintyM', Number(e.target.value))} /></label>
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-p-${id}`}>Preferred accuracy (m)
          <input id={`of-p-${id}`} className={input} type="number" min={5} max={200} value={d.preferredAccuracyM} onChange={e => set('preferredAccuracyM', Number(e.target.value))} /></label>
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-f-${id}`}>In use from
          <input id={`of-f-${id}`} className={input} type="date" value={d.effectiveFrom ?? ''} onChange={e => set('effectiveFrom', e.target.value || null)} /></label>
        <label className="text-sm font-semibold text-slate-700" htmlFor={`of-t-${id}`}>In use until
          <input id={`of-t-${id}`} className={input} type="date" value={d.effectiveTo ?? ''} onChange={e => set('effectiveTo', e.target.value || null)} /></label>
      </div>
      {resets ? <Note>Changing the radius or the uncertainty sends the pin back for confirmation and switches the office off.</Note> : null}
      {a.error ? <Note tone="error">{a.error}</Note> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={a.busy}>{a.busy ? 'Saving…' : office ? 'Save details' : 'Add office'}</button>
        <button type="button" className={plain} onClick={onCancel} disabled={a.busy}>Cancel</button>
      </div>
    </form>
  );
};

/** Set the pin: on site from several readings, or by typing coordinates checked on a map. */
const PinPanel: React.FC<{ office: Office; onSaved: (o: Office) => void }> = ({ office, onSaved }) => {
  const a = useAction();
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [lat, setLat] = useState(office.latitude?.toString() ?? '');
  const [lng, setLng] = useState(office.longitude?.toString() ?? '');
  const [source, setSource] = useState('');
  const combined = readings ? combineReadings(readings) : null;
  const capture = async () => {
    a.setError(null); setReadings(null);
    const r = await a.run(() => captureReadings({ count: 5, windowMs: 30000 }));
    if (!r) return;
    if (r.problem && !r.readings.length) a.setError(captureHelp(r.problem));
    setReadings(r.readings);
  };
  const typed = Number(lat), typedLng = Number(lng);
  const typedOk = lat.trim() !== '' && lng.trim() !== '' && Number.isFinite(typed) && Number.isFinite(typedLng);
  const moved = typedOk && office.latitude != null && office.longitude != null ? Math.round(distanceM(office.latitude, office.longitude, typed, typedLng)) : null;
  return (
    <div className="space-y-4">
      <section className="space-y-2" aria-labelledby={`pin-site-${office.id}`}>
        <h4 id={`pin-site-${office.id}`} className="font-bold text-slate-800">At the office: capture this device's location</h4>
        <p className="text-sm text-slate-600">Stand at the office entrance on a phone with precise location on. Five readings are taken over about 30 seconds;
          only readings within {PIN_READING_MAX_M} m are used.</p>
        <button type="button" className={plain} onClick={capture} disabled={a.busy}>{a.busy && !combined ? 'Reading location…' : 'Capture current location'}</button>
        {readings ? (
          <div className="text-sm text-slate-700">
            <ul className="list-disc pl-5">{readings.map((r, i) => <li key={i}>Reading {i + 1}: accuracy {r.accuracy} m{r.accuracy > PIN_READING_MAX_M ? ' (not used)' : ''}</li>)}</ul>
            {combined
              ? <div className="mt-2 space-y-2">
                  <Note tone="ok">Pin from {combined.used} readings: {combined.latitude}, {combined.longitude} (accuracy {combined.accuracy} m)
                    {office.latitude != null && office.longitude != null ? `, ${Math.round(distanceM(office.latitude, office.longitude, combined.latitude, combined.longitude))} m from the current pin` : ''}.</Note>
                  <button type="button" className={primary} disabled={a.busy}
                    onClick={async () => { const o = await a.run(() => officeApi.setPin(office.id, combined.latitude, combined.longitude, combined.accuracy, 'ON_SITE_CAPTURE', null)); if (o) onSaved(o); }}>
                    Save this pin</button>
                </div>
              : <Note tone="error">Fewer than 3 readings were within {PIN_READING_MAX_M} m. Step outside or near a window and capture again.</Note>}
          </div>
        ) : null}
      </section>
      <section className="space-y-2 border-t border-slate-200 pt-4" aria-labelledby={`pin-map-${office.id}`}>
        <h4 id={`pin-map-${office.id}`} className="font-bold text-slate-800">Or enter the coordinates</h4>
        <p className="text-sm text-slate-600">Use this to move the pin onto the building, checked on a map. Say where the new position comes from.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-semibold text-slate-700" htmlFor={`pin-lat-${office.id}`}>Latitude
            <input id={`pin-lat-${office.id}`} className={input} inputMode="decimal" value={lat} onChange={e => setLat(e.target.value)} /></label>
          <label className="text-sm font-semibold text-slate-700" htmlFor={`pin-lng-${office.id}`}>Longitude
            <input id={`pin-lng-${office.id}`} className={input} inputMode="decimal" value={lng} onChange={e => setLng(e.target.value)} /></label>
        </div>
        {typedOk ? <iframe title={`Map preview of the new pin for ${office.name}`} src={osmEmbed(typed, typedLng)} loading="lazy" referrerPolicy="no-referrer"
          className="w-full h-52 rounded-xl border border-slate-200 bg-slate-50" /> : null}
        {moved != null ? <p className="text-sm text-slate-600">{moved} m from the current pin.</p> : null}
        <label className="block text-sm font-semibold text-slate-700" htmlFor={`pin-src-${office.id}`}>Where this position comes from
          <input id={`pin-src-${office.id}`} className={input} value={source} maxLength={500} placeholder="e.g. moved to the building entrance on the map"
            onChange={e => setSource(e.target.value)} /></label>
        <button type="button" className={primary} disabled={a.busy || !typedOk}
          onClick={async () => { const o = await a.run(() => officeApi.setPin(office.id, typed, typedLng, null, 'MAP_ADJUSTED', source)); if (o) onSaved(o); }}>
          Save these coordinates</button>
      </section>
      {a.error ? <Note tone="error">{a.error}</Note> : null}
    </div>
  );
};

/** One fresh reading, explained against the office (display only; the server decides). */
const ReadingCheck: React.FC<{ office: Office; reading: Reading }> = ({ office, reading }) => {
  if (office.latitude == null || office.longitude == null) return null;
  const d = Math.round(distanceM(office.latitude, office.longitude, reading.latitude, reading.longitude));
  const v = geofenceVerdict(d, reading.accuracy, office.radiusM, office.maxUncertaintyM);
  return <p className={`text-sm font-semibold ${VERDICT_TONE[v]}`}>{VERDICT_TEXT[v]}: about {d} m from the pin, accuracy {reading.accuracy} m (radius {office.radiusM} m).</p>;
};

const VerifyPanel: React.FC<{ office: Office; me: string; onSaved: (o: Office) => void }> = ({ office, me, onSaved }) => {
  const a = useAction();
  const [reading, setReading] = useState<Reading | null>(null);
  const [note, setNote] = useState('');
  if (office.pinSetBy?.id === me) {
    return <Note>You set this pin, so another authorised person (the HR Department Head or the Managing Director) must confirm it.</Note>;
  }
  const read = async () => {
    setReading(null);
    const r = await a.run(() => captureReadings({ count: 1, windowMs: 20000, goodEnoughM: office.preferredAccuracyM }));
    if (!r) return;
    if (!r.readings.length) a.setError(captureHelp(r.problem ?? 'TIMEOUT')); else setReading(r.readings[0]);
  };
  return (
    <div className="space-y-4">
      <section className="space-y-2" aria-labelledby={`ver-site-${office.id}`}>
        <h4 id={`ver-site-${office.id}`} className="font-bold text-slate-800">I am at the office</h4>
        <p className="text-sm text-slate-600">Your reading must be inside the radius: distance + accuracy at most {office.radiusM} m, accuracy at most {office.maxUncertaintyM} m.</p>
        <button type="button" className={plain} onClick={read} disabled={a.busy}>Read my location</button>
        {reading ? <>
          <ReadingCheck office={office} reading={reading} />
          <button type="button" className={primary} disabled={a.busy}
            onClick={async () => { const o = await a.run(() => officeApi.verify(office.id, 'ON_SITE', reading, note || null)); if (o) onSaved(o); }}>
            Confirm the pin with this reading</button>
        </> : null}
      </section>
      <section className="space-y-2 border-t border-slate-200 pt-4" aria-labelledby={`ver-map-${office.id}`}>
        <h4 id={`ver-map-${office.id}`} className="font-bold text-slate-800">Or: checked on the map</h4>
        <label className="block text-sm font-semibold text-slate-700" htmlFor={`ver-note-${office.id}`}>How you checked it (at least 10 characters)
          <textarea id={`ver-note-${office.id}`} className={`${input} h-20 py-2`} value={note} maxLength={500}
            placeholder="e.g. the pin sits on Shagun Insignia on the map, matching the address" onChange={e => setNote(e.target.value)} /></label>
        <button type="button" className={primary} disabled={a.busy || note.trim().length < 10}
          onClick={async () => { const o = await a.run(() => officeApi.verify(office.id, 'MAP_REVIEW', null, note)); if (o) onSaved(o); }}>
          Confirm the pin (map review)</button>
      </section>
      {a.error ? <Note tone="error">{a.error}</Note> : null}
    </div>
  );
};

const ActivePanel: React.FC<{ office: Office; onSaved: (o: Office) => void }> = ({ office, onSaved }) => {
  const a = useAction();
  const [reason, setReason] = useState('');
  const turnOn = !office.active;
  if (turnOn && office.pinStatus !== 'VERIFIED') return <Note>Confirm the pin before switching this office on.</Note>;
  return (
    <form className="space-y-2" onSubmit={async e => { e.preventDefault(); const o = await a.run(() => officeApi.setActive(office.id, turnOn, reason)); if (o) onSaved(o); }}>
      <label className="block text-sm font-semibold text-slate-700" htmlFor={`act-${office.id}`}>Reason (5 to 500 characters)
        <input id={`act-${office.id}`} className={input} value={reason} maxLength={500} required onChange={e => setReason(e.target.value)} /></label>
      {a.error ? <Note tone="error">{a.error}</Note> : null}
      <button type="submit" className={primary} disabled={a.busy || reason.trim().length < 5}>{turnOn ? 'Switch the office on' : 'Switch the office off'}</button>
    </form>
  );
};

const TestPanel: React.FC<{ office: Office }> = ({ office }) => {
  const a = useAction();
  const [result, setResult] = useState<OfficeTestResult | null>(null);
  const test = async () => {
    setResult(null);
    const r = await a.run(() => captureReadings({ count: 1, windowMs: 20000, goodEnoughM: office.preferredAccuracyM }));
    if (!r) return;
    if (!r.readings.length) { a.setError(captureHelp(r.problem ?? 'TIMEOUT')); return; }
    const t = await a.run(() => officeApi.test(office.id, r.readings[0]));
    if (t) setResult(t);
  };
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">Checks where this device is compared with the pin. Nothing is saved.</p>
      <button type="button" className={plain} onClick={test} disabled={a.busy}>{a.busy ? 'Reading location…' : 'Test my location here'}</button>
      {result ? <p className={`text-sm font-semibold ${VERDICT_TONE[result.verdict]}`}>{VERDICT_TEXT[result.verdict]}: about {result.distanceM} m from the pin,
        accuracy {result.accuracyM} m (radius {result.radiusM} m, accuracy accepted up to {result.maxUncertaintyM} m).</p> : null}
      {a.error ? <Note tone="error">{a.error}</Note> : null}
    </div>
  );
};

const ACTION_LABEL: Record<string, string> = {
  CREATED: 'Added', UPDATED: 'Details changed', PIN_SET: 'Pin set', VERIFIED: 'Pin confirmed', ACTIVATED: 'Switched on', DEACTIVATED: 'Switched off'
};
const HistoryPanel: React.FC<{ office: Office }> = ({ office }) => {
  const [rows, setRows] = useState<OfficeHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { officeApi.history(office.id).then(setRows, e => setError(e instanceof Error ? e.message : 'Could not load the history.')); }, [office.id, office.updatedAt]);
  if (error) return <Note tone="error">{error}</Note>;
  if (!rows) return <p role="status" className="text-sm text-slate-500">Loading history…</p>;
  if (!rows.length) return <p className="text-sm text-slate-500">No changes recorded.</p>;
  return (
    <ol className="space-y-2 text-sm">
      {rows.map(h => (
        <li key={h.id} className="rounded-xl border border-slate-200 px-3 py-2">
          <p className="font-semibold text-slate-800">{ACTION_LABEL[h.action] ?? h.action} · {when(h.at)} · {h.by?.name ?? 'Database update'}</p>
          {h.after && 'latitude' in h.after && h.after.latitude != null && h.action === 'PIN_SET'
            ? <p className="text-slate-600">New pin {String(h.after.latitude)}, {String(h.after.longitude)}</p> : null}
          {h.note ? <p className="text-slate-600">{h.note}</p> : null}
        </li>
      ))}
    </ol>
  );
};

type Panel = 'edit' | 'pin' | 'verify' | 'active' | 'test' | 'history' | null;

const OfficeCard: React.FC<{ office: Office; canManage: boolean; me: string; onChanged: (o: Office) => void }> = ({ office, canManage, me, onChanged }) => {
  const [panel, setPanel] = useState<Panel>(null);
  const saved = (o: Office) => { onChanged(o); setPanel(null); };
  const hasPin = office.latitude != null && office.longitude != null;
  const toggle = (p: Panel) => setPanel(x => (x === p ? null : p));
  const tab = (p: Panel, label: string) => (
    <button key={p} type="button" aria-expanded={panel === p} onClick={() => toggle(p)}
      className={`h-9 px-3 rounded-xl text-sm font-bold border ${panel === p ? 'bg-blue-50 border-blue-200 text-blue-700' : 'bg-white border-slate-200 text-slate-600'}`}>{label}</button>
  );
  const statusTone = office.pinStatus === 'VERIFIED' ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
    : office.pinStatus === 'PENDING_VERIFICATION' ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3" aria-labelledby={`office-${office.id}`}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id={`office-${office.id}`} className="text-lg font-extrabold text-slate-900">{office.name} <span className="text-sm font-bold text-slate-500">({office.code})</span></h3>
          <p className="text-sm text-slate-600">{office.address || 'No address'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className={`px-2.5 py-1 rounded-full border text-xs font-bold ${statusTone}`}>{PIN_STATUS_LABEL[office.pinStatus]}</span>
          <span className={`px-2.5 py-1 rounded-full border text-xs font-bold ${office.active ? 'bg-blue-50 text-blue-800 border-blue-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
            {office.active ? 'On' : 'Off'}</span>
        </div>
      </header>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <div><dt className="inline font-semibold text-slate-700">Pin: </dt><dd className="inline text-slate-600">{hasPin
          ? <>{office.latitude}, {office.longitude} ({office.pinMethod ? PIN_METHOD_LABEL[office.pinMethod] : 'set'}{office.pinAccuracyM != null ? `, accuracy ${office.pinAccuracyM} m` : ''})
              {' '}<a className="text-blue-700 underline" href={googleMapsLink(office.latitude!, office.longitude!)} target="_blank" rel="noreferrer noopener">Google Maps</a></>
          : 'not set'}</dd></div>
        <div><dt className="inline font-semibold text-slate-700">Radius: </dt><dd className="inline text-slate-600">{office.radiusM} m; accuracy accepted up to {office.maxUncertaintyM} m</dd></div>
        {office.pinSetAt ? <div><dt className="inline font-semibold text-slate-700">Pin set: </dt><dd className="inline text-slate-600">{when(office.pinSetAt)} by {office.pinSetBy?.name ?? 'a database update'}</dd></div> : null}
        {office.verifiedAt ? <div><dt className="inline font-semibold text-slate-700">Confirmed: </dt><dd className="inline text-slate-600">{when(office.verifiedAt)} by {office.verifiedBy?.name ?? '-'}
          {office.verificationMethod === 'ON_SITE' ? ` on site (${office.verificationDistanceM} m from the pin, accuracy ${office.verificationAccuracyM} m)` : ' by map review'}</dd></div> : null}
        {office.pinSource ? <div className="sm:col-span-2"><dt className="inline font-semibold text-slate-700">Pin source: </dt><dd className="inline text-slate-600">{office.pinSource}</dd></div> : null}
      </dl>
      {hasPin ? <iframe title={`Map of ${office.name}`} src={osmEmbed(office.latitude!, office.longitude!)} loading="lazy" referrerPolicy="no-referrer"
        className="w-full h-52 rounded-xl border border-slate-200 bg-slate-50" /> : null}
      <div className="flex flex-wrap gap-2" aria-label={`Actions for ${office.name}`}>
        {canManage ? tab('edit', 'Edit details') : null}
        {canManage ? tab('pin', hasPin ? 'Move the pin' : 'Set the pin') : null}
        {canManage && office.pinStatus === 'PENDING_VERIFICATION' ? tab('verify', 'Confirm the pin') : null}
        {canManage ? tab('active', office.active ? 'Switch off' : 'Switch on') : null}
        {hasPin ? tab('test', 'Test my location') : null}
        {tab('history', 'History')}
      </div>
      {panel ? <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
        {panel === 'edit' ? <OfficeForm office={office} onSaved={saved} onCancel={() => setPanel(null)} />
          : panel === 'pin' ? <PinPanel office={office} onSaved={saved} />
          : panel === 'verify' ? <VerifyPanel office={office} me={me} onSaved={saved} />
          : panel === 'active' ? <ActivePanel office={office} onSaved={saved} />
          : panel === 'test' ? <TestPanel office={office} />
          : <HistoryPanel office={office} />}
      </div> : null}
    </article>
  );
};

const OfficeLocations: React.FC = () => {
  const [data, setData] = useState<OfficeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notInstalled, setNotInstalled] = useState(false);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    setError(null);
    officeApi.list().then(setData, e => {
      if (e instanceof OfficesNotInstalled) setNotInstalled(true);
      else setError(e instanceof Error ? e.message : 'Could not load the offices.');
    });
  }, []);
  useEffect(load, [load]);
  const replace = (o: Office) => setData(d => (d ? { ...d, offices: d.offices.some(x => x.id === o.id) ? d.offices.map(x => (x.id === o.id ? o : x)) : [...d.offices, o] } : d));
  if (notInstalled) return <Note>Office locations are not available yet: the database update (migration 20270411000100) has not been run.</Note>;
  if (error) return <div className="space-y-2"><Note tone="error">{error}</Note><button type="button" className={plain} onClick={load}>Try again</button></div>;
  if (!data) return <p role="status" className="text-sm text-slate-500">Loading offices…</p>;
  return (
    <section className="space-y-4" aria-labelledby="offices-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="offices-title" className="text-xl font-extrabold text-slate-900">Office locations</h2>
          <p className="mt-1 text-sm text-slate-600 max-w-3xl">
            Offices are <strong>not used for Punch In / Punch Out yet</strong> (office check: {data.geofenceMode === 'OFF' ? 'off' : data.geofenceMode.toLowerCase()}).
            Every pin must be confirmed by a second person, on site or on the map, before the office can be switched on.</p>
        </div>
        {data.canManage && !adding ? <button type="button" className={primary} onClick={() => setAdding(true)}>Add office</button> : null}
      </div>
      {adding ? <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <h3 className="mb-3 text-lg font-extrabold text-slate-900">New office</h3>
        <OfficeForm office={null} onSaved={o => { replace(o); setAdding(false); }} onCancel={() => setAdding(false)} />
      </div> : null}
      {data.offices.length
        ? data.offices.map(o => <OfficeCard key={o.id} office={o} canManage={data.canManage} me={data.me} onChanged={replace} />)
        : <p className="text-sm text-slate-500">No offices yet.</p>}
    </section>
  );
};

export default OfficeLocations;

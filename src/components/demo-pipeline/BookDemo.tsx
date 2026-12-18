import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarPlus, Languages } from 'lucide-react';
import type { DemoBaOptions, DemoBookingContext, DemoSlots, PipelineDemo } from '../../../shared/contracts';
import { AI_WEBSITE_BUSINESS_TYPES } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';
import { LANGUAGES, guessTimeZone, timeZones } from './locales';

const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const today = () => new Date().toISOString().slice(0, 10);

/** "Book demo" on a telecaller's lead: the client's language, time zone and product, then the free times in the client's time; one tap books. */
export const BookDemo: React.FC<{ lead: { id: string; name: string }; onDone?: () => void }> = ({ lead, onDone }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={tcBtn.row} onClick={() => setOpen(true)} aria-label={`Book a demo for ${lead.name}`}>
        <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" /> Book demo
      </button>
      {open && <BookDemoDialog leadId={lead.id} onClose={() => setOpen(false)} onBooked={() => { onDone?.(); }} />}
    </>
  );
};

/** The note sent with the booking, from the Assign form's three boxes; the database keeps at most 1000 characters of it. */
export const assignNote = (requirements: string, remarks: string, notes: string): string => {
  const parts = [['Customer requirements', requirements], ['Telecaller remarks', remarks], ['Additional notes', notes]]
    .map(([k, v]) => [k, v.trim()]).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  return parts.join('\n').slice(0, 1000);
};

/**
 * `assign` (Telecaller Appointo, 20270426000300): the same booking, presented as "Assign Business Associate", with the customer's requirements,
 * the Telecaller's remarks (pre-filled from the last Crocodial remark or the hand-over note) and additional notes sent to the presenter.
 */
export const BookDemoDialog: React.FC<{ leadId: string; onClose: () => void; onBooked?: (d: PipelineDemo) => void; assign?: { remarks?: string | null; department?: string | null } }> = ({ leadId, onClose, onBooked, assign }) => {
  const [ctx, setCtx] = useState<DemoBookingContext | null>(null);
  const [language, setLanguage] = useState('');
  const [tz, setTz] = useState('');
  const [service, setService] = useState('');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState('');
  const [slots, setSlots] = useState<DemoSlots | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  // nobody speaks the client's language at the chosen time: the booker must say they interpret (never assumed; Appointo V1)
  const [interpret, setInterpret] = useState(false);
  const [note, setNote] = useState('');
  const [requirements, setRequirements] = useState('');
  const [remarks, setRemarks] = useState(assign?.remarks ?? '');
  // the business details Business Research reads (20270502000200): only what the lead does not have yet is asked for
  const [bizName, setBizName] = useState('');   // the business name, typed by hand: prefilled only from a genuine one on the lead, never the customer's name
  const [bizCategory, setBizCategory] = useState('');
  const [bizCity, setBizCity] = useState('');
  const [bizAddress, setBizAddress] = useState('');
  const [bizPincode, setBizPincode] = useState('');
  const [bizWebsite, setBizWebsite] = useState('');
  const [bizInstagram, setBizInstagram] = useState('');
  const [bizErrors, setBizErrors] = useState<{ category?: string; city?: string }>({});
  const [bizWarning, setBizWarning] = useState<string | null>(null);
  const noteText = assign ? assignNote(requirements, remarks, note) : note.trim();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [booked, setBooked] = useState<PipelineDemo | null>(null);
  // Appointo choose-BA (20270426000100): who could present (the lead's department, with the product). One: chosen for the booker; several:
  // the system's best free match unless the booker picks one. The database checks the choice again; nothing here is trusted.
  const [baOptions, setBaOptions] = useState<DemoBaOptions | null>(null);
  const [baId, setBaId] = useState('');
  // why this Business Associate was chosen (migration 20270419000100); absent before it is run, so a failure just hides the line
  const [why, setWhy] = useState<string | null>(null);
  const key = useRef(newKey());
  const lock = useRef(false);
  const zones = useMemo(timeZones, []);

  useEffect(() => {
    demoPipelineApi.context(leadId).then(c => {
      setCtx(c);
      setBizName(c.business?.name ?? '');
      setLanguage(c.lead.language || '');
      setTz(c.lead.timezone || guessTimeZone(c.lead.phone) || '');
      setService(c.services.find(s => c.products.some(p => p.serviceCode === s)) || '');
    }, err => setError(errorMessage(err)));
  }, [leadId]);

  useEffect(() => {
    setBaOptions(null); setBaId('');
    if (!service) return;
    let live = true;
    demoPipelineApi.baOptions(leadId, { serviceCode: service, language: language || undefined }).then(o => {
      if (!live) return;
      setBaOptions(o);
      if (o.items.length === 1) setBaId(o.items[0].id);
    }, () => { if (live) setBaOptions({ items: [], reason: null, unavailable: true }); });
    return () => { live = false; };
  }, [leadId, service, language]);

  const find = async (keepError = false) => {
    if (!service) { setError('Choose the product to demo.'); return; }
    if (!tz) { setError('Choose the client\'s time zone.'); return; }
    setBusy('find'); if (!keepError) setError(null); setChosen(null); setInterpret(false);
    try { setSlots(await demoPipelineApi.slots(leadId, { serviceCode: service, language: language || undefined, clientTimezone: tz, from: from || undefined, to: to || undefined, ...(baId ? { baId } : {}) })); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(null); }
  };
  const needsInterpreter = !!slots?.slots.find(s => s.start === chosen)?.needsInterpreter;
  const biz = ctx?.business;
  /** What the form sends: only what the lead lacks (the database keeps what it has) and the requirements. */
  const detailsBody = () => ({
    ...(biz && bizName.trim() && bizName.trim() !== (biz.name ?? '') ? { company: bizName.trim() } : {}),
    ...(biz && !biz.category && bizCategory ? { category: bizCategory } : {}),
    ...(biz && !biz.city && bizCity.trim() ? { city: bizCity.trim() } : {}),
    ...(biz && !biz.address && bizAddress.trim() ? { address: bizAddress.trim() } : {}),
    // only once the pincode column exists (biz.pincode is null, not absent)
    ...(biz && biz.pincode === null && bizPincode.trim() ? { pincode: bizPincode.trim() } : {}),
    ...(biz && !biz.website && bizWebsite.trim() ? { website: bizWebsite.trim() } : {}),
    ...(biz && !biz.instagram && bizInstagram.trim() ? { instagram: bizInstagram.trim() } : {}),
    ...(biz && requirements.trim() ? { requirements: requirements.trim() } : {})
  });
  const book = async () => {
    if (!chosen || lock.current || (needsInterpreter && !interpret)) return; // a double tap books once (the key does the same on the server)
    if (biz) {
      // the category and the city are what the research looks the business up by: asked for before the booking, checked by the database too
      const errs: { category?: string; city?: string } = {};
      if (!biz.category && !bizCategory) errs.category = 'Choose the business category.';
      if (!biz.city && !bizCity.trim()) errs.city = 'Enter the city.';
      setBizErrors(errs);
      if (errs.category || errs.city) { document.getElementById(errs.category ? 'bd-category' : 'bd-city')?.focus(); return; }
    }
    lock.current = true;
    setBusy('book'); setError(null); setBizWarning(null);
    const details = detailsBody();
    if (biz && Object.keys(details).length > 0) {
      try { await demoPipelineApi.saveBusinessDetails(leadId, details); }
      catch (err) { setError(errorMessage(err)); lock.current = false; setBusy(null); return; } // no booking on weak details: the research runs once per client
    }
    try {
      const d = await demoPipelineApi.book(leadId, { serviceCode: service, language: language || undefined, clientTimezone: tz, startsAt: chosen, idempotencyKey: key.current, note: noteText || undefined,
        ...(needsInterpreter && interpret ? { interpreterConfirmed: true } : {}), ...(baId ? { baId } : {}) });
      setBooked(d);
      onBooked?.(d);
      // the Business Associate's client record exists once the demo is booked: the website, Instagram link and requirements go there now.
      // A failure here never undoes the booking.
      if (biz && !biz.hasContact && (details.website || details.instagram || details.requirements)) {
        demoPipelineApi.saveBusinessDetails(leadId, details).catch(() => setBizWarning('Demo booked, but the business details were not saved. Add them under Client details.'));
      }
      demoPipelineApi.allocation(d.id).then(a => setWhy(a.recorded ? a.reason : null), () => undefined);
    } catch (err) {
      // the time was just taken: say so, show fresh times, and a new booking gets a new key
      key.current = newKey();
      await find(true);
      setError(errorMessage(err));
    } finally { lock.current = false; setBusy(null); }
  };

  return (
    <Dialog title={assign ? 'Assign Business Associate' : 'Book a demo'} description={ctx ? `${ctx.lead.company || ctx.lead.name}${assign?.department ? ` · ${assign.department}` : ''} · ${baId ? 'with the Business Associate you choose' : 'the system picks the Business Associate'}` : undefined} onClose={onClose}>
      {!ctx && !error ? <Spinner label="Loading…" /> : booked ? (
        <div className="space-y-3" data-testid="demo-booked">
          <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-medium">
            Booked: {booked.clientLocalStart} (client time) with {booked.businessAssociate?.name}.{booked.interpreter ? ' You join the demo as interpreter.' : ''}
          </p>
          {why && <p className="text-xs text-slate-600" data-testid="demo-allocation-reason">{why}</p>}
          <p className="text-sm text-slate-600">The Business Associate is told now; the client gets the invitation by e-mail when the lead has an address.</p>
          {bizWarning && <p role="status" className="text-sm text-amber-800">{bizWarning}</p>}
          <div className="flex justify-end"><button type="button" className={tcBtn.primary} onClick={onClose}>Done</button></div>
        </div>
      ) : (
        <div className="space-y-4">
          {error && <ErrorBanner message={error} />}
          {ctx?.existingBa && (
            <p className="text-sm text-slate-600" data-testid="demo-existing-ba">
              {ctx.existingBa.name} is this client's Business Associate and keeps the client. For a returning client they present when free; otherwise
              the best free Business Associate presents.
            </p>
          )}
          {biz && ctx && (
            <BusinessDetailsSection ctx={ctx} biz={biz} errors={bizErrors}
              v={{ name: bizName, category: bizCategory, city: bizCity, address: bizAddress, pincode: bizPincode, website: bizWebsite, instagram: bizInstagram, requirements }}
              set={{ name: setBizName, category: setBizCategory, city: setBizCity, address: setBizAddress, pincode: setBizPincode, website: setBizWebsite, instagram: setBizInstagram, requirements: setRequirements }} />
          )}
          {assign && ctx && !biz && (
            <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-sm rounded-xl border border-slate-200 bg-slate-50/60 p-3" data-testid="assign-lead-summary">
              <div><dt className="text-[11px] text-slate-500">Customer</dt><dd className="font-semibold text-slate-900">{ctx.lead.name}</dd></div>
              <div><dt className="text-[11px] text-slate-500">Business</dt><dd className="text-slate-700">{ctx.lead.company || '-'}</dd></div>
              <div><dt className="text-[11px] text-slate-500">Contact</dt><dd className="text-slate-700">{ctx.lead.phone || '-'}</dd></div>
            </dl>
          )}
          {(ctx?.upcoming.length ?? 0) > 0 && <p className="text-sm text-amber-700">An upcoming demo is already booked: {ctx!.upcoming[0].clientLocalStart}.</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Product to demo" htmlFor="bd-svc" required>
              <select id="bd-svc" className={tcInput} value={service} onChange={e => { setService(e.target.value); setSlots(null); }}>
                <option value="">Choose…</option>
                {(ctx?.products ?? []).map(p => <option key={p.serviceCode} value={p.serviceCode}>{p.name} ({p.durationMinutes} min)</option>)}
              </select>
            </Field>
            <Field label="Client's language" htmlFor="bd-lang">
              <select id="bd-lang" className={tcInput} value={language} onChange={e => { setLanguage(e.target.value); setSlots(null); }}>
                <option value="">Any language</option>
                {LANGUAGES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
              </select>
            </Field>
            <Field label="Client's time zone" htmlFor="bd-tz" required>
              <select id="bd-tz" className={tcInput} value={tz} onChange={e => { setTz(e.target.value); setSlots(null); }}>
                <option value="">Choose…</option>
                {zones.map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
              </select>
            </Field>
            {service && baOptions && !baOptions.unavailable && (
              <Field label="Business Associate" htmlFor="bd-ba">
                <select id="bd-ba" className={tcInput} value={baId} onChange={e => { setBaId(e.target.value); setSlots(null); setChosen(null); }} disabled={baOptions.items.length === 0} data-testid="demo-ba-select">
                  {baOptions.items.length !== 1 && <option value="">{baOptions.items.length ? 'Best free match (the system chooses)' : 'No Business Associate available'}</option>}
                  {baOptions.items.map((o, i) => <option key={o.id} value={o.id}>{o.name}{assign && i === 0 && baOptions.items.length > 1 ? ' (recommended)' : ''}{o.preferred ? ' (the client\'s own BA)' : ''}{o.speaks ? '' : ' (you interpret)'} · {o.upcoming} upcoming{assign ? ` · ${o.weekLoad} this week` : ''}</option>)}
                </select>
              </Field>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Field label="From" htmlFor="bd-from"><input id="bd-from" type="date" className={tcInput} value={from} min={today()} onChange={e => setFrom(e.target.value)} /></Field>
              <Field label="To" htmlFor="bd-to"><input id="bd-to" type="date" className={tcInput} value={to} min={from || today()} onChange={e => setTo(e.target.value)} /></Field>
            </div>
          </div>
          {baOptions?.reason && <p className="text-sm text-amber-700" data-testid="demo-ba-none">{baOptions.reason}</p>}
          <button type="button" className={tcBtn.secondary} onClick={() => void find()} disabled={busy !== null}>{busy === 'find' ? 'Finding…' : 'Find free times'}</button>
          {slots && (
            slots.slots.length === 0 ? <p className="text-sm text-amber-700">{slots.reason || 'No free time found.'}</p> : (
              <fieldset>
                <legend className="text-xs font-medium text-slate-600 mb-2">Free times in the client's time ({slots.clientTimezone.replace(/_/g, ' ')}, {slots.durationMinutes} min)</legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" role="radiogroup">
                  {slots.slots.map(s => (
                    <label key={s.start} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-sm cursor-pointer ${chosen === s.start ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                      <input type="radio" name="bd-slot" value={s.start} checked={chosen === s.start} onChange={() => { setChosen(s.start); setInterpret(false); }} />
                      <span className="flex-1">{s.localLabel}</span>
                      {s.needsInterpreter && <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800"><Languages className="w-3 h-3" aria-hidden="true" /> You interpret</span>}
                    </label>
                  ))}
                </div>
              </fieldset>
            )
          )}
          {needsInterpreter && (
            <label className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="demo-interpret-confirm">
              <input type="checkbox" className="mt-0.5" checked={interpret} onChange={e => setInterpret(e.target.checked)} />
              <span>No Business Associate speaks this language. I will join the demo and interpret, and the client agrees.</span>
            </label>
          )}
          {assign ? (
            <div className="space-y-3">
              {!biz && <Field label="Customer requirements" htmlFor="bd-req"><textarea id="bd-req" rows={2} className={tcInput} maxLength={600} value={requirements} onChange={e => setRequirements(e.target.value)} placeholder="What the customer wants to see" /></Field>}
              <Field label="Telecaller remarks" htmlFor="bd-remarks"><textarea id="bd-remarks" rows={2} className={tcInput} maxLength={600} value={remarks} onChange={e => setRemarks(e.target.value)} /></Field>
              <Field label="Additional notes" htmlFor="bd-note"><textarea id="bd-note" rows={2} className={tcInput} maxLength={600} value={note} onChange={e => setNote(e.target.value)} /></Field>
              {noteText.length >= 1000 && <p className="text-xs text-amber-700">The Business Associate receives the first 1000 characters.</p>}
            </div>
          ) : (
            <Field label="Note for the Business Associate" htmlFor="bd-note"><input id="bd-note" className={tcInput} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder="What the client wants to see (optional)" /></Field>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={tcBtn.secondary} onClick={onClose}>Cancel</button>
            <button type="button" className={tcBtn.primary} onClick={() => void book()} disabled={!chosen || busy !== null || (needsInterpreter && !interpret)}>{busy === 'book' ? (assign ? 'Sending…' : 'Booking…') : assign ? 'Send to Business Associate' : 'Book demo'}</button>
          </div>
        </div>
      )}
    </Dialog>
  );
};

/**
 * The business details of the lead (20270502000200), compact: what the lead already has is shown, never asked again; only the missing
 * category and city (what Business Research looks the business up by) are required, and the area, website, Instagram handle and the
 * customer's requirements are optional. The name and number stay as the lead has them.
 */
const BusinessDetailsSection: React.FC<{
  ctx: DemoBookingContext;
  biz: NonNullable<DemoBookingContext['business']>;
  errors: { category?: string; city?: string };
  v: { name: string; category: string; city: string; address: string; pincode: string; website: string; instagram: string; requirements: string };
  set: Record<'name' | 'category' | 'city' | 'address' | 'pincode' | 'website' | 'instagram' | 'requirements', (x: string) => void>;
}> = ({ ctx, biz, errors, v, set }) => {
  const show = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
  const Item: React.FC<{ k: string; children: React.ReactNode }> = ({ k, children }) => <div className="min-w-0"><dt className="text-[11px] text-slate-500">{k}</dt><dd className="text-slate-800 break-words">{children}</dd></div>;
  return (
    <section data-testid="business-details" aria-labelledby="bd-biz-h" className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-3">
      <h3 id="bd-biz-h" className="text-sm font-semibold text-slate-900">Business details <span className="font-normal text-xs text-slate-500">for the Business Associate's research</span></h3>
      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
        <Item k="Customer"><span className="font-semibold">{ctx.lead.name}</span></Item>
        <Item k="Contact">{ctx.lead.phone || '-'}</Item>
        {biz.category && <Item k="Category">{biz.category}</Item>}
        {biz.city && <Item k="City">{biz.city}</Item>}
        {biz.address && <Item k="Area / address">{biz.address}</Item>}
        {biz.pincode && <Item k="Pincode">{biz.pincode}</Item>}
        {biz.website && <Item k="Website">{show(biz.website)}</Item>}
        {biz.instagram && <Item k="Instagram">{show(biz.instagram)}</Item>}
      </dl>
      <Field label="Business name" htmlFor="bd-bizname"><input id="bd-bizname" className={tcInput} maxLength={200} autoComplete="off" placeholder="The business, not the customer's name" value={v.name} onChange={e => set.name(e.target.value)} /></Field>
      {(!biz.category || !biz.city || !biz.address || biz.pincode === null || !biz.website || !biz.instagram) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {!biz.category && (
            <Field label="Business category" htmlFor="bd-category" required error={errors.category}>
              <select id="bd-category" className={tcInput} value={v.category} onChange={e => set.category(e.target.value)}>
                <option value="">Choose…</option>
                {AI_WEBSITE_BUSINESS_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
          )}
          {!biz.city && <Field label="City" htmlFor="bd-city" required error={errors.city}><input id="bd-city" className={tcInput} maxLength={120} autoComplete="off" value={v.city} onChange={e => set.city(e.target.value)} /></Field>}
          {!biz.address && <Field label="Area / address" htmlFor="bd-address"><input id="bd-address" className={tcInput} maxLength={500} autoComplete="off" placeholder="Optional" value={v.address} onChange={e => set.address(e.target.value)} /></Field>}
          {biz.pincode === null && <Field label="Pincode" htmlFor="bd-pincode"><input id="bd-pincode" className={tcInput} inputMode="numeric" maxLength={6} autoComplete="postal-code" placeholder="Optional · 6 digits" value={v.pincode} onChange={e => set.pincode(e.target.value.replace(/\D/g, ''))} /></Field>}
          {!biz.website && <Field label="Website" htmlFor="bd-website"><input id="bd-website" className={tcInput} type="url" inputMode="url" maxLength={2000} autoComplete="off" placeholder="Optional · example.com" value={v.website} onChange={e => set.website(e.target.value)} /></Field>}
          {!biz.instagram && <Field label="Instagram" htmlFor="bd-instagram"><input id="bd-instagram" className={tcInput} maxLength={500} autoComplete="off" placeholder="Optional · @business" value={v.instagram} onChange={e => set.instagram(e.target.value)} /></Field>}
        </div>
      )}
      <Field label="Customer requirements" htmlFor="bd-req"><textarea id="bd-req" rows={2} className={tcInput} maxLength={600} placeholder="Optional · what the customer wants to see" value={v.requirements} onChange={e => set.requirements(e.target.value)} /></Field>
    </section>
  );
};

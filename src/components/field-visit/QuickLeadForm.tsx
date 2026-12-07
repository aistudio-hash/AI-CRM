import React, { useEffect, useRef, useState } from 'react';
import { Camera, ChevronDown, Loader2, MapPin, RefreshCw, ScanText } from 'lucide-react';
import { FIELD_VISIT_PHOTO_MAX_BYTES, fieldLeadQuickSchema, type FieldLeadQuickInput } from '../../../shared/validation';
import { userMessage } from '../../lib/feedback/errors';
import { fieldVisitApi } from '../../lib/api/endpoints';
import { looksLike } from '../../lib/checklistUpload';
import { uploadToTicket } from '../../lib/uploadToTicket';
import { captureLocation } from '../../services/fieldVisitStore';
import { toast } from '../feedback/AppFeedback';
import { BUSINESS_CATEGORIES, ErrorBanner, Field, btn, inputCls, selectCls, useServiceCatalog } from '../team-member/pipeline/shared';

/**
 * The quick Add Lead of the Field visits workspace (project 2, docs/superpowers/specs/2026-12-06-field-lead-quick-capture-design.md):
 * customer name, business name and mobile, a photo of the visiting card or the shop banner (required), and the location, read
 * automatically when the form opens. Everything else is under "More details". The photo can also fill empty fields (read on the phone);
 * it never overwrites what was typed. One request id per open form: a retry or a double tap never makes a second lead. The database
 * decides who may add a field lead and puts the lead in the Department Head's "waiting for assignment" queue.
 */
const PHOTO_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const mimeOf = (file: File) => PHOTO_MIME[file.name.split('.').pop()?.toLowerCase() ?? ''] ?? (Object.values(PHOTO_MIME).includes(file.type) ? file.type : '');

type Place = { status: 'READING' } | { status: 'CAPTURED'; latitude: number; longitude: number; accuracyM?: number } | { status: 'UNAVAILABLE'; reason: string };
type Photo = { status: 'NONE' } | { status: 'UPLOADING'; name: string } | { status: 'READY'; id: string; name: string; file: File; preview: string };
type Text = { name: string; company: string; phone: string; whatsapp: string; email: string; address: string; businessCategory: string; notes: string; service: string };
const EMPTY: Text = { name: '', company: '', phone: '', whatsapp: '', email: '', address: '', businessCategory: '', notes: '', service: '' };

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => ((Math.random() * 16) | (c === 'x' ? 0 : 8)).toString(16).slice(-1));

export const QuickLeadForm: React.FC<{ onCancel: () => void; onSaved: () => void }> = ({ onCancel, onSaved }) => {
  const [text, setText] = useState<Text>(EMPTY);
  const [more, setMore] = useState(false);
  const [photo, setPhoto] = useState<Photo>({ status: 'NONE' });
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [place, setPlace] = useState<Place>({ status: 'READING' });
  const placeRun = useRef<Promise<Place> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const requestId = useRef(newId());
  const fileInput = useRef<HTMLInputElement>(null);
  const { items: services } = useServiceCatalog();

  const readPlace = () => {
    setPlace({ status: 'READING' });
    const run = captureLocation().then(({ location, error: why }): Place =>
      location
        ? { status: 'CAPTURED', latitude: location.lat, longitude: location.lng, accuracyM: location.accuracyMeters }
        : { status: 'UNAVAILABLE', reason: why || 'Could not read the location.' }
    );
    placeRun.current = run;
    void run.then(p => { if (placeRun.current === run) setPlace(p); });
    return run;
  };
  useEffect(() => { readPlace(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (photo.status === 'READY') URL.revokeObjectURL(photo.preview); }, [photo]);

  const set = (k: keyof Text) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setText(t => ({ ...t, [k]: e.target.value }));

  const addPhoto = async (file: File | undefined) => {
    if (!file || photo.status === 'UPLOADING') return;
    setPhotoError(null);
    setReadNote(null);
    const mime = mimeOf(file);
    if (!mime) { setPhotoError('The photo must be a PNG, JPEG or WebP image.'); return; }
    if (file.size === 0) { setPhotoError('This file is empty.'); return; }
    if (file.size > FIELD_VISIT_PHOTO_MAX_BYTES) { setPhotoError('The photo is larger than 5 MB. Take it again at a lower size.'); return; }
    const before = photo;
    setPhoto({ status: 'UPLOADING', name: file.name });
    let id: string | null = null;
    try {
      if (!(await looksLike(file, mime))) throw new Error(`${file.name} is not a real image of that type.`);
      const ticket = await fieldVisitApi.leadPhotoBegin({ fileName: file.name, mimeType: mime, sizeBytes: file.size });
      id = ticket.photo.id;
      await uploadToTicket(ticket, file, mime);
      await fieldVisitApi.leadPhotoComplete(id);
      setPhoto({ status: 'READY', id, name: file.name, file, preview: URL.createObjectURL(file) });
      setErrors(e => ({ ...e, photoId: '' }));
      id = null;
    } catch (err) {
      setPhotoError(userMessage(err));
      setPhoto(before);
      if (id) void fieldVisitApi.leadPhotoAbort(id).catch(() => undefined);
    }
  };

  /** Fills the EMPTY fields from the text on the photo (read on the phone, nothing is sent anywhere). */
  const fillFromPhoto = async () => {
    if (photo.status !== 'READY' || reading) return;
    setReading(true);
    setReadNote(null);
    try {
      const [{ readShopPhoto }, { parseShopText }] = await Promise.all([import('../../lib/ocr/readShopPhoto'), import('../../lib/ocr/shopText')]);
      const scan = parseShopText((await readShopPhoto(photo.file)).lines);
      const offers: Partial<Text> = {
        company: scan.shopName?.value, phone: scan.phones[0]?.value, address: scan.address?.value, email: scan.email?.value,
        businessCategory: scan.category && BUSINESS_CATEGORIES.includes(scan.category) ? scan.category : undefined
      };
      const filled: string[] = [];
      setText(t => {
        const next = { ...t };
        for (const [k, v] of Object.entries(offers) as [keyof Text, string | undefined][]) {
          if (v && !t[k].trim()) { next[k] = v; filled.push(k); }
        }
        return next;
      });
      if (offers.address || offers.email || offers.businessCategory) setMore(true);
      setReadNote(filled.length || Object.values(offers).some(Boolean)
        ? 'Empty fields were filled from the photo. Check them: reading a photo is a good guess, not a fact.'
        : 'No readable details were found on the photo. Type them in.');
    } catch {
      setReadNote('The photo could not be read on this phone. Type the details in.');
    } finally {
      setReading(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    setError(null);
    try {
      let where = place;
      if (where.status === 'READING') where = await (placeRun.current ?? readPlace());
      const body = {
        clientRequestId: requestId.current,
        name: text.name, company: text.company, phone: text.phone,
        whatsapp: text.whatsapp || null, email: text.email || null, address: text.address || null,
        businessCategory: text.businessCategory || null, notes: text.notes || null,
        ...(text.service ? { services: [text.service] } : {}),
        photoId: photo.status === 'READY' ? photo.id : '',
        location: where.status === 'CAPTURED'
          ? { status: 'CAPTURED' as const, latitude: where.latitude, longitude: where.longitude, ...(where.accuracyM !== undefined ? { accuracyM: where.accuracyM } : {}) }
          : { status: 'UNAVAILABLE' as const, reason: where.status === 'UNAVAILABLE' ? where.reason : 'Could not read the location.' }
      };
      const parsed = fieldLeadQuickSchema.safeParse(body);
      if (!parsed.success) {
        const next: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const key = String(issue.path[0] ?? '');
          if (!next[key]) next[key] = key === 'photoId' ? 'Add a photo of the visiting card or the shop banner.' : issue.message;
        }
        setErrors(next);
        if (next.whatsapp || next.email || next.address || next.businessCategory || next.notes) setMore(true);
        return;
      }
      setErrors({});
      const saved = await fieldVisitApi.quickLead(parsed.data as FieldLeadQuickInput);
      toast.success(saved.existing ? 'This lead was already saved.' : 'Lead added. It waits for your Department Head to assign it.');
      onSaved();
    } catch (err) {
      // the same request id is kept: sending again cannot make a second lead
      setError(userMessage(err));
    } finally {
      guard.current = false;
      setBusy(false);
    }
  };

  const errId = (k: string) => (errors[k] ? `quick-${k}-error` : undefined);
  const input = (k: keyof Text, label: string, o: { required?: boolean; type?: string; inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode']; autoComplete?: string } = {}) => (
    <Field label={label} required={o.required} htmlFor={`quick-${k}`} error={errors[k]}>
      <input id={`quick-${k}`} className={inputCls} value={text[k]} onChange={set(k)} type={o.type ?? 'text'} inputMode={o.inputMode} autoComplete={o.autoComplete}
        aria-invalid={!!errors[k]} aria-describedby={errId(k)} />
    </Field>
  );

  return (
    <form onSubmit={submit} noValidate className="mx-auto max-w-xl space-y-4" aria-labelledby="quick-lead-title" data-testid="quick-lead-form">
      <div>
        <h2 id="quick-lead-title" className="text-lg font-bold text-slate-900">Add a field lead</h2>
        <p className="text-xs text-slate-500">Name, business, mobile and a photo are enough. Your Department Head assigns it to a Telecaller.</p>
      </div>
      {error && <ErrorBanner message={error} />}

      {input('name', 'Customer name', { required: true, autoComplete: 'name' })}
      {input('company', 'Business name', { required: true, autoComplete: 'organization' })}
      {input('phone', 'Mobile number', { required: true, type: 'tel', inputMode: 'tel', autoComplete: 'tel' })}

      <div className="rounded-xl border border-slate-200 p-3">
        <p id="quick-photo-label" className="text-xs font-medium text-slate-600">Photo of the visiting card or shop banner <span aria-hidden="true">*</span></p>
        <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" capture="environment" className="sr-only" tabIndex={-1}
          aria-label="Photo of the visiting card or shop banner" onChange={e => { void addPhoto(e.target.files?.[0]); e.target.value = ''; }} />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          {photo.status === 'READY' && <img src={photo.preview} alt="The card or banner photo" className="h-16 w-16 rounded-lg border border-slate-200 object-cover" />}
          <button type="button" className={`${btn.secondary} min-h-[44px]`} onClick={() => fileInput.current?.click()} disabled={photo.status === 'UPLOADING' || busy}
            aria-describedby={errId('photoId')}>
            {photo.status === 'UPLOADING' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
            {photo.status === 'UPLOADING' ? 'Uploading…' : photo.status === 'READY' ? 'Take again' : 'Take photo'}
          </button>
          {photo.status === 'READY' && (
            <button type="button" className={`${btn.secondary} min-h-[44px]`} onClick={fillFromPhoto} disabled={reading || busy}>
              {reading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ScanText className="h-4 w-4" aria-hidden="true" />}
              {reading ? 'Reading…' : 'Fill from photo'}
            </button>
          )}
        </div>
        {photo.status === 'READY' && <p className="mt-1 text-[11px] text-slate-500">Saved: {photo.name}</p>}
        {photoError && <p role="alert" className="mt-2 text-xs text-rose-600">{photoError}</p>}
        {errors.photoId && <p id="quick-photoId-error" className="mt-2 text-xs text-rose-600">{errors.photoId}</p>}
        {readNote && <p role="status" className="mt-2 text-xs text-slate-600">{readNote}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700" role="status" data-testid="quick-location">
        <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
        {place.status === 'READING' && <span>Reading your location…</span>}
        {place.status === 'CAPTURED' && <span>Location captured{place.accuracyM !== undefined ? ` (within ${place.accuracyM} m)` : ''}.</span>}
        {place.status === 'UNAVAILABLE' && <span>Location not available: {place.reason} The lead still saves without it.</span>}
        {place.status === 'UNAVAILABLE' && (
          <button type="button" onClick={() => void readPlace()} className="inline-flex min-h-[44px] items-center gap-1 font-semibold text-blue-700">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
          </button>
        )}
      </div>

      <div>
        <button type="button" onClick={() => setMore(m => !m)} aria-expanded={more} aria-controls="quick-more"
          className="inline-flex min-h-[44px] items-center gap-1 text-sm font-semibold text-slate-700">
          <ChevronDown className={`h-4 w-4 transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true" /> More details
        </button>
        <div id="quick-more" hidden={!more} className="mt-2 space-y-4">
          {input('whatsapp', 'WhatsApp number', { type: 'tel', inputMode: 'tel' })}
          <Field label="Interested service" htmlFor="quick-service">
            <select id="quick-service" className={`${selectCls} w-full min-h-[44px]`} value={text.service} onChange={set('service')}>
              <option value="">Not decided yet</option>
              {services.map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Business category" htmlFor="quick-businessCategory" error={errors.businessCategory}>
            <select id="quick-businessCategory" className={`${selectCls} w-full min-h-[44px]`} value={text.businessCategory} onChange={set('businessCategory')}>
              <option value="">Choose…</option>
              {BUSINESS_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
          {input('address', 'Address', { autoComplete: 'street-address' })}
          {input('email', 'E-mail', { type: 'email', inputMode: 'email', autoComplete: 'email' })}
          <Field label="Notes" htmlFor="quick-notes" error={errors.notes}>
            <textarea id="quick-notes" className={inputCls} rows={3} value={text.notes} onChange={set('notes')} />
          </Field>
        </div>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" className={`${btn.secondary} min-h-[44px]`} onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={`${btn.primary} min-h-[44px]`} disabled={busy || photo.status === 'UPLOADING'}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
          {busy ? (place.status === 'READING' ? 'Reading location…' : 'Saving…') : 'Save lead'}
        </button>
      </div>
    </form>
  );
};

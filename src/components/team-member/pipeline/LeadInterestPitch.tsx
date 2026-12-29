import React, { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import {
  BILLING_FREQUENCIES,
  PITCH_DEMO_STATUSES,
  PITCH_INTEREST_LEVELS,
  PITCH_QUOTATION_STATUSES,
  type BillingFrequency,
  type LeadPitch,
  type LeadServiceInterest,
  type ServiceInterestStatus,
  type ServicePackage
} from '../../../../shared/contracts';
import { leadInterestSaveSchema, leadPitchAddSchema } from '../../../../shared/validation';
import { ApiError, errorMessage } from '../../../lib/api/client';
import { pipelineApi } from '../../../lib/api/endpoints';
import { fmtDateTime } from '../../payments/PaymentBits';
import { blockDecimals, btn, Card, ErrorBanner, Field, inputCls, money, Pill, selectCls, Spinner, type Tone } from './shared';

const STATUS_LABEL: Record<ServiceInterestStatus, string> = { INTERESTED: 'Interested', QUOTED: 'Quoted', PURCHASED: 'Purchased', ACTIVATED: 'Activated' };
const STATUS_TONE: Record<ServiceInterestStatus, Tone> = { INTERESTED: 'orange', QUOTED: 'indigo', PURCHASED: 'green', ACTIVATED: 'green' };
const STATUS_FROM: Record<LeadServiceInterest['statusFrom'], string> = {
  LEAD_FORM: 'from the lead form',
  SALES: 'set by Sales',
  ACCOUNTS: 'follows Accounts',
  SUPPORT: 'follows Support'
};
const BILLING_LABEL: Record<BillingFrequency, string> = { ONE_TIME: 'One time', MONTHLY: 'Monthly', QUARTERLY: 'Quarterly', HALF_YEARLY: 'Half-yearly', YEARLY: 'Yearly' };
const LEVEL_LABEL = { COLD: 'Cold', WARM: 'Warm', HOT: 'Hot' } as const;
const LEVEL_TONE: Record<keyof typeof LEVEL_LABEL, Tone> = { COLD: 'slate', WARM: 'orange', HOT: 'red' };
const QUOTATION_LABEL: Record<(typeof PITCH_QUOTATION_STATUSES)[number], string> = {
  NOT_SENT: 'Quotation not sent', SENT: 'Quotation sent', NEGOTIATING: 'Negotiating', ACCEPTED: 'Quotation accepted', REJECTED: 'Quotation rejected'
};
const DEMO_LABEL: Record<(typeof PITCH_DEMO_STATUSES)[number], string> = {
  NOT_REQUIRED: 'No demo needed', TO_BE_SCHEDULED: 'Demo to be scheduled', SCHEDULED: 'Demo scheduled', DONE: 'Demo done', CANCELLED: 'Demo cancelled'
};

/** "2026-12-19T10:30" (what a datetime-local box holds, in the person's time) to an instant, or null when empty. */
const toIso = (local: string): string | null => (local ? new Date(local).toISOString() : null);
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

// ---------------------------------------------------------------------------------------------------------------------------------
// One service: the details Sales noted
// ---------------------------------------------------------------------------------------------------------------------------------
const InterestEditor: React.FC<{
  item: LeadServiceInterest;
  packages: ServicePackage[];
  busy: boolean;
  error: string | null;
  onSave: (body: Record<string, unknown>) => void;
  onCancel: () => void;
}> = ({ item, packages, busy, error, onSave, onCancel }) => {
  const code = item.serviceCode;
  const mine = packages.filter(p => p.serviceCode === code);
  const [status, setStatus] = useState<'INTERESTED' | 'QUOTED'>(item.status === 'QUOTED' ? 'QUOTED' : 'INTERESTED');
  // a catalogue package is chosen by id; "OTHER" lets Sales type one that is not in the catalogue yet
  const [pkg, setPkg] = useState<string>(item.packageId ?? (item.packageName ? 'OTHER' : ''));
  const [pkgName, setPkgName] = useState(item.packageId ? '' : item.packageName ?? '');
  const [price, setPrice] = useState(item.price === null ? '' : String(item.price));
  const [billing, setBilling] = useState<string>(item.billingFrequency ?? '');
  const [qty, setQty] = useState(item.quantity === null ? '' : String(item.quantity));
  const [remarks, setRemarks] = useState(item.remarks ?? '');
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body: Record<string, unknown> = {
      status,
      packageId: pkg && pkg !== 'OTHER' ? pkg : null,
      packageName: pkg === 'OTHER' ? pkgName.trim() || null : null,
      price: price.trim() === '' ? null : Number(price),
      billingFrequency: billing || null,
      quantity: qty.trim() === '' ? null : Number(qty),
      remarks: remarks.trim() || null
    };
    // a catalogue package that was just chosen fills an empty price and billing frequency on the server; do not send the empty ones then
    if (pkg && pkg !== 'OTHER') {
      if (price.trim() === '' && item.packageId !== pkg) delete body.price;
      if (!billing && item.packageId !== pkg) delete body.billingFrequency;
      delete body.packageName;
    }
    const parsed = leadInterestSaveSchema.safeParse(body);
    if (!parsed.success) return setLocalError(parsed.error.issues[0]?.message ?? 'Check the details.');
    setLocalError(null);
    onSave(parsed.data);
  };
  const shown = localError || error;
  const id = `interest-${code}`;
  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2" noValidate aria-label={`Details for ${item.serviceName}`}>
      <Field label="Status" htmlFor={`${id}-status`}>
        <select id={`${id}-status`} className={`${selectCls} w-full`} value={status} onChange={e => setStatus(e.target.value as 'INTERESTED' | 'QUOTED')}>
          <option value="INTERESTED">Interested</option>
          <option value="QUOTED">Quoted</option>
        </select>
      </Field>
      <Field label="Package" htmlFor={`${id}-package`}>
        <select id={`${id}-package`} className={`${selectCls} w-full`} value={pkg} onChange={e => setPkg(e.target.value)}>
          <option value="">No package</option>
          {mine.map(p => (
            <option key={p.id} value={p.id}>
              {p.name}{p.defaultPrice !== null ? ` · ${money(p.defaultPrice)}` : ''}
            </option>
          ))}
          <option value="OTHER">Another package (type it)</option>
        </select>
      </Field>
      {pkg === 'OTHER' && (
        <Field label="Package name" htmlFor={`${id}-package-name`}>
          <input id={`${id}-package-name`} className={inputCls} value={pkgName} maxLength={120} onChange={e => setPkgName(e.target.value)} />
        </Field>
      )}
      <Field label="Price told to the customer (₹, whole rupees)" htmlFor={`${id}-price`}>
        <input id={`${id}-price`} className={inputCls} inputMode="numeric" type="number" min={0} step={1} value={price} onKeyDown={blockDecimals} onChange={e => setPrice(e.target.value)} />
      </Field>
      <Field label="Billing" htmlFor={`${id}-billing`}>
        <select id={`${id}-billing`} className={`${selectCls} w-full`} value={billing} onChange={e => setBilling(e.target.value)}>
          <option value="">Not decided</option>
          {BILLING_FREQUENCIES.map(b => (
            <option key={b} value={b}>{BILLING_LABEL[b]}</option>
          ))}
        </select>
      </Field>
      <Field label="Quantity" htmlFor={`${id}-qty`}>
        <input id={`${id}-qty`} className={inputCls} inputMode="numeric" type="number" min={1} max={100000} step={1} value={qty} onKeyDown={blockDecimals} onChange={e => setQty(e.target.value)} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Remarks" htmlFor={`${id}-remarks`}>
          <textarea id={`${id}-remarks`} rows={2} maxLength={2000} className={inputCls} value={remarks} onChange={e => setRemarks(e.target.value)} />
        </Field>
      </div>
      {shown && <p role="alert" className="sm:col-span-2 text-[11px] text-rose-600">{shown}</p>}
      <p className="sm:col-span-2 text-[11px] text-slate-500">The price is what you told the customer. It does not change the deal amount, a quotation or an invoice.</p>
      <div className="sm:col-span-2 flex justify-end gap-2">
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
      </div>
    </form>
  );
};

// ---------------------------------------------------------------------------------------------------------------------------------
// A pitch
// ---------------------------------------------------------------------------------------------------------------------------------
const PitchForm: React.FC<{
  services: LeadServiceInterest[];
  busy: boolean;
  error: string | null;
  onSave: (body: Record<string, unknown>) => void;
  onCancel: () => void;
}> = ({ services, busy, error, onSave, onCancel }) => {
  const [pitchedAt, setPitchedAt] = useState('');
  const [service, setService] = useState('');
  const [pkg, setPkg] = useState('');
  const [response, setResponse] = useState('');
  const [level, setLevel] = useState('');
  const [next, setNext] = useState('');
  const [follow, setFollow] = useState('');
  const [quote, setQuote] = useState<string>('NOT_SENT');
  const [demo, setDemo] = useState<string>('NOT_REQUIRED');
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const body: Record<string, unknown> = {
      ...(pitchedAt ? { pitchedAt: toIso(pitchedAt) } : {}),
      serviceCode: service || null,
      packageName: pkg.trim() || null,
      customerResponse: response.trim() || null,
      interestLevel: level || null,
      nextAction: next.trim() || null,
      followUpAt: toIso(follow),
      quotationStatus: quote,
      demoStatus: demo
    };
    const parsed = leadPitchAddSchema.safeParse(body);
    if (!parsed.success) return setLocalError(parsed.error.issues[0]?.message ?? 'Check the details.');
    setLocalError(null);
    onSave(parsed.data);
  };
  const shown = localError || error;
  return (
    <form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2" noValidate aria-label="Record a pitch">
      <Field label="When was the pitch? (leave empty for now)" htmlFor="pitch-at">
        <input id="pitch-at" type="datetime-local" className={inputCls} max={nowLocal()} value={pitchedAt} onChange={e => setPitchedAt(e.target.value)} />
      </Field>
      <Field label="Service pitched" htmlFor="pitch-service">
        <select id="pitch-service" className={`${selectCls} w-full`} value={service} onChange={e => setService(e.target.value)}>
          <option value="">Not about one service</option>
          {services.map(s => (
            <option key={s.serviceCode} value={s.serviceCode}>{s.serviceName}</option>
          ))}
        </select>
      </Field>
      <Field label="Package pitched" htmlFor="pitch-package">
        <input id="pitch-package" className={inputCls} value={pkg} maxLength={120} onChange={e => setPkg(e.target.value)} />
      </Field>
      <Field label="How interested is the customer?" htmlFor="pitch-level">
        <select id="pitch-level" className={`${selectCls} w-full`} value={level} onChange={e => setLevel(e.target.value)}>
          <option value="">Not sure</option>
          {PITCH_INTEREST_LEVELS.map(l => (
            <option key={l} value={l}>{LEVEL_LABEL[l]}</option>
          ))}
        </select>
      </Field>
      <div className="sm:col-span-2">
        <Field label="What did the customer say?" htmlFor="pitch-response">
          <textarea id="pitch-response" rows={3} maxLength={2000} className={inputCls} value={response} onChange={e => setResponse(e.target.value)} />
        </Field>
      </div>
      <Field label="Next action" htmlFor="pitch-next">
        <input id="pitch-next" className={inputCls} value={next} maxLength={500} onChange={e => setNext(e.target.value)} />
      </Field>
      <Field label="Follow up on" htmlFor="pitch-follow">
        <input id="pitch-follow" type="datetime-local" className={inputCls} min={nowLocal()} value={follow} onChange={e => setFollow(e.target.value)} />
      </Field>
      <Field label="Quotation" htmlFor="pitch-quote">
        <select id="pitch-quote" className={`${selectCls} w-full`} value={quote} onChange={e => setQuote(e.target.value)}>
          {PITCH_QUOTATION_STATUSES.map(q => (
            <option key={q} value={q}>{QUOTATION_LABEL[q]}</option>
          ))}
        </select>
      </Field>
      <Field label="Demo" htmlFor="pitch-demo">
        <select id="pitch-demo" className={`${selectCls} w-full`} value={demo} onChange={e => setDemo(e.target.value)}>
          {PITCH_DEMO_STATUSES.map(d => (
            <option key={d} value={d}>{DEMO_LABEL[d]}</option>
          ))}
        </select>
      </Field>
      {shown && <p role="alert" className="sm:col-span-2 text-[11px] text-rose-600">{shown}</p>}
      <p className="sm:col-span-2 text-[11px] text-slate-500">A pitch is saved as a new entry and cannot be edited. If something was wrong, record a new one. A follow-up date becomes the lead&apos;s follow-up date.</p>
      <div className="sm:col-span-2 flex justify-end gap-2">
        <button type="button" className={btn.secondary} onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className={btn.primary} disabled={busy}>{busy ? 'Saving…' : 'Save pitch'}</button>
      </div>
    </form>
  );
};

// ---------------------------------------------------------------------------------------------------------------------------------
// The section on the lead
// ---------------------------------------------------------------------------------------------------------------------------------
/**
 * "Customer interest" (the services of the lead with the package, price, billing and remarks Sales noted) and "Sales pitch" (the history of
 * pitches). Both load on their own, so an older database (migration 20270528000100 not run yet) shows a note and the rest of the lead works.
 */
export const LeadInterestPitchSection: React.FC<{
  customerId: string;
  onSaved?: () => void;
  /** Raised by "Pitch product": opens the pitch form. */
  start?: number;
  /** Shown to a role that does not work the lead (without it the section is simply not there). */
  hiddenNote?: string;
}> = ({ customerId, onSaved, start = 0, hiddenNote }) => {
  const [interests, setInterests] = useState<LeadServiceInterest[] | null>(null);
  const [pitches, setPitches] = useState<LeadPitch[]>([]);
  const [packages, setPackages] = useState<ServicePackage[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const [i, p, k] = await Promise.all([pipelineApi.leadInterests(customerId), pipelineApi.leadPitches(customerId), pipelineApi.servicePackages().catch(() => [] as ServicePackage[])]);
      setInterests(i);
      setPitches(p);
      setPackages(k);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setHidden(true); // roles that do not work the lead
      else if (e instanceof ApiError && e.status === 503) setNeedsUpdate(true);
      else setLoadError(errorMessage(e));
    }
  }, [customerId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (start) setAdding(true);
  }, [start]);

  if (hidden) return hiddenNote ? <p className="text-xs text-slate-500" data-testid="pitch-hidden">{hiddenNote}</p> : null;
  if (needsUpdate) {
    return (
      <Card className="p-5">
        <h2 className="text-sm font-bold text-slate-900">Customer interest and sales pitch</h2>
        <p className="mt-2 text-xs text-slate-500" data-testid="interest-needs-update">This section needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.</p>
      </Card>
    );
  }
  if (loadError) return <ErrorBanner message={loadError} onRetry={load} />;
  if (!interests) return <Spinner label="Loading interest and pitches…" />;

  const saveInterest = async (code: string, body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      setInterests(await pipelineApi.saveLeadInterest(customerId, code, body));
      setEditing(null);
      setNotice('Details saved.');
      onSaved?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const savePitch = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      setPitches(await pipelineApi.addLeadPitch(customerId, body));
      setAdding(false);
      setNotice('Pitch saved.');
      onSaved?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card className="p-5">
        <section aria-labelledby="interest-heading">
          <h2 id="interest-heading" className="text-sm font-bold text-slate-900">Customer interest</h2>
          <p className="mt-1 text-xs text-slate-500">The services this lead wants, with what you quoted. Purchased and Activated follow Accounts and Support.</p>
          {notice && <p role="status" className="mt-2 text-xs text-emerald-700">{notice}</p>}
          {interests.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500" data-testid="no-interests">No service is saved on this lead yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100" data-testid="interest-list">
              {interests.map(i => (
                <li key={i.serviceCode} className="py-3" data-testid={`interest-${i.serviceCode}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{i.serviceName}</span>
                      <Pill tone={STATUS_TONE[i.status]}>{STATUS_LABEL[i.status]}</Pill>
                      <span className="text-[11px] text-slate-400">{STATUS_FROM[i.statusFrom]}</span>
                    </div>
                    {editing !== i.serviceCode && (
                      <button type="button" className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
                        onClick={() => { setEditing(i.serviceCode); setError(null); setNotice(null); setAdding(false); }}
                        aria-label={`Edit the details of ${i.serviceName}`}>
                        <Pencil className="w-3 h-3" aria-hidden="true" /> Edit
                      </button>
                    )}
                  </div>
                  {editing === i.serviceCode ? (
                    <InterestEditor item={i} packages={packages} busy={busy} error={error} onSave={b => void saveInterest(i.serviceCode, b)} onCancel={() => { setEditing(null); setError(null); }} />
                  ) : (
                    <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                      {i.packageName && <div><dt className="inline text-slate-400">Package </dt><dd className="inline">{i.packageName}</dd></div>}
                      {i.price !== null && <div><dt className="inline text-slate-400">Price </dt><dd className="inline">{money(i.price)}</dd></div>}
                      {i.billingFrequency && <div><dt className="inline text-slate-400">Billing </dt><dd className="inline">{BILLING_LABEL[i.billingFrequency]}</dd></div>}
                      {i.quantity !== null && <div><dt className="inline text-slate-400">Quantity </dt><dd className="inline">{i.quantity}</dd></div>}
                      {i.remarks && <div className="basis-full whitespace-pre-line break-words">{i.remarks}</div>}
                      {!i.packageName && i.price === null && !i.billingFrequency && i.quantity === null && !i.remarks && <span className="text-slate-400">No details noted yet.</span>}
                    </dl>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </Card>

      <Card className="p-5">
        <section aria-labelledby="pitch-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="pitch-heading" className="text-sm font-bold text-slate-900">Sales pitch</h2>
            {!adding && (
              <button type="button" className={btn.primary} onClick={() => { setAdding(true); setError(null); setNotice(null); setEditing(null); }}>
                <Plus className="w-3.5 h-3.5" aria-hidden="true" /> Record a pitch
              </button>
            )}
          </div>
          {adding && <PitchForm services={interests} busy={busy} error={error} onSave={b => void savePitch(b)} onCancel={() => { setAdding(false); setError(null); }} />}
          {pitches.length === 0 ? (
            <p className="mt-3 text-xs text-slate-500" data-testid="no-pitches">No pitch recorded yet. After you pitch a service, record what the customer said and what happens next.</p>
          ) : (
            <ol className="mt-4 space-y-4 border-l border-slate-200 ml-1.5" data-testid="pitch-history">
              {pitches.map((p, idx) => (
                <li key={p.id} className="relative pl-5" data-testid="pitch-entry">
                  <span className={`absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full ring-2 ring-white ${idx === 0 ? 'bg-indigo-600' : 'bg-slate-300'}`} aria-hidden="true" />
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900">{fmtDateTime(p.pitchedAt)}</span>
                    <span className="text-slate-500">{p.author ? `· ${p.author.fullName}` : ''}</span>
                    {p.interestLevel && <Pill tone={LEVEL_TONE[p.interestLevel]}>{LEVEL_LABEL[p.interestLevel]}</Pill>}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {[p.serviceName, p.packageName, p.quotationStatus !== 'NOT_SENT' ? QUOTATION_LABEL[p.quotationStatus] : null, p.demoStatus !== 'NOT_REQUIRED' ? DEMO_LABEL[p.demoStatus] : null].filter(Boolean).join(' · ')}
                  </p>
                  {p.customerResponse && <p className="mt-1 text-sm text-slate-700 whitespace-pre-line break-words">{p.customerResponse}</p>}
                  {(p.nextAction || p.followUpAt) && (
                    <p className="mt-1 text-xs text-slate-600">
                      <span className="text-slate-400">Next: </span>{p.nextAction ?? 'Follow up'}{p.followUpAt ? ` · on ${fmtDateTime(p.followUpAt)}` : ''}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>
      </Card>
    </>
  );
};

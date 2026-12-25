import React, { useCallback, useEffect, useState } from 'react';
import { Mail, MessageCircle, RefreshCw } from 'lucide-react';
import type { DemoBookingEvent, DemoMessageStatus, DemoWhatsAppMessage, DemoWhatsAppSettings, DemoWhatsAppTemplate } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoWhatsAppApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { btn, ErrorBanner, Field, inputCls, Pill, type Tone } from '../team-member/pipeline/shared';

const stamp = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) : '');
const reason = (detail: string | null) => (detail ?? '').replace(/^[A-Z_]+: /, '');

/** The WhatsApp states in words. ACCEPTED is deliberately not called "delivered". */
export const DEMO_WA_STATUS: Record<DemoWhatsAppMessage['status'], { tone: Tone; text: string }> = {
  PENDING: { tone: 'orange', text: 'WhatsApp waiting to be sent' },
  PROCESSING: { tone: 'indigo', text: 'WhatsApp sending' },
  DRY_RUN: { tone: 'slate', text: 'WhatsApp test run, not sent' },
  ACCEPTED: { tone: 'indigo', text: 'WhatsApp sent' },
  DELIVERED: { tone: 'green', text: 'WhatsApp delivered' },
  READ: { tone: 'green', text: 'WhatsApp read' },
  RETRY: { tone: 'orange', text: 'WhatsApp will be tried again' },
  FAILED: { tone: 'red', text: 'WhatsApp failed' },
  SKIPPED: { tone: 'slate', text: 'WhatsApp skipped' },
  SUPERSEDED: { tone: 'slate', text: 'WhatsApp replaced by a later message' }
};
/** The booking confirmation handed to the WhatsApp automation. SENT is not called "sent to the client": only the automation knows that. */
const BOOKING: Record<DemoBookingEvent['status'], { tone: Tone; text: string }> = {
  PENDING: { tone: 'orange', text: 'Booking confirmation waiting' },
  PROCESSING: { tone: 'indigo', text: 'Booking confirmation being handed over' },
  SENT: { tone: 'green', text: 'Booking confirmation handed to WhatsApp' },
  FAILED: { tone: 'red', text: 'Booking confirmation not sent' }
};
const KIND: Record<string, string> = { BOOKED: 'booking', RESCHEDULED: 'new time', CANCELLED: 'cancellation' };
const EMAIL: Record<DemoMessageStatus['email']['status'], { tone: Tone; text: string }> = {
  NOT_AVAILABLE: { tone: 'slate', text: 'E-mail not available' },
  NONE: { tone: 'slate', text: 'No e-mail yet' },
  PENDING: { tone: 'orange', text: 'E-mail waiting' },
  SENDING: { tone: 'indigo', text: 'E-mail sending' },
  SENT: { tone: 'green', text: 'E-mail sent' },
  FAILED: { tone: 'red', text: 'E-mail failed' },
  SKIPPED: { tone: 'slate', text: 'E-mail skipped' }
};

/**
 * A demo's messages to the client: the WhatsApp (with "Send again" for the presenting Business Associate when it failed, was skipped or was
 * only a test run) and, independently, the e-mail ("not available" when the client has no address, never "failed"). Shows nothing when the
 * caller may not see the demo, the feature is not set up on this database, or nothing was queued.
 */
export const DemoMessages: React.FC<{ demoId: string; viewer: 'ba' | 'telecaller' }> = ({ demoId, viewer }) => {
  const [s, setS] = useState<DemoMessageStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { demoWhatsAppApi.forDemo(demoId).then(setS, () => setS(null)); }, [demoId]);
  useEffect(() => load(), [load]);
  if (s === undefined) return <p role="status" className="text-[11px] text-slate-400">Loading messages…</p>;
  if (!s) return null;
  const w = s.whatsapp;
  const e = s.bookingEvent;
  const again = async (send = demoWhatsAppApi.retry) => {
    setBusy(true);
    setError(null);
    try { setS(await send(demoId)); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-1.5" data-testid="demo-messages">
      {e && (
        <div className="flex flex-wrap items-center gap-2" data-testid="demo-booking-event">
          <MessageCircle className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
          <Pill tone={BOOKING[e.status].tone}>{BOOKING[e.status].text}</Pill>
          {(e.sentAt || (e.attempts > 0 && e.nextAttemptAt)) && <span className="text-[11px] text-slate-500">{e.sentAt ? stamp(e.sentAt) : `next try ${stamp(e.nextAttemptAt)}`}</span>}
          {viewer === 'ba' && e.canRetry && (
            <button type="button" className={btn.secondary} disabled={busy} onClick={() => void again(demoWhatsAppApi.retryBookingEvent)} aria-label="Send the booking confirmation again">
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> {busy ? 'Working…' : 'Send again'}
            </button>
          )}
          {e.error && <p className="basis-full text-[11px] text-rose-700">{e.error}</p>}
        </div>
      )}
      {(w || !e) && <div className="flex flex-wrap items-center gap-2">
        <MessageCircle className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
        {w ? <Pill tone={DEMO_WA_STATUS[w.status].tone}>{DEMO_WA_STATUS[w.status].text}</Pill> : <span className="text-[11px] text-slate-500">No WhatsApp yet</span>}
        {w?.kind && <span className="text-[11px] text-slate-500">{KIND[w.kind]}{w.recipient ? ` · ${w.recipient}` : ''}{w.deliveredAt || w.acceptedAt ? ` · ${stamp(w.deliveredAt || w.acceptedAt)}` : ''}</span>}
        {viewer === 'ba' && w?.canRetry && (
          <button type="button" className={btn.secondary} disabled={busy} onClick={() => void again()}>
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> {busy ? 'Working…' : 'Send again'}
          </button>
        )}
      </div>}
      {w?.detail && (w.status === 'FAILED' || w.status === 'SKIPPED' || w.status === 'RETRY') && <p className="text-[11px] text-rose-700">{reason(w.detail)}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Mail className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
        <Pill tone={EMAIL[s.email.status].tone}>{EMAIL[s.email.status].text}</Pill>
        {s.email.at && <span className="text-[11px] text-slate-500">{stamp(s.email.at)}</span>}
      </div>
      {error && <ErrorBanner message={error} />}
    </div>
  );
};

/** booking_system: nearly all of its text is variables, so the server sends the labels and the closing lines too (server/demos/whatsapp.ts). */
const BOOKING_SYSTEM = ['Hello {{1}}', '{{2}}', '{{3}}', '{{4}}', '{{5}}', '{{6}}', '{{7}}', '{{8}}', '{{9}}',
  'Thank you for your enquiry. We appreciate your interest and hope the information shared above is helpful to you.'];
const BOOKING_SYSTEM_VARIABLES = 'Language: ca · {{1}} client name · {{3}} date · {{4}} time · {{5}} Business Associate · {{6}} Meet link · {{7}} closing line · {{8}} {{9}} signature';

/** The templates submitted to Meta (Utility). docs/DEMO_WHATSAPP.md has the same text. */
export const DEMO_META_TEMPLATES: { key: 'booked' | 'rescheduled' | 'cancelled'; label: string; name: string; body: string[]; variables: string }[] = [
  {
    key: 'booked', label: 'Demo booked', name: 'booking_system', body: BOOKING_SYSTEM,
    variables: `${BOOKING_SYSTEM_VARIABLES} · {{2}} says "Your business demo with Amuwa Corporation is confirmed."`
  },
  {
    key: 'rescheduled', label: 'Demo moved', name: 'booking_system', body: BOOKING_SYSTEM,
    variables: `${BOOKING_SYSTEM_VARIABLES} · {{2}} says "Your business demo with Amuwa Corporation has been rescheduled."`
  },
  {
    key: 'cancelled', label: 'Demo cancelled', name: 'amuwa_demo_cancelled',
    body: ['Hi {{1}}, your demo on {{2}} with {{3}} has been cancelled.'],
    variables: '{{1}} client name · {{2}} date and time · {{3}} Business Associate'
  }
];

/** The demo WhatsApp settings (Super Admin, Sales Department Head). */
export const DemoWhatsAppSettingsPage: React.FC = () => {
  const [s, setS] = useState<DemoWhatsAppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const load = useCallback(() => {
    setError(null);
    setJustSaved(false);
    demoWhatsAppApi.settings().then(setS, e => setError(errorMessage(e)));
  }, []);
  useEffect(() => load(), [load]);
  return (
    <div className="space-y-6">
      <PageTitle
        title="Demo WhatsApp"
        subtitle="The client of a demo gets its date, time, Business Associate and Google Meet link on WhatsApp, a new message when it moves and one when it is cancelled."
        actions={<button type="button" className={btn.secondary} onClick={load}><RefreshCw className="w-3.5 h-3.5" aria-hidden="true" /> Refresh</button>}
      />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!s && !error && <p role="status" className="text-sm text-slate-500">Loading…</p>}
      {s && (
        <>
          <ModeBanner s={s} />
          <SettingsForm key={s.updatedAt ?? 'new'} settings={s} justSaved={justSaved} onSaved={v => { setS(v); setJustSaved(true); }} />
        </>
      )}
    </div>
  );
};

const ModeBanner: React.FC<{ s: DemoWhatsAppSettings }> = ({ s }) => {
  const mode = s.delivery?.mode ?? 'dry_run';
  const approved = s.booked.templateApproved && s.rescheduled.templateApproved && s.cancelled.templateApproved;
  const tone: Tone = !s.enabled ? 'slate' : s.delivery?.ready && approved ? 'green' : 'orange';
  const label = !s.enabled ? 'Switched off' : mode === 'live' && s.delivery?.ready ? (approved ? 'Live' : 'Live, waiting for a template approval') : mode === 'off' ? 'Off on the server' : 'Test run';
  return (
    <section className="rounded-xl border border-slate-200 p-4 space-y-2" aria-label="Sending status">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-800">Status</span>
        <Pill tone={tone}>{label}</Pill>
        <span className="text-[11px] text-slate-500">
          {s.counts.sent} sent · {s.counts.queued} waiting · {s.counts.failed} failed · {s.counts.skipped} skipped{s.counts.dryRun ? ` · ${s.counts.dryRun} test runs` : ''}
        </span>
      </div>
      {s.delivery && !s.delivery.ready && <p role="status" className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">{s.delivery.note}</p>}
      {s.delivery?.ready && <p className="text-[11px] text-slate-600" data-testid="demo-wa-route">{s.delivery.note}</p>}
      <p className="text-[11px] text-slate-500">
        Only online demos, only once the Meet link exists, and never twice for the same time and link. A demo moved before the first message went sends one
        booking message with the latest time. A failed message tells the Business Associate and the Telecaller, who can share the link by hand.
      </p>
    </section>
  );
};

type Key = 'booked' | 'rescheduled' | 'cancelled';
const SettingsForm: React.FC<{ settings: DemoWhatsAppSettings; justSaved: boolean; onSaved: (s: DemoWhatsAppSettings) => void }> = ({ settings, justSaved, onSaved }) => {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [t, setT] = useState<Record<Key, DemoWhatsAppTemplate>>({ booked: settings.booked, rescheduled: settings.rescheduled, cancelled: settings.cancelled });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = (k: Key) => (t[k].templateName ?? '').trim() !== (settings[k].templateName ?? '') || (t[k].templateLanguage || 'en').trim() !== settings[k].templateLanguage;
  const set = (k: Key, v: Partial<DemoWhatsAppTemplate>) => setT(x => {
    const next = { ...x[k], ...v };
    // a changed template is not the approved one: the approval is asked again
    if (('templateName' in v || 'templateLanguage' in v) && settings[k].templateApproved) next.templateApproved = false;
    return { ...x, [k]: next };
  });
  const save = async () => {
    setBusy(true);
    setError(null);
    const clean = (k: Key): DemoWhatsAppTemplate => {
      const name = (t[k].templateName ?? '').trim();
      return { templateName: name || null, templateLanguage: (t[k].templateLanguage || 'en').trim() || 'en', templateApproved: t[k].templateApproved && !!name };
    };
    try {
      onSaved(await demoWhatsAppApi.saveSettings({ enabled, booked: clean('booked'), rescheduled: clean('rescheduled'), cancelled: clean('cancelled') }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="rounded-xl border border-slate-200 p-4 space-y-4" aria-label="Demo WhatsApp settings">
      <h3 className="text-sm font-bold text-slate-900">Settings</h3>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Send demo messages to clients on WhatsApp</label>
      {DEMO_META_TEMPLATES.map(m => (
        <fieldset key={m.key} className="rounded-lg border border-slate-200 p-3 space-y-3">
          <legend className="px-1 text-xs font-bold text-slate-800">{m.label}</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Template name (exactly as registered with Wabastore / Meta)" htmlFor={`dwa-${m.key}`}>
              <input id={`dwa-${m.key}`} className={inputCls} value={t[m.key].templateName ?? ''} onChange={e => set(m.key, { templateName: e.target.value })} placeholder={m.name} maxLength={255} />
            </Field>
            <Field label="Template language" htmlFor={`dwa-${m.key}-lang`}>
              <input id={`dwa-${m.key}-lang`} className={inputCls} value={t[m.key].templateLanguage} onChange={e => set(m.key, { templateLanguage: e.target.value })} placeholder="en" maxLength={10} />
            </Field>
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer text-slate-600">Template submitted to Meta ({m.name})</summary>
            <div className="mt-2 rounded-lg bg-emerald-50 border border-emerald-100 p-3 text-slate-800 space-y-1 break-words">{m.body.map((line, i) => <p key={i}>{line}</p>)}</div>
            <p className="mt-1 text-[11px] text-slate-500">{m.variables}</p>
          </details>
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5" checked={t[m.key].templateApproved} disabled={!(t[m.key].templateName ?? '').trim()} onChange={e => set(m.key, { templateApproved: e.target.checked })} />
            <span>Meta has approved this template{changed(m.key) && settings[m.key].templateApproved ? ' (you changed it: tick again once the new one is approved)' : ''}. Nothing is sent with it until this is ticked.</span>
          </label>
        </fieldset>
      ))}
      {error && <ErrorBanner message={error} />}
      {justSaved && <p role="status" className="text-[11px] text-emerald-700">Settings saved.</p>}
      <button type="button" className={btn.primary} disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save settings'}</button>
      {settings.updatedBy && <p className="text-[11px] text-slate-400">Last changed by {settings.updatedBy}, {stamp(settings.updatedAt)}</p>}
    </section>
  );
};

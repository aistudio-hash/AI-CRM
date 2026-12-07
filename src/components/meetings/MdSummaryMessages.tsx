import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Mail, MessageCircle } from 'lucide-react';
import type { MeetingSummaryMdMessage, MeetingSummaryMdSettings } from '../../../shared/contracts';
import { meetingSummaryMdSettingsSchema } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { meetingsApi } from '../../lib/api/meetings';

/** The text to create in Wabastore (WhatsApp needs an approved template; the parameters are filled in this order). */
export const MD_SUMMARY_TEMPLATE_TEXT =
  'Hello {{1}}, {{2}} has {{3}} the summary of the meeting "{{4}}" held on {{5}}: {{6}}. Open Meetings > Meeting reports in Amuwa CRM to read it.';

const STATUS: Record<MeetingSummaryMdMessage['status'], { label: string; cls: string }> = {
  PENDING: { label: 'Waiting', cls: 'bg-slate-100 text-slate-700' },
  PROCESSING: { label: 'Sending', cls: 'bg-blue-50 text-blue-700' },
  DRY_RUN: { label: 'Test mode: not sent', cls: 'bg-amber-50 text-amber-800' },
  SENT: { label: 'Sent', cls: 'bg-emerald-50 text-emerald-700' },
  RETRY: { label: 'Will retry', cls: 'bg-amber-50 text-amber-800' },
  FAILED: { label: 'Failed', cls: 'bg-rose-50 text-rose-700' },
  SKIPPED: { label: 'Not sent', cls: 'bg-slate-100 text-slate-600' }
};
const field = 'mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm';

/**
 * Managing Director: each submitted or amended meeting summary also reaches them by e-mail (the whole summary) and WhatsApp (a notice).
 * Where they go (their own profile), on/off, the WhatsApp template, and the last messages with their status (20270418000100).
 */
export const MdSummaryMessagesCard: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<MeetingSummaryMdSettings | null>(null);
  const [form, setForm] = useState({ emailEnabled: true, whatsappEnabled: true, templateName: '', templateLanguage: 'en', templateApproved: false });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const take = (d: MeetingSummaryMdSettings) => {
    setData(d);
    setForm({ emailEnabled: d.emailEnabled, whatsappEnabled: d.whatsappEnabled, templateName: d.templateName ?? '', templateLanguage: d.templateLanguage || 'en', templateApproved: d.templateApproved });
  };
  useEffect(() => {
    if (!open || data) return;
    let live = true;
    setError(null);
    meetingsApi.mdMessages().then(d => { if (live) take(d); }).catch(e => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [open, data]);

  const save = async () => {
    setError(null);
    setNotice(null);
    const parsed = meetingSummaryMdSettingsSchema.safeParse({ ...form, templateName: form.templateName.trim() || null });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message || 'Please check the form.'); return; }
    setBusy(true);
    try {
      take(await meetingsApi.saveMdMessages(parsed.data));
      setNotice('Saved.');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white" data-testid="md-summary-messages">
      <button type="button" className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="flex items-center gap-2 text-sm font-bold text-slate-800">
          <Mail className="w-4 h-4 text-indigo-600" aria-hidden="true" /><MessageCircle className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          Summaries by e-mail and WhatsApp
        </span>
        {open ? <ChevronUp className="w-4 h-4 text-slate-500" aria-hidden="true" /> : <ChevronDown className="w-4 h-4 text-slate-500" aria-hidden="true" />}
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-3 text-sm">
          <p className="text-slate-600">Each time a meeting summary is submitted or amended you get the whole summary by e-mail and a short WhatsApp message, as well as the notification in the CRM.</p>
          {!data && !error && <p className="text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> Loading…</p>}
          {data && (
            <>
              <ul className="text-xs text-slate-700 space-y-1">
                <li>E-mail to: <b>{data.email || 'no e-mail address on your profile'}</b></li>
                <li>WhatsApp to: <b>{data.mobile ? `+91 ${data.mobile}` : 'no valid mobile number on your profile'}</b>{!data.mobile && <span className="text-rose-600"> (add it to your profile)</span>}</li>
              </ul>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2"><input type="checkbox" checked={form.emailEnabled} onChange={e => setForm({ ...form, emailEnabled: e.target.checked })} /> Send by e-mail</label>
                <label className="flex items-center gap-2"><input type="checkbox" checked={form.whatsappEnabled} onChange={e => setForm({ ...form, whatsappEnabled: e.target.checked })} /> Send by WhatsApp</label>
              </div>
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 space-y-2">
                <p className="text-xs text-slate-600">
                  WhatsApp sends this kind of message only with a template approved by Meta. Create it in Wabastore with this text, then enter its name here and tick
                  "approved". Until then the WhatsApp messages wait and are sent once it is approved.
                </p>
                <p className="text-xs font-mono bg-white border border-slate-200 rounded p-2 break-words" data-testid="md-template-text">{MD_SUMMARY_TEMPLATE_TEXT}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <label className="block text-xs font-semibold text-slate-700">Template name
                    <input className={field} value={form.templateName} maxLength={100} placeholder="e.g. meeting_summary_md" onChange={e => setForm({ ...form, templateName: e.target.value })} />
                  </label>
                  <label className="block text-xs font-semibold text-slate-700">Language
                    <input className={field} value={form.templateLanguage} maxLength={5} onChange={e => setForm({ ...form, templateLanguage: e.target.value })} />
                  </label>
                </div>
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={form.templateApproved} onChange={e => setForm({ ...form, templateApproved: e.target.checked })} /> Wabastore / Meta has approved this template</label>
              </div>
              {error && <p role="alert" className="text-xs font-semibold text-rose-600">{error}</p>}
              {notice && <p role="status" className="text-xs font-semibold text-emerald-700">{notice}</p>}
              <div className="flex justify-end">
                <button type="button" className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold disabled:opacity-60" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
              </div>
              <div>
                <h4 className="text-xs font-bold text-slate-700 mb-1">Last messages</h4>
                {data.recent.length === 0 ? <p className="text-xs text-slate-500">No message yet: the next submitted summary will appear here.</p> : (
                  <ul className="divide-y divide-slate-100" data-testid="md-recent">
                    {data.recent.map(m => (
                      <li key={m.id} className="py-1.5 flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-slate-700">{m.channel === 'EMAIL' ? 'E-mail' : 'WhatsApp'}</span>
                        <span className="text-slate-600 truncate max-w-[16rem]">{m.meetingTitle}</span>
                        <span className={`px-2 py-0.5 rounded-full font-semibold ${STATUS[m.status]?.cls ?? ''}`}>{STATUS[m.status]?.label ?? m.status}</span>
                        <span className="text-slate-400">{new Date(m.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                        {m.detail && m.status !== 'SENT' && <span className="w-full text-slate-500">{m.detail}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
          {!data && error && <p role="alert" className="text-xs font-semibold text-rose-600">{error}</p>}
        </div>
      )}
    </section>
  );
};

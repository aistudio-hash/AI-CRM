import React, { useCallback, useEffect, useState } from 'react';
import { Megaphone, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { ClientCampaign, ClientCampaignInput, ClientCampaignList } from '../../../shared/contracts';
import { ApiError, errorMessage } from '../../lib/api/client';
import { pipelineApi } from '../../lib/api/endpoints';
import { Empty, ErrorBanner, FormField, Loading, inputClass } from '../support-member/SupportParts';
import { btn } from '../team-member/pipeline/shared';
import { confirmAction } from '../feedback/AppFeedback';
import { Paged } from '../common/Paged';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const longDate = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'No date');
const COUNTS = [['sent', 'Sent'], ['delivered', 'Delivered'], ['read', 'Read'], ['replied', 'Replied'], ['failed', 'Failed']] as const;
const STATUSES = ['Completed', 'Running', 'Stopped', 'Failed'];

/** Support: the campaigns run for a client and their results. The client sees them on their Campaigns page. */
export const ClientCampaignsPanel: React.FC<{ customerId: string; /** Shown as a card of the customer's page, for those who may edit. */ card?: boolean }> = ({ customerId, card }) => {
  const [data, setData] = useState<ClientCampaignList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ClientCampaign | 'new' | null>(null);
  const [hidden, setHidden] = useState(false);
  const load = useCallback(() => {
    pipelineApi.clientCampaigns(customerId).then(r => { setData(r); setError(null); }, e => {
      if (card && e instanceof ApiError && (e.status === 404 || e.status === 403)) setHidden(true); else setError(errorMessage(e));
    });
  }, [customerId, card]);
  useEffect(load, [load]);

  const remove = async (c: ClientCampaign) => {
    if (!(await confirmAction({
      title: `Remove "${c.name}"?`,
      description: "It is taken off the client's Campaigns page.",
      confirmLabel: 'Remove', cancelLabel: 'Keep it', variant: 'destructive'
    }))) return;
    try { await pipelineApi.deleteClientCampaign(c.id); load(); } catch (err) { setError(errorMessage(err)); }
  };

  if (hidden) return null; // not this person's customer to manage
  return (
    <div className={card ? 'bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4 md:col-span-2' : 'space-y-4'}>
      {card && <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5"><Megaphone className="w-4 h-4 text-slate-500" aria-hidden="true" /> Campaigns</h2>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {data && !data.hasClientLogin ? 'This client has no dashboard login yet. Campaigns are saved and show once they sign in.' : 'What you save here shows on the client\'s Campaigns page.'}
        </p>
        <button type="button" className={btn.primary} onClick={() => setEditing('new')} disabled={!data?.services.length}><Plus className="w-4 h-4" /> Add campaign</button>
      </div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {!data && !error ? <Loading label="Loading campaigns..." /> : null}
      {data && data.services.length === 0 && <p className="text-xs text-amber-700">This client has no service yet. Add their service first, then their campaigns.</p>}
      {data && data.campaigns.length === 0 && <Empty title="No campaigns yet" hint="Add a campaign after you have run it, with its results." />}
      {data && data.campaigns.length > 0 && (
        <Paged items={data.campaigns} noun="campaigns">{rows => (
          <ul className="space-y-3">
            {rows.map(c => (
              <li key={c.id} className="bg-white rounded-2xl border border-slate-200/80 p-4 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    {c.status && <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-semibold">{c.status}</span>}
                    <span>{longDate(c.sentOn)}</span>
                    <span>{c.serviceName}</span>
                  </div>
                  <h3 className="text-sm font-bold text-slate-900 mt-1 break-words">{c.name}</h3>
                  <dl className="mt-2 flex flex-wrap gap-2">
                    {COUNTS.map(([k, label]) => <div key={k} className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200"><dt className="text-[10px] text-slate-500">{label}</dt><dd className="text-xs font-bold text-slate-900">{c[k]?.toLocaleString('en-IN') ?? '-'}</dd></div>)}
                  </dl>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  <button type="button" className={btn.secondary} onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}><Pencil className="w-3.5 h-3.5" /></button>
                  <button type="button" className={btn.danger} onClick={() => remove(c)} aria-label={`Remove ${c.name}`}><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}</Paged>
      )}
      {editing && data && (
        <CampaignForm customerId={customerId} services={data.services} campaign={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
    </div>
  );
};

const CampaignForm: React.FC<{ customerId: string; services: { code: string; name: string }[]; campaign: ClientCampaign | null; onClose: () => void; onSaved: () => void }> = ({ customerId, services, campaign, onClose, onSaved }) => {
  const text = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));
  const [form, setForm] = useState({
    serviceCode: campaign?.serviceCode ?? services[0]?.code ?? '', name: text(campaign?.name), template: text(campaign?.template),
    sentOn: campaign ? text(campaign.sentOn) : today(), audienceType: text(campaign?.audienceType), audienceSize: text(campaign?.audienceSize),
    sent: text(campaign?.sent), delivered: text(campaign?.delivered), read: text(campaign?.read), replied: text(campaign?.replied), failed: text(campaign?.failed),
    status: campaign ? text(campaign.status) : 'Completed'
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm(f => ({ ...f, [k]: e.target.value }));
  // an imported campaign keeps its own service and status in the lists
  const serviceOptions = campaign && !services.some(s => s.code === campaign.serviceCode) ? [...services, { code: campaign.serviceCode, name: campaign.serviceName }] : services;
  const statusOptions = campaign?.status && !STATUSES.includes(campaign.status) ? [campaign.status, ...STATUSES] : STATUSES;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = (v: string) => (v === '' ? null : Number(v));
    const input: ClientCampaignInput = {
      serviceCode: form.serviceCode, name: form.name.trim(), template: form.template.trim() || null, sentOn: form.sentOn,
      audienceType: form.audienceType.trim() || null, audienceSize: num(form.audienceSize), sent: num(form.sent), delivered: num(form.delivered),
      read: num(form.read), replied: num(form.replied), failed: num(form.failed), status: form.status || null
    };
    setSaving(true); setError(null);
    try {
      if (campaign) await pipelineApi.updateClientCampaign(campaign.id, input); else await pipelineApi.addClientCampaign(customerId, input);
      onSaved();
    } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  const count = (k: 'audienceSize' | (typeof COUNTS)[number][0], label: string) => (
    <FormField key={k} label={label} htmlFor={`camp-${k}`}><input id={`camp-${k}`} type="number" min={0} step={1} inputMode="numeric" className={inputClass} value={form[k]} onChange={set(k)} /></FormField>
  );

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={campaign ? 'Edit campaign' : 'Add campaign'}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <form onSubmit={save} className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 sticky top-0 bg-white z-10">
          <h2 className="text-sm font-bold text-slate-900">{campaign ? 'Edit campaign' : 'Add campaign'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-5 space-y-4">
          <FormField label="Campaign name" htmlFor="camp-name" required><input id="camp-name" className={inputClass} value={form.name} onChange={set('name')} maxLength={200} required /></FormField>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Sent on" htmlFor="camp-date" required><input id="camp-date" type="date" max={today()} className={inputClass} value={form.sentOn} onChange={set('sentOn')} required /></FormField>
            <FormField label="Service" htmlFor="camp-service" required>
              <select id="camp-service" className={inputClass} value={form.serviceCode} onChange={set('serviceCode')} required>{serviceOptions.map(s => <option key={s.code} value={s.code}>{s.name}</option>)}</select>
            </FormField>
            <FormField label="Status" htmlFor="camp-status">
              <select id="camp-status" className={inputClass} value={form.status} onChange={set('status')}><option value="">Not set</option>{statusOptions.map(s => <option key={s} value={s}>{s}</option>)}</select>
            </FormField>
            <FormField label="Template name" htmlFor="camp-template"><input id="camp-template" className={inputClass} value={form.template} onChange={set('template')} maxLength={200} /></FormField>
            <FormField label="Audience" htmlFor="camp-audience"><input id="camp-audience" className={inputClass} placeholder="e.g. Old customers" value={form.audienceType} onChange={set('audienceType')} maxLength={60} /></FormField>
            {count('audienceSize', 'Audience size')}
          </div>
          <fieldset>
            <legend className="text-xs font-semibold text-slate-700 mb-1.5">Results (leave empty what you do not know)</legend>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">{COUNTS.map(([k, label]) => count(k, label))}</div>
          </fieldset>
          {error && <ErrorBanner message={error} />}
        </div>
        <div className="px-5 py-3 border-t border-slate-100 flex justify-end gap-2 sticky bottom-0 bg-white">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={btn.primary} disabled={saving}>{saving ? 'Saving...' : campaign ? 'Save changes' : 'Add campaign'}</button>
        </div>
      </form>
    </div>
  );
};

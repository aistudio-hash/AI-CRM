import React, { useState } from 'react';
import type { BaContactDetail } from '../../../shared/contracts';
import { AI_WEBSITE_BUSINESS_TYPES } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { demoPipelineApi } from '../../lib/api/endpoints';
import { Field } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from '../telecaller/ui';

const show = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

/**
 * The details the Business Research will use for this client (20270502000200), shown before it is started: the business, category, city,
 * area, website and Instagram the Telecaller / Sales Executive gave at booking. Nothing here starts research (it runs once per client and is
 * paid; only the Generate button does). The client's own Business Associate can complete what is missing (the database fills only empty
 * fields, so nothing already there is overwritten); an alternate presenter only reads. A database without the migration shows what it has.
 */
export const ResearchInputsCard: React.FC<{ contact: BaContactDetail; website: string; onSaved: () => void }> = ({ contact, website, onSaved }) => {
  const known = contact.city !== undefined;   // the new fields exist (the migration is run)
  const category = (known ? contact.businessCategory : contact.category) || null;
  const city = contact.city || null;
  const address = contact.address || null;
  const instagram = contact.instagram || null;
  const [v, setV] = useState({ category: '', city: '', address: '', instagram: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const canEdit = known && !contact.presenterOnly;
  const missing = { category: known && !category, city: known && !city, address: known && !address, instagram: known && !instagram };
  const anyMissing = Object.values(missing).some(Boolean);

  const save = async () => {
    if (busy) return;
    const body = {
      ...(missing.category && v.category ? { category: v.category } : {}),
      ...(missing.city && v.city.trim() ? { city: v.city.trim() } : {}),
      ...(missing.address && v.address.trim() ? { address: v.address.trim() } : {}),
      ...(missing.instagram && v.instagram.trim() ? { instagram: v.instagram.trim() } : {})
    };
    if (Object.keys(body).length === 0) { setError('Fill in a detail to save.'); return; }
    setBusy(true); setError(null); setSaved(false);
    try { await demoPipelineApi.saveBusinessDetails(contact.leadId, body); setV({ category: '', city: '', address: '', instagram: '' }); setSaved(true); onSaved(); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  };

  const Row: React.FC<{ k: string; children: React.ReactNode }> = ({ k, children }) => (
    <div className="py-1.5 flex flex-col sm:flex-row sm:gap-2"><dt className="sm:w-40 shrink-0 text-xs sm:text-sm text-slate-500">{k}</dt><dd className="text-sm text-slate-900 break-words min-w-0">{children}</dd></div>
  );
  const link = (u: string) => (/^https?:\/\/[^\s]+$/i.test(u) ? <a href={u} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline break-all">{show(u)}</a> : <span className="break-all">{u}</span>);
  const websiteTyped = website.trim();

  return (
    <div data-testid="research-inputs" className="rounded-xl border border-slate-200 bg-slate-50/60 p-3 space-y-2">
      <p className="text-sm font-semibold text-slate-900">Business details the research will use</p>
      <dl className="divide-y divide-slate-100">
        <Row k="Business">{contact.company || contact.name}</Row>
        <Row k="Category">{category || 'Not given'}</Row>
        {known && <Row k="City">{city || 'Not given'}</Row>}
        <Row k="Area / address">{address || 'Not given'}</Row>
        <Row k="Website">{websiteTyped ? link(/^https?:\/\//i.test(websiteTyped) ? websiteTyped : `https://${websiteTyped}`) : 'Not given: the research searches for it'}</Row>
        {known && <Row k="Instagram">{instagram ? link(instagram) : 'Not given'}</Row>}
      </dl>
      {known && (missing.category || missing.city) && <p role="status" className="text-xs text-amber-800">The research looks the business up by its category and city. Add them before you start: it runs once per client.</p>}
      {known && anyMissing && !canEdit && <p className="text-xs text-slate-600">You present this demo. The client's Business Associate completes the missing details.</p>}
      {canEdit && anyMissing && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {missing.category && (
              <Field label="Business category" htmlFor="ri-category">
                <select id="ri-category" className={tcInput} value={v.category} onChange={e => setV({ ...v, category: e.target.value })} disabled={busy}>
                  <option value="">Choose…</option>
                  {AI_WEBSITE_BUSINESS_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                </select>
              </Field>
            )}
            {missing.city && <Field label="City" htmlFor="ri-city"><input id="ri-city" className={tcInput} maxLength={120} autoComplete="off" value={v.city} onChange={e => setV({ ...v, city: e.target.value })} disabled={busy} /></Field>}
            {missing.address && <Field label="Area / address" htmlFor="ri-address"><input id="ri-address" className={tcInput} maxLength={500} autoComplete="off" value={v.address} onChange={e => setV({ ...v, address: e.target.value })} disabled={busy} /></Field>}
            {missing.instagram && <Field label="Instagram" htmlFor="ri-instagram"><input id="ri-instagram" className={tcInput} maxLength={500} autoComplete="off" placeholder="@business" value={v.instagram} onChange={e => setV({ ...v, instagram: e.target.value })} disabled={busy} /></Field>}
          </div>
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
          <button type="button" className={tcBtn.secondary} onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save details'}</button>
        </div>
      )}
      {saved && !error && <p role="status" className="text-xs text-emerald-700">Saved.</p>}
    </div>
  );
};

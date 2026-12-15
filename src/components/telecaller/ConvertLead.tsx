import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightCircle, FilePlus2 } from 'lucide-react';
import type { BaAssignee, TelecallerHandoverDetail, TelecallerHandoverDetailsResult, TelecallerLead } from '../../../shared/contracts';
import { telecallerHandoverDetailsSchema } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { Dialog, ErrorBanner, Field } from '../team-member/pipeline/shared';
import { tcBtn, tcInput } from './ui';

/**
 * The Telecaller's hand-over: a qualified lead (call status Interested) becomes a contact for a Business Associate of the department.
 * A lead converts once (the database refuses a second time); without a choice the Business Associate with the fewest open contacts gets it.
 * Once handed over (by Convert, or automatically for a linked Telecaller), "Client details" adds the website, Instagram link and
 * requirements the Business Associate's research needs (20270425000100).
 */
export const ConvertLead: React.FC<{ lead: TelecallerLead; onDone: () => void }> = ({ lead, onDone }) => {
  const [open, setOpen] = useState(false);
  if (lead.converted) {
    return (
      <>
        <span className="inline-flex px-2.5 py-1 rounded-full text-xs font-bold whitespace-nowrap bg-emerald-50 text-emerald-700" title={`Handed over to ${lead.converted.businessAssociate || 'a Business Associate'}`}>In Appointo</span>
        <button type="button" className={tcBtn.row} onClick={() => setOpen(true)} aria-label={`Add client details for ${lead.name}`} title="Send the website, Instagram link and requirements to the Business Associate">
          <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" /> Client details
        </button>
        {open && <HandoverDetailsDialog lead={lead} onClose={() => setOpen(false)} />}
      </>
    );
  }
  const qualified = lead.callStatus === 'INTERESTED';
  return (
    <>
      <button
        type="button"
        className={tcBtn.row}
        disabled={!qualified}
        title={qualified ? 'Hand this qualified lead over to a Business Associate' : 'Set the call status to Interested first'}
        onClick={() => setOpen(true)}
        aria-label={`Convert ${lead.name} to a contact`}
      >
        <ArrowRightCircle className="w-3.5 h-3.5" aria-hidden="true" /> Convert
      </button>
      {open && <ConvertDialog lead={lead} onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </>
  );
};

type Details = { website: string; instagram: string; requirements: string };
const NO_DETAILS: Details = { website: '', instagram: '', requirements: '' };
const DETAIL_WORDS: Record<TelecallerHandoverDetail, string> = { website: 'the website', instagram: 'the Instagram link', requirements: 'the requirements' };
const hasDetails = (d: Details) => !!(d.website.trim() || d.instagram.trim() || d.requirements.trim());

/** Checks the three fields the way the API does; returns the errors by field, or the cleaned body. */
const checkDetails = (d: Details) => {
  const parsed = telecallerHandoverDetailsSchema.safeParse(d);
  if (parsed.success) return { body: parsed.data, errors: {} as Record<string, string> };
  const errors: Record<string, string> = {};
  for (const i of parsed.error.issues) errors[String(i.path[0] ?? 'form')] ??= i.message;
  return { body: null, errors };
};

/** What the database answered, in words: what went to the Business Associate and what they already had. */
const resultText = (r: TelecallerHandoverDetailsResult) => {
  const list = (xs: TelecallerHandoverDetail[]) => xs.map(x => DETAIL_WORDS[x]).join(', ');
  const parts: string[] = [];
  if (r.saved.length) parts.push(`Sent ${list(r.saved)} to the Business Associate.`);
  if (r.kept.length) parts.push(`The Business Associate already has a different ${list(r.kept).replace(/^the /, '')}; theirs was kept.`);
  return parts.join(' ') || 'The Business Associate already has these details.';
};

const DetailFields: React.FC<{ value: Details; onChange: (d: Details) => void; errors: Record<string, string>; idPrefix: string }> = ({ value, onChange, errors, idPrefix }) => (
  <>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <Field label="Website (optional)" htmlFor={`${idPrefix}-website`} error={errors.website}>
        <input id={`${idPrefix}-website`} className={tcInput} type="url" inputMode="url" maxLength={2000} autoComplete="off" placeholder="example.com" value={value.website} onChange={e => onChange({ ...value, website: e.target.value })} />
      </Field>
      <Field label="Instagram (optional)" htmlFor={`${idPrefix}-instagram`} error={errors.instagram}>
        <input id={`${idPrefix}-instagram`} className={tcInput} maxLength={500} autoComplete="off" placeholder="@business or instagram.com/business" value={value.instagram} onChange={e => onChange({ ...value, instagram: e.target.value })} />
      </Field>
    </div>
    <Field label="What the client needs (optional)" htmlFor={`${idPrefix}-requirements`} error={errors.requirements}>
      <textarea id={`${idPrefix}-requirements`} className={`${tcInput} min-h-[72px]`} maxLength={5000} value={value.requirements} onChange={e => onChange({ ...value, requirements: e.target.value })} placeholder="The client's requirements, as they said them" />
    </Field>
  </>
);

const ConvertDialog: React.FC<{ lead: TelecallerLead; onClose: () => void; onDone: () => void }> = ({ lead, onClose, onDone }) => {
  const [assignees, setAssignees] = useState<BaAssignee[] | null>(null);
  const [assigneeId, setAssigneeId] = useState('');
  const [note, setNote] = useState('');
  const [details, setDetails] = useState<Details>(NO_DETAILS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the lead was handed over but the details were not saved: the Telecaller reads why, then closes
  const [convertedOnly, setConvertedOnly] = useState<string | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    businessAssociateApi.assignees().then(setAssignees, err => (setError(errorMessage(err)), setAssignees([])));
  }, []);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current) return; // a double click must not convert the lead twice
    const checked = hasDetails(details) ? checkDetails(details) : { body: null, errors: {} };
    setErrors(checked.errors);
    if (Object.keys(checked.errors).length > 0) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await businessAssociateApi.convertLead(lead.id, { assigneeId: assigneeId || null, note: note.trim() || null });
    } catch (err) {
      setError(errorMessage(err));
      busy.current = false;
      setSaving(false);
      return;
    }
    if (checked.body) {
      try {
        await businessAssociateApi.handoverDetails(lead.id, checked.body);
      } catch (err) {
        setConvertedOnly(`${lead.name} was handed over, but the website, Instagram link and requirements were not saved: ${errorMessage(err)} Add them later with "Client details".`);
        setSaving(false);
        return;
      }
    }
    onDone();
  };
  if (convertedOnly) {
    return (
      <Dialog title={`Convert ${lead.name} to a contact`} onClose={onDone}>
        <ErrorBanner message={convertedOnly} />
        <div className="flex justify-end"><button type="button" className={tcBtn.primary} onClick={onDone}>Close</button></div>
      </Dialog>
    );
  }
  return (
    <Dialog title={`Convert ${lead.name} to a contact`} description="The Business Associate will find this client in their Tasks, with your notes." onClose={onClose} persistent>
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Hand over to" htmlFor="cv-assignee">
          <select id="cv-assignee" className={tcInput} value={assigneeId} onChange={e => setAssigneeId(e.target.value)} disabled={assignees === null}>
            <option value="">Assign automatically (fewest open contacts)</option>
            {(assignees ?? []).map(a => <option key={a.id} value={a.id}>{a.name} · {a.openContacts} open</option>)}
          </select>
        </Field>
        {assignees && assignees.length === 0 && !error && <p className="text-xs text-amber-700">Your department has no Business Associate yet. Ask your Department Head to add one.</p>}
        <Field label="Note for the Business Associate (optional)" htmlFor="cv-note">
          <textarea id="cv-note" className={`${tcInput} min-h-[84px]`} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} placeholder="What did the client say? What do they need?" />
        </Field>
        <p className="text-xs text-slate-500">For the Business Associate's research:</p>
        <DetailFields value={details} onChange={setDetails} errors={errors} idPrefix="cv" />
        {errors.form && <p className="text-[11px] text-rose-600">{errors.form}</p>}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={tcBtn.secondary} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={tcBtn.primary} disabled={saving || (assignees?.length ?? 0) === 0}>{saving ? 'Converting…' : 'Convert to contact'}</button>
        </div>
      </form>
    </Dialog>
  );
};

/** After the hand-over: send the website, Instagram link and requirements to the Business Associate. What they already wrote stays. */
const HandoverDetailsDialog: React.FC<{ lead: TelecallerLead; onClose: () => void }> = ({ lead, onClose }) => {
  const [details, setDetails] = useState<Details>(NO_DETAILS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const busy = useRef(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current) return; // a retry sends the same details; the database adds no second copy
    const checked = checkDetails(details);
    setErrors(checked.errors);
    if (!checked.body) return;
    busy.current = true; setSaving(true); setError(null);
    try {
      setDone(resultText(await businessAssociateApi.handoverDetails(lead.id, checked.body)));
    } catch (err) { setError(errorMessage(err)); }
    busy.current = false; setSaving(false);
  };
  const ba = lead.converted?.businessAssociate;
  return (
    <Dialog title={`Client details · ${lead.name}`} description={`For ${ba || 'the Business Associate'}'s business research${lead.company ? ` on ${lead.company}` : ''}.`} onClose={onClose} persistent={!done}>
      {done ? (
        <>
          <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{done}</div>
          <div className="flex justify-end"><button type="button" className={tcBtn.primary} onClick={onClose}>Close</button></div>
        </>
      ) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <DetailFields value={details} onChange={setDetails} errors={errors} idPrefix="hd" />
          {errors.form && <p className="text-[11px] text-rose-600">{errors.form}</p>}
          {error && <ErrorBanner message={error} />}
          <div className="flex justify-end gap-2">
            <button type="button" className={tcBtn.secondary} onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className={tcBtn.primary} disabled={saving}>{saving ? 'Sending…' : 'Send to Business Associate'}</button>
          </div>
        </form>
      )}
    </Dialog>
  );
};

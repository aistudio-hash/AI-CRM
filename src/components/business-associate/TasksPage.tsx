import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, CalendarPlus, Columns3, Download, Eye, FilePlus2, FileSignature, Globe, List, Microscope, Phone, PhoneCall, Search, Sparkles } from 'lucide-react';
import {
  BA_CONTACT_CHANNELS, BA_LEAD_FILTERS, BA_STAGES, BA_STAGE_LABELS,
  type BaContactChannel, type BaContactDetail, type BaContactList, type BaContactRow, type BaLeadFilter, type BaStage
} from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { Avatar, Dialog, ErrorBanner, Field, Pager, Spinner, useDebounced } from '../team-member/pipeline/shared';
import { Card, CardHead, Tabs } from '../tasks/head/headParts';
import { CallStatusBadge, EmptyState, StatCard, TemperatureBadge, dateText, dateTimeText, tcBtn, tcInput, tcSelect } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';
import { BA_CHANGED, DocBadge, StageBadge, inr, notifyBaChanged, openFile } from './ui';
import { Paged } from '../common/Paged';

const FILTER_LABELS: Record<BaLeadFilter, string> = {
  ALL: 'All assigned', HOT: 'Hot', MEDIOCRE: 'Mediocre', COLD: 'Cold', NEW: 'Newly assigned', CONTACT_PENDING: 'Contact pending',
  RESEARCH_PENDING: 'Research pending', RESEARCH_DONE: 'Research completed', DEMO_SCHEDULED: 'Demo scheduled', FOLLOW_UP: 'Follow-up required', CONVERTED: 'Converted'
};
const CHANNEL_LABELS: Record<BaContactChannel, string> = { CALL: 'Phone call', WHATSAPP: 'WhatsApp', EMAIL: 'E-mail', MEETING: 'Meeting', OTHER: 'Other' };
// Kanban columns: the pipeline stages in order (empty legacy stages are hidden), then Converted, which is a fact from Accounts, not a stage.
const KANBAN_ALWAYS: BaStage[] = ['NEW', 'CONTACTED', 'DEMO_SCHEDULED', 'FOLLOW_UP_PENDING', 'QUOTATION_SENT', 'NEGOTIATION'];
const isFilter = (v: string | undefined): v is BaLeadFilter => !!v && (BA_LEAD_FILTERS as readonly string[]).includes(v);

/** Lead Pipeline: the contacts Telecallers handed over to this Business Associate, and the client view where the whole workflow starts. */
export const TasksPage: React.FC<{ go: BaNavigate; initialContactId?: string; initialStage?: string; initialFilter?: string }> = ({ go, initialContactId, initialStage, initialFilter }) => {
  const [contactId, setContactId] = useState<string | null>(initialContactId ?? null);
  if (contactId) return <ContactDetail id={contactId} go={go} onBack={() => setContactId(null)} />;
  return <ContactList go={go} initialStage={initialStage} initialFilter={initialFilter} onOpen={setContactId} />;
};

const researchText = (c: BaContactRow) => (c.researchedAt ? `Done ${dateText(c.researchedAt)}` : 'Pending');
const demoText = (c: BaContactRow) =>
  c.nextDemo ? dateTimeText(c.nextDemo.startsAt) : c.lastDemo ? c.lastDemo.status.charAt(0) + c.lastDemo.status.slice(1).toLowerCase() : 'None';

const ContactList: React.FC<{ go: BaNavigate; initialStage?: string; initialFilter?: string; onOpen: (id: string) => void }> = ({ go, initialStage, initialFilter, onOpen }) => {
  const [stage, setStage] = useState<'' | BaStage>((BA_STAGES as readonly string[]).includes(initialStage || '') ? (initialStage as BaStage) : '');
  const [filter, setFilter] = useState<BaLeadFilter>(isFilter(initialFilter) ? initialFilter : 'ALL');
  const [view, setView] = useState<'table' | 'kanban'>('table');
  const [search, setSearch] = useState('');
  const query = useDebounced(search.trim(), 300);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<BaContactList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [logFor, setLogFor] = useState<BaContactRow | null>(null);
  const seq = useRef(0);

  const load = useCallback(() => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    // shortcut: the Kanban shows the newest 100 leads of the filter (the API's page limit); add per-column paging if a BA ever holds more.
    const kanban = view === 'kanban';
    businessAssociateApi.contacts({ search: query || undefined, stage: stage || undefined, filter: filter === 'ALL' ? undefined : filter, page: kanban ? 1 : page, pageSize: kanban ? 100 : pageSize }).then(
      d => mine === seq.current && (setData(d), setLoading(false)),
      err => mine === seq.current && (setError(errorMessage(err)), setLoading(false))
    );
  }, [query, stage, filter, page, pageSize, view]);
  useEffect(load, [load]);
  useEffect(() => setPage(1), [query, stage, filter, pageSize]);
  useEffect(() => {
    window.addEventListener(BA_CHANGED, load);
    return () => window.removeEventListener(BA_CHANGED, load);
  }, [load]);

  const fc = data?.filterCounts ?? {};
  const n = (f: BaLeadFilter) => fc[f] ?? 0;
  const rows = data?.items ?? [];
  const filtered = !!(query || stage || filter !== 'ALL');
  // the table keeps the buttons on one line (wrapped, they stacked and made every row ~230px tall); cards and the phone list wrap
  const actions = (c: BaContactRow, oneLine = false) => (
    <div className={`flex gap-1.5 ${oneLine ? 'flex-nowrap whitespace-nowrap' : 'flex-wrap'}`} onClick={e => e.stopPropagation()}>
      <button type="button" className={tcBtn.row} onClick={() => onOpen(c.id)} aria-label={`Open ${c.name}`}><Eye className="w-3.5 h-3.5" aria-hidden="true" /> Open</button>
      {!c.converted && <button type="button" className={tcBtn.row} onClick={() => setLogFor(c)} aria-label={`Log contact with ${c.name}`}><PhoneCall className="w-3.5 h-3.5" aria-hidden="true" /> Log contact</button>}
      {!c.converted && <button type="button" className={tcBtn.row} onClick={() => go('demos', { contactId: c.id, newDemo: true })} aria-label={`Schedule a demo for ${c.name}`}><CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" /> Demo</button>}
      <button type="button" className={tcBtn.row} onClick={() => go('research', { contactId: c.id })} aria-label={`Business research for ${c.name}`}><Sparkles className="w-3.5 h-3.5" aria-hidden="true" /> Research</button>
      <button type="button" className={tcBtn.row} onClick={() => go('quotation', { contactId: c.id })} aria-label={`Quotation for ${c.name}`}><FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" /> Quotation</button>
    </div>
  );

  const openRows = rows.filter(r => !r.converted);
  const columns = [
    ...BA_STAGES.filter(s => KANBAN_ALWAYS.includes(s) || openRows.some(r => r.stage === s)).map(s => ({ id: s as string, label: BA_STAGE_LABELS[s], items: openRows.filter(r => r.stage === s) })),
    { id: 'CONVERTED', label: 'Converted', items: rows.filter(r => r.converted) }
  ];

  return (
    <div className="space-y-5">
      <PageTitle title="Lead Pipeline" subtitle="Leads your Telecallers qualified and handed over to you. One record per client, shared with the Telecaller." />
      {error && <ErrorBanner message={error} onRetry={load} />}
      <section aria-label="Summary" className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <StatCard label="Total Assigned" value={n('ALL')} tone="blue" onClick={() => { setFilter('ALL'); setStage(''); }} />
        <StatCard label="Hot" value={n('HOT')} tone="red" onClick={() => setFilter('HOT')} />
        <StatCard label="Mediocre" value={n('MEDIOCRE')} tone="amber" onClick={() => setFilter('MEDIOCRE')} />
        <StatCard label="Cold" value={n('COLD')} tone="blue" onClick={() => setFilter('COLD')} />
        <StatCard label="Contact Pending" value={n('CONTACT_PENDING')} tone="amber" onClick={() => setFilter('CONTACT_PENDING')} />
        <StatCard label="Follow-up Required" value={n('FOLLOW_UP')} tone="red" onClick={() => setFilter('FOLLOW_UP')} />
      </section>

      <Card className="overflow-hidden">
        <div className="p-4 flex flex-col gap-3 border-b border-slate-100">
          <Tabs label="Filter" value={filter} onChange={v => setFilter(v as BaLeadFilter)} options={BA_LEAD_FILTERS.map(f => ({ id: f, label: FILTER_LABELS[f], count: n(f) }))} />
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative max-w-md flex-1 min-w-[220px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input className={`${tcInput} pl-9`} value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, company, phone, email or source" aria-label="Search assigned leads" />
            </div>
            {stage && (
              <button type="button" className={tcBtn.row} onClick={() => setStage('')} aria-label="Clear the stage filter">Stage: {BA_STAGE_LABELS[stage]} ×</button>
            )}
            <div className="ml-auto inline-flex rounded-xl border border-slate-200 p-0.5" role="group" aria-label="View">
              {(['table', 'kanban'] as const).map(v => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm font-semibold ${view === v ? 'bg-blue-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}>
                  {v === 'table' ? <List className="w-4 h-4" aria-hidden="true" /> : <Columns3 className="w-4 h-4" aria-hidden="true" />}{v === 'table' ? 'Table' : 'Kanban'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading && !data ? (
          <Spinner label="Loading assigned leads…" />
        ) : rows.length === 0 ? (
          <EmptyState title={filtered ? 'No leads match' : 'No leads have been handed over to you yet'}>
            {filtered ? 'Try another filter or clear the search.' : 'When a Telecaller qualifies a lead and hands it over, the client appears here.'}
          </EmptyState>
        ) : view === 'kanban' ? (
          <div className="overflow-x-auto p-4" aria-busy={loading}>
            <div className="flex gap-3 min-w-max">
              {columns.map(col => (
                <section key={col.id} aria-label={`${col.label}: ${col.items.length}`} className="w-64 shrink-0 rounded-xl bg-slate-50 border border-slate-200">
                  <h3 className="px-3 py-2 text-xs font-bold text-slate-600 flex justify-between"><span>{col.label}</span><span>{col.items.length}</span></h3>
                  <ul className="px-2 pb-2 space-y-2">
                    {col.items.map(c => (
                      <li key={c.id}>
                        <button type="button" onClick={() => onOpen(c.id)} className="w-full text-left rounded-lg bg-white border border-slate-200 p-3 hover:border-blue-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30">
                          <div className="font-semibold text-sm text-slate-900 truncate">{c.company || c.name}</div>
                          <div className="text-xs text-slate-500 truncate">{c.company ? c.name : c.phone || ''}</div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5"><TemperatureBadge value={c.leadTemperature} /><span className="text-[11px] text-slate-500">Research: {researchText(c)}</span></div>
                          {c.nextDemo && <div className="mt-1 text-[11px] text-violet-700">Demo {dateTimeText(c.nextDemo.startsAt)}</div>}
                        </button>
                      </li>
                    ))}
                    {col.items.length === 0 && <li className="px-2 py-3 text-xs text-slate-400">None</li>}
                  </ul>
                </section>
              ))}
            </div>
            {data && data.total > rows.length && <p className="mt-3 text-xs text-slate-500">Showing the newest {rows.length} of {data.total}. Use a filter or the table to see the rest.</p>}
          </div>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm min-w-[1500px]" aria-busy={loading}>
                <thead>
                  <tr className="text-left text-[11px] text-slate-500 bg-slate-50/60">
                    {['Business', 'Contact', 'Category', 'Location', 'Temperature', 'Stage', 'Telecaller', 'Assigned', 'Last contacted', 'Research', 'Follow-up', 'Demo', 'Actions'].map(h => (
                      <th key={h} scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map(c => (
                    <tr key={c.id} className="hover:bg-slate-50/60 cursor-pointer" onClick={() => onOpen(c.id)}>
                      <td className="px-4 py-3"><div className="flex items-center gap-3"><Avatar name={c.company || c.name} /><span className="font-semibold text-slate-900 text-[13px] whitespace-nowrap">{c.company || '-'}</span></div></td>
                      <td className="px-4 py-3">
                        <div className="text-slate-900 whitespace-nowrap">{c.name}</div>
                        <div className="text-xs whitespace-nowrap">
                          {c.phone ? <a href={`tel:${c.phone}`} onClick={e => e.stopPropagation()} className="text-blue-600 hover:underline">{c.phone}</a> : null}
                          {c.email ? <span className="text-slate-500"> · {c.email}</span> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{c.category || '-'}</td>
                      <td className="px-4 py-3 text-slate-600 max-w-[180px]"><span className="block truncate" title={c.location || undefined}>{c.location || '-'}</span></td>
                      <td className="px-4 py-3"><TemperatureBadge value={c.leadTemperature} /></td>
                      <td className="px-4 py-3">{c.converted ? <span className="text-emerald-700 text-xs font-bold">Converted</span> : <StageBadge stage={c.stage} />}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{c.telecaller || '-'}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{dateText(c.assignedAt)}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{c.lastContactedAt ? dateText(c.lastContactedAt) : <span className="text-amber-700">Not yet</span>}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{researchText(c)}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{dateText(c.nextFollowUp)}</td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{demoText(c)}</td>
                      <td className="px-4 py-3">{actions(c, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="md:hidden divide-y divide-slate-100">
              {rows.map(c => (
                <li key={c.id} className="p-4 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><div className="font-semibold text-slate-900">{c.company || c.name}</div><div className="text-xs text-slate-500">{c.company ? c.name : 'No company'}</div></div>
                    {c.converted ? <span className="text-emerald-700 text-xs font-bold">Converted</span> : <StageBadge stage={c.stage} />}
                  </div>
                  <div className="flex flex-wrap items-center gap-2"><TemperatureBadge value={c.leadTemperature} /><span className="text-xs text-slate-500">Research: {researchText(c)}</span></div>
                  <div className="text-xs text-slate-500">
                    From {c.telecaller || 'a Telecaller'} · Assigned {dateText(c.assignedAt)} · Last contacted {c.lastContactedAt ? dateText(c.lastContactedAt) : 'not yet'}
                    {c.nextFollowUp ? ` · Follow-up ${dateText(c.nextFollowUp)}` : ''}
                  </div>
                  {actions(c)}
                </li>
              ))}
            </ul>
            {data && <Pager page={page} pageSize={pageSize} total={data.total} noun="leads" onPage={setPage} onPageSize={setPageSize} />}
          </>
        )}
      </Card>
      {logFor && <LogContactDialog contact={logFor} onClose={() => setLogFor(null)} onDone={() => { setLogFor(null); notifyBaChanged(); }} />}
    </div>
  );
};

/** "Log contact": how the BA reached the client. Sets the last-contacted date; a new lead moves to Contacted. */
export const LogContactDialog: React.FC<{ contact: { id: string; name: string }; onClose: () => void; onDone: (d: BaContactDetail) => void }> = ({ contact, onClose, onDone }) => {
  const [channel, setChannel] = useState<BaContactChannel>('CALL');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onDone(await businessAssociateApi.logContact(contact.id, channel, note.trim() || undefined));
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };
  return (
    <Dialog title={`Log contact with ${contact.name}`} description="Record that you reached the client. The last-contacted date is set to now." onClose={onClose}>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); void save(); }}>
        {error && <ErrorBanner message={error} />}
        <Field label="How" htmlFor="ba-log-channel">
          <select id="ba-log-channel" className={`${tcSelect} w-full`} value={channel} onChange={e => setChannel(e.target.value as BaContactChannel)}>
            {BA_CONTACT_CHANNELS.map(ch => <option key={ch} value={ch}>{CHANNEL_LABELS[ch]}</option>)}
          </select>
        </Field>
        <Field label="Note (optional)" htmlFor="ba-log-note">
          <textarea id="ba-log-note" className={`${tcInput} min-h-[90px]`} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} placeholder="What was discussed, what happens next" />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" className={tcBtn.secondary} onClick={onClose}>Cancel</button>
          <button type="submit" className={tcBtn.primary} disabled={saving}>{saving ? 'Saving…' : 'Log contact'}</button>
        </div>
      </form>
    </Dialog>
  );
};

const Section: React.FC<{ title: string; actions?: React.ReactNode; children: React.ReactNode }> = ({ title, actions, children }) => (
  <Card>
    <CardHead title={title} right={actions} />
    <div className="px-5 pb-5">{children}</div>
  </Card>
);
const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div><dt className="text-xs font-medium text-slate-500">{label}</dt><dd className="text-sm text-slate-800 break-words">{children || '-'}</dd></div>
);

/** One client: details, requirements, notes and every document, with a way into each next step. */
const ContactDetail: React.FC<{ id: string; go: BaNavigate; onBack: () => void }> = ({ id, go, onBack }) => {
  const [c, setC] = useState<BaContactDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [requirements, setRequirements] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [logging, setLogging] = useState(false);

  const apply = (d: BaContactDetail) => { setC(d); setRequirements(d.requirements || ''); setFollowUp(d.nextFollowUp || ''); };
  const load = useCallback(() => {
    setError(null);
    businessAssociateApi.contact(id).then(apply, err => setError(errorMessage(err)));
  }, [id]);
  useEffect(load, [load]);
  const say = (m: string) => { setNotice(m); setTimeout(() => setNotice(null), 4000); };
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setSaving(true);
    setError(null);
    try { await fn(); say(done); notifyBaChanged(); load(); } catch (err) { setError(errorMessage(err)); } finally { setSaving(false); }
  };
  const download = async (get: () => Promise<{ url: string }>) => { const m = await openFile(get); if (m) setError(m); };

  if (!c) return <div className="space-y-4"><button type="button" className={tcBtn.secondary} onClick={onBack}><ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to Lead Pipeline</button>{error ? <ErrorBanner message={error} onRetry={load} /> : <Spinner label="Loading the contact…" />}</div>;

  return (
    <div className="space-y-5">
      <button type="button" className={tcBtn.secondary} onClick={onBack}><ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back to Lead Pipeline</button>
      <PageTitle
        title={c.name}
        subtitle={[c.company, c.leadSource && `Source: ${c.leadSource}`, c.telecaller && `Handed over by ${c.telecaller}`].filter(Boolean).join(' · ')}
        actions={
          <>
            <button type="button" className={tcBtn.primary} onClick={() => go('research', { contactId: c.id })}><Microscope className="w-4 h-4" aria-hidden="true" /> Business research</button>
            {!c.converted && <button type="button" className={tcBtn.secondary} onClick={() => setLogging(true)}><PhoneCall className="w-4 h-4" aria-hidden="true" /> Log contact</button>}
            <button type="button" className={tcBtn.secondary} onClick={() => go('demos', { contactId: c.id, newDemo: true })}><CalendarPlus className="w-4 h-4" aria-hidden="true" /> Schedule demo</button>
            <button type="button" className={tcBtn.secondary} onClick={() => go('quotation', { contactId: c.id })}><FilePlus2 className="w-4 h-4" aria-hidden="true" /> Quotation</button>
            <button type="button" className={tcBtn.secondary} onClick={() => go('digital-profile', { contactId: c.id })}><Globe className="w-4 h-4" aria-hidden="true" /> Digital profile</button>
            <button type="button" className={tcBtn.secondary} onClick={() => go('scope', { contactId: c.id })}><FileSignature className="w-4 h-4" aria-hidden="true" /> Scope of Project</button>
          </>
        }
      />
      {error && <ErrorBanner message={error} onRetry={load} />}
      {logging && <LogContactDialog contact={c} onClose={() => setLogging(false)} onDone={d => { setLogging(false); apply(d); say('Contact logged.'); notifyBaChanged(); }} />}
      {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{notice}</div>}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 space-y-5">
          <Section title="Client information">
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3">
              <Fact label="Phone">{c.phone ? <a href={`tel:${c.phone}`} className="text-blue-600 inline-flex items-center gap-1"><Phone className="w-3.5 h-3.5" aria-hidden="true" />{c.phone}</a> : null}</Fact>
              <Fact label="Email">{c.email}</Fact>
              <Fact label="Business address">{c.address}</Fact>
              <Fact label="Interested services">{c.services.map(s => s.name).join(', ')}</Fact>
              <Fact label="Lead temperature"><TemperatureBadge value={c.leadTemperature} /></Fact>
              <Fact label="Call status"><CallStatusBadge status={c.callStatus} /></Fact>
              <Fact label="Assigned">{`${dateText(c.assignedAt)} to ${c.businessAssociate || 'you'}`}</Fact>
              <Fact label="Telecaller">{c.telecaller}</Fact>
              <Fact label="Last contacted">{c.lastContactedAt ? dateTimeText(c.lastContactedAt) : 'Not yet'}</Fact>
              <Fact label="Business research"><button type="button" className="text-blue-600 hover:underline font-medium" onClick={() => go('research', { contactId: c.id })}>{c.researchedAt ? `Done ${dateText(c.researchedAt)}: open` : 'Not yet: start research'}</button></Fact>
              <div className="sm:col-span-2"><Fact label="Hand-over note">{c.handoverNote}</Fact></div>
              <div className="sm:col-span-2"><Fact label="Lead notes">{c.notes}</Fact></div>
            </dl>
          </Section>

          <Section title="Business requirements">
            <div className="space-y-3">
              <Field label="What the client needs" htmlFor="ba-req">
                <textarea id="ba-req" className={`${tcInput} min-h-[120px]`} maxLength={5000} value={requirements} onChange={e => setRequirements(e.target.value)} placeholder="Describe the client's business, what they want to achieve and which services they need." />
              </Field>
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Next follow-up" htmlFor="ba-follow"><input id="ba-follow" type="date" className={tcInput} value={followUp} onChange={e => setFollowUp(e.target.value)} /></Field>
                <button type="button" className={tcBtn.primary} disabled={saving} onClick={() => void run(() => businessAssociateApi.updateContact(c.id, { requirements: requirements.trim() || null, nextFollowUp: followUp || null }), 'Saved.')}>{saving ? 'Saving…' : 'Save'}</button>
              </div>
              <p className="text-xs text-slate-500">The business profile (industry, goals, current tools…) is kept in <button type="button" className="text-blue-600 underline" onClick={() => go('scope', { contactId: c.id })}>Scope of Project</button>; quotations and the scope read the same facts.</p>
            </div>
          </Section>

          <Section title="Communication notes">
            <form className="flex flex-col sm:flex-row gap-2 mb-4" onSubmit={e => { e.preventDefault(); if (note.trim()) void run(() => businessAssociateApi.addNote(c.id, note.trim()).then(() => setNote('')), 'Note added.'); }}>
              <input className={tcInput} value={note} onChange={e => setNote(e.target.value)} maxLength={2000} placeholder="Add a note about a call or meeting" aria-label="New note" />
              <button type="submit" className={tcBtn.primary} disabled={saving || !note.trim()}>Add note</button>
            </form>
            {c.events.length === 0 ? <p className="text-sm text-slate-500">No history yet.</p> : (
              <Paged items={c.events} noun="entries">{rows => (
              <ul className="space-y-2.5">
                {rows.map(e => (
                  <li key={e.id} className="text-sm"><span className="text-slate-800">{e.note}</span><div className="text-xs text-slate-400">{e.by || 'System'} · {dateTimeText(e.at)} · {e.kind.toLowerCase()}</div></li>
                ))}
              </ul>
              )}</Paged>
            )}
          </Section>
        </div>

        <div className="space-y-5">
          <Section title="Current progress">
            <div className="space-y-3">
              <StageBadge stage={c.stage} />
              <Field label="Change stage" htmlFor="ba-stage">
                <select id="ba-stage" className={`${tcSelect} w-full`} value={c.stage} disabled={saving} onChange={e => void run(() => businessAssociateApi.updateContact(c.id, { stage: e.target.value }), 'Stage updated.')}>
                  {BA_STAGES.map(s => <option key={s} value={s}>{BA_STAGE_LABELS[s]}</option>)}
                </select>
              </Field>
              <p className="text-xs text-slate-500">The stage moves by itself as you log contact, draft a quotation, book and complete a demo and finalise the scope. Stages that state a fact (demo scheduled or completed, quotation sent, conversion submitted) need that fact first. A client becomes Converted only when Accounts confirms the payment.</p>
            </div>
          </Section>

          <Section title="Quotations" actions={<button type="button" className={tcBtn.link} onClick={() => go('quotation', { contactId: c.id })}>New / open</button>}>
            {c.quotations.length === 0 ? <p className="text-sm text-slate-500">No quotation yet.</p> : (
              <ul className="space-y-3">
                {c.quotations.map(q => (
                  <li key={q.id} className="text-sm flex items-start justify-between gap-2">
                    <div><button type="button" className="font-semibold text-slate-900 hover:text-blue-700 text-left" onClick={() => go('quotation', { contactId: c.id, quotationId: q.id })}>{q.number} · r{q.revision}</button>
                      <div className="text-xs text-slate-500">{inr(q.total)} · {dateText(q.updatedAt)}</div><DocBadge status={q.status} aiGenerated={q.aiGenerated} reviewed={q.reviewed} /></div>
                    {q.hasPdf && <button type="button" className={tcBtn.link} aria-label={`Download ${q.number}`} onClick={() => void download(() => businessAssociateApi.quotationFile(q.id, 'download'))}><Download className="w-3.5 h-3.5 inline" aria-hidden="true" /> PDF</button>}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Demos" actions={<button type="button" className={tcBtn.link} onClick={() => go('demos', { contactId: c.id, newDemo: true })}>Schedule</button>}>
            {c.demos.length === 0 ? <p className="text-sm text-slate-500">No demo yet.</p> : (
              <ul className="space-y-2.5">
                {c.demos.map(d => (<li key={d.id} className="text-sm"><div className="font-semibold text-slate-900">{d.title}</div><div className="text-xs text-slate-500">{dateTimeText(d.startsAt)} · {d.mode === 'ONLINE' ? 'Online' : 'In person'} · {d.status.toLowerCase()}</div></li>))}
              </ul>
            )}
          </Section>

          <Section title="Scope of Project" actions={<button type="button" className={tcBtn.link} onClick={() => go('scope', { contactId: c.id })}>Open</button>}>
            {c.scopes.length === 0 ? <p className="text-sm text-slate-500">No scope document yet.</p> : (
              <ul className="space-y-3">
                {c.scopes.map(s => (
                  <li key={s.id} className="text-sm flex items-start justify-between gap-2">
                    <div><button type="button" className="font-semibold text-slate-900 hover:text-blue-700 text-left" onClick={() => go('scope', { contactId: c.id, scopeId: s.id })}>Version {s.version}</button>
                      <div className="text-xs text-slate-500">{dateText(s.updatedAt)}</div><DocBadge status={s.status} aiGenerated={s.aiGenerated} reviewed={s.reviewed} /></div>
                    {s.hasPdf && <button type="button" className={tcBtn.link} aria-label={`Download scope version ${s.version}`} onClick={() => void download(() => businessAssociateApi.scopeFile(s.id, 'download'))}><Download className="w-3.5 h-3.5 inline" aria-hidden="true" /> PDF</button>}
                  </li>
                ))}
              </ul>
            )}
          </Section>

        </div>
      </div>
    </div>
  );
};

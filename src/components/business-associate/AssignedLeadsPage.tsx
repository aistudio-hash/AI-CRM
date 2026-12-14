import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search } from 'lucide-react';
import {
  APPOINTO_STATUSES, APPOINTO_STATUS_LABEL, BA_SETTABLE_DEMO_STATUSES, DEMO_WORKFLOW_LABEL, DEMO_WORKFLOW_STATUSES, LEAD_TEMPERATURES, QUALIFICATION_LABEL,
  type AppointoStatus, type BaAssignedLead, type BaAssignedLeadList, type BaDashboardMetrics, type BaDemo, type DemoWorkflowStatus
} from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { businessAssociateApi, demoPipelineApi } from '../../lib/api/endpoints';
import { FEED_PAGE_SIZE } from '../../lib/paging';
import { useLiveReload } from '../../lib/useLiveReload';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { Avatar, Dialog, ErrorBanner, Field, Pager, Spinner, useDebounced } from '../team-member/pipeline/shared';
import { EmptyState, tcBtn, tcInput, tcSelect } from '../telecaller/ui';
import { RequestSourceBadge, RequestSourceDetails, RequestSourceSelect, type RequestSourceFilter } from '../demo-pipeline/DemoRequestSource';
import type { BaNavigate } from './BusinessAssociateDashboard';
import { DemoMessages } from '../demo-pipeline/DemoWhatsApp';
import { DemoMeetLink, useMeetLinkFollowUp, useMyGoogleCalendar, waitsForMeetLink } from '../demo-pipeline/DemoMeetLink';
import { DemoForm, FinishDialog } from './DemoSchedulePage';
import { BaMetricCards, DemoWorkflowBadge, QualificationBadge, clockText, dayText, stampText } from './SyncParts';
import { BA_CHANGED, notifyBaChanged } from './ui';

const live = (l: BaAssignedLead) => l.demo?.status === 'SCHEDULED' || l.demo?.status === 'RESCHEDULED';
/** A demo can be completed (or its client marked absent) only once its start time has passed: the database refuses earlier. */
const started = (l: BaAssignedLead) => !!l.demo && new Date(l.demo.startsAt).getTime() <= Date.now();
/**
 * The Business Associate's demo status choices (owner's decision, Dec 2026): Demo Ready (the Telecaller's "Demo required"), Demo Scheduled
 * and Demo Done (a completed demo). Rescheduling and cancelling stay actions of their own; other statuses still show on a lead's badge.
 */
const BA_DEMO_FILTER: [DemoWorkflowStatus, string][] = [['DEMO_REQUIRED', 'Demo Ready'], ['DEMO_SCHEDULED', 'Demo Scheduled'], ['DEMO_COMPLETED', 'Demo Done']];

type Dlg =
  | { kind: 'view'; lead: BaAssignedLead }
  | { kind: 'contact'; lead: BaAssignedLead }
  | { kind: 'schedule'; lead: BaAssignedLead }
  | { kind: 'reschedule'; lead: BaAssignedLead; demo: BaDemo }
  | { kind: 'finish'; lead: BaAssignedLead; demo: BaDemo; status: 'COMPLETED' | 'CANCELLED' }
  | { kind: 'noshow'; lead: BaAssignedLead }
  | { kind: 'summary'; lead: BaAssignedLead }
  | { kind: 'followup'; lead: BaAssignedLead };

/**
 * Assigned Leads and Demo Management (one page, two views): the leads the Telecallers handed to this Business Associate, read from the same
 * customers / contact / demo rows the Telecaller's dashboard reads. `mode` 'demos' lists only the leads that have a demo status.
 */
export const AssignedLeadsPage: React.FC<{ mode: 'leads' | 'demos'; go: BaNavigate; initialContactId?: string; initialDemoStatus?: string }> = ({ mode, go, initialContactId, initialDemoStatus }) => {
  const [search, setSearch] = useState('');
  const [temperature, setTemperature] = useState('');
  // Demos › To schedule / Done open with that status chosen; the filter can still be changed
  const [demoStatus, setDemoStatus] = useState(initialDemoStatus ?? '');
  // Appointo: Sales Executive (20270502000400): who asked for the demo and the three Appointo statuses, independent of each other
  const [source, setSource] = useState<RequestSourceFilter>('ALL');
  const [appointo, setAppointo] = useState<'' | AppointoStatus>('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search.trim(), 300);
  const [data, setData] = useState<BaAssignedLeadList | null>(null);
  const [metrics, setMetrics] = useState<BaDashboardMetrics | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const anchor = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const alive = useRef(true);
  const seq = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const load = useCallback(() => {
    const n = ++seq.current;
    setError(null);
    businessAssociateApi.assignedLeads({ search: q || undefined, temperature: temperature || undefined, demoStatus: demoStatus || undefined, demoOnly: mode === 'demos',
      source: source === 'ALL' ? undefined : source, appointo: appointo || undefined, page, pageSize: FEED_PAGE_SIZE }).then(
      r => { if (alive.current && n === seq.current) setData(r); },
      err => { if (alive.current && n === seq.current) { setError(errorMessage(err)); setData(d => d ?? { total: 0, page: 1, pageSize: FEED_PAGE_SIZE, demoStatusCounts: {}, items: [] }); } }
    );
    businessAssociateApi.metrics().then(m => { if (alive.current) setMetrics(m); }, () => undefined);
  }, [q, temperature, demoStatus, mode, source, appointo, page]);
  useEffect(() => { setPage(1); }, [q, temperature, demoStatus, mode, source, appointo]);
  useEffect(load, [load]);
  // new leads, qualification changes, demo changes and the counts arrive without a page refresh (and again after a dropped connection)
  useLiveReload(load, ['ba_contacts', 'ba_demos', 'customers'], [BA_CHANGED]);

  const say = (m: string) => { setNotice(m); setTimeout(() => alive.current && setNotice(null), 4500); };
  const done = (m: string) => { setDlg(null); say(m); notifyBaChanged(); }; // the local event reloads the page (useLiveReload)

  // the existing demo form and finish dialog take the full demo record: fetch the lead's demo from the demo list
  const withDemo = async (lead: BaAssignedLead, next: (d: BaDemo) => Dlg) => {
    if (!lead.demo) return;
    setBusy(lead.id);
    try {
      const all = await businessAssociateApi.demos({ contactId: lead.id, from: new Date(Date.now() - 800 * 86400e3).toISOString(), to: new Date(Date.now() + 800 * 86400e3).toISOString() });
      const d = all.find(x => x.id === lead.demo?.id);
      if (!d) throw new Error('The demo could not be found. Refresh the page.');
      setDlg(next(d));
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(null); }
  };

  const title = mode === 'leads' ? 'Assigned Leads' : 'Demo Management';
  const subtitle = mode === 'leads'
    ? 'The leads your Telecallers handed to you. Their qualification, remarks and demo status update here as soon as they change.'
    : 'Coordinate each demo with the client: schedule it, send the Google Meet link, record how it went. The Telecaller sees every status change.';
  const items = data?.items ?? [];
  // the BA's own Google Calendar: their online demos get the Meet link from it
  const google = useMyGoogleCalendar();
  useMeetLinkFollowUp(google?.connected !== false && items.some(l => waitsForMeetLink(l.demo, live(l))), load, data);
  // the same button in the table (computer) and on each card (phone); the menu itself is drawn once, over the page (ActionsPopover),
  // so the table's scroll box cannot cut it off
  const actionsButton = (l: (typeof items)[number]) => (
    <button type="button" className={`${tcBtn.row} shrink-0`} aria-haspopup="menu" aria-expanded={menu === l.id} disabled={busy === l.id} onClick={e => { anchor.current = e.currentTarget; setMenu(menu === l.id ? null : l.id); }} aria-label={`Actions for ${l.clientName}`}>
      Actions <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
    </button>
  );
  const open = menu ? items.find(i => i.id === menu) : undefined;
  const actionsMenu = (l: (typeof items)[number]) => (
    <ActionsPopover label={`Actions for ${l.clientName}`} anchor={anchor.current} onClose={() => setMenu(null)}>
      {([
        ['Open client', () => go('tasks', { contactId: l.id }), true],
        ['Business Research', () => go('research', { contactId: l.id }), true],
        ['View Lead', () => setDlg({ kind: 'view', lead: l }), true],
        ['Contact Client', () => setDlg({ kind: 'contact', lead: l }), true],
        ['Schedule Demo', () => setDlg({ kind: 'schedule', lead: l }), !live(l)],
        ['Reschedule Demo', () => void withDemo(l, d => ({ kind: 'reschedule', lead: l, demo: d })), live(l)],
        ['Cancel Demo', () => void withDemo(l, d => ({ kind: 'finish', lead: l, demo: d, status: 'CANCELLED' })), live(l)],
        ['Mark Demo Done', () => void withDemo(l, d => ({ kind: 'finish', lead: l, demo: d, status: 'COMPLETED' })), live(l) && started(l)],
        ['Mark Client No-show', () => setDlg({ kind: 'noshow', lead: l }), live(l) && started(l)],
        ['Add Demo Summary', () => setDlg({ kind: 'summary', lead: l }), !!l.demo && l.demo.status !== 'CANCELLED'],
        ['Schedule Follow-up', () => setDlg({ kind: 'followup', lead: l }), true]
      ] as [string, () => void, boolean][]).filter(a => a[2]).map(([label, fn]) => (
        <button key={label} type="button" role="menuitem" className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 font-medium text-slate-800" onClick={() => { setMenu(null); fn(); }}>{label}</button>
      ))}
      {l.demo?.meetingLink && live(l) && <a role="menuitem" href={l.demo.meetingLink} target="_blank" rel="noopener noreferrer" className="block px-3 py-2 rounded-lg hover:bg-slate-50 font-medium text-blue-700" onClick={() => setMenu(null)}>Join Google Meet</a>}
    </ActionsPopover>
  );

  return (
    <div className="space-y-5">
      <PageTitle title={title} subtitle={subtitle} />
      {/* phones go straight to the list */}
      <div className="hidden md:block"><BaMetricCards metrics={metrics} onOpen={t => go(t === 'leads' ? 'assigned-leads' : 'demo-management')} /></div>
      {error && <ErrorBanner message={error} onRetry={load} />}
      {notice && <div role="status" className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium">{notice}</div>}

      <Card>
        <div className="p-4 flex flex-wrap items-end gap-3 border-b border-slate-100">
          <div className="relative flex-1 min-w-[200px]">
            <label htmlFor="al-search" className="sr-only">Search leads</label>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input id="al-search" className={`${tcInput} pl-9`} placeholder="Search name, business, number or e-mail" value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <div><label htmlFor="al-temp" className="sr-only">Lead qualification</label>
            <select id="al-temp" className={tcSelect} value={temperature} onChange={e => setTemperature(e.target.value)}>
              <option value="">All qualifications</option>
              {LEAD_TEMPERATURES.map(t => <option key={t} value={t}>{QUALIFICATION_LABEL[t]}</option>)}
            </select></div>
          <div><label htmlFor="al-demo" className="sr-only">Demo status</label>
            <select id="al-demo" className={tcSelect} value={demoStatus} onChange={e => setDemoStatus(e.target.value)}>
              <option value="">All demo statuses</option>
              {BA_DEMO_FILTER.map(([s, label]) => <option key={s} value={s}>{label}{data?.demoStatusCounts[s] ? ` (${data.demoStatusCounts[s]})` : ''}</option>)}
            </select></div>
          <div><label htmlFor="al-appointo" className="sr-only">Appointo status</label>
            <select id="al-appointo" className={tcSelect} value={appointo} onChange={e => setAppointo(e.target.value as '' | AppointoStatus)} data-testid="appointo-status-filter">
              <option value="">All Appointo statuses</option>
              {APPOINTO_STATUSES.map(s => <option key={s} value={s}>{APPOINTO_STATUS_LABEL[s]}{data?.appointoCounts?.[s] ? ` (${data.appointoCounts[s]})` : ''}</option>)}
            </select></div>
          <div><RequestSourceSelect id="al-source" className={tcSelect} value={source} onChange={setSource} /></div>
        </div>

        {data === null ? <Spinner label="Loading leads…" /> : items.length === 0 ? (
          <EmptyState title={mode === 'leads' ? 'No assigned leads yet' : 'No demo to coordinate'}>
            {mode === 'leads' ? 'When a Telecaller linked to you saves a lead, it appears here by itself.' : 'When a Telecaller or a Sales Executive asks for a demo, the lead appears here with Demo Required.'}
          </EmptyState>
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-[13px] min-w-[1250px]" data-testid="assigned-leads-table" aria-busy={busy !== null}>
                <thead><tr className="text-[11px] text-slate-500 bg-slate-50/60">
                  {['Lead name', 'Business name', 'Contact number', 'Demo request source', 'Qualification', 'Demo status', 'Demo date', 'Demo time', 'Google Meet link', 'Follow-up date', 'Last updated', 'Actions'].map(h => <th key={h} scope="col" className="px-3 py-2.5 font-medium whitespace-nowrap">{h}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map(l => (
                    <tr key={l.id} data-lead-id={l.leadId} data-contact-id={l.id} className={`hover:bg-slate-50/60 ${initialContactId === l.id ? 'bg-blue-50/40' : ''}`}>
                      <td className="px-3 py-3"><div className="flex items-center gap-2.5 whitespace-nowrap"><Avatar name={l.clientName} /><button type="button" className="font-semibold text-slate-900 hover:text-blue-700 hover:underline text-left" onClick={() => go('tasks', { contactId: l.id })} aria-label={`Open ${l.clientName}`}>{l.clientName}</button></div></td>
                      <td className="px-3 py-3 text-slate-600">{l.businessName || '-'}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{l.phone || '-'}</td>
                      <td className="px-3 py-3 text-slate-600 whitespace-nowrap">
                        {l.request ? (
                          <div className="space-y-0.5"><RequestSourceBadge request={l.request} /><div className="text-xs">{l.request.requestedBy?.name ?? '-'}</div></div>
                        ) : (l.sourceTelecaller?.name || '-')}
                      </td>
                      <td className="px-3 py-3"><QualificationBadge value={l.leadTemperature} /></td>
                      <td className="px-3 py-3"><DemoWorkflowBadge status={l.demoStatus} /></td>
                      <td className="px-3 py-3 whitespace-nowrap">{dayText(l.demo?.startsAt)}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{l.demo ? `${clockText(l.demo.startsAt)} – ${clockText(l.demo.endsAt)}` : '-'}</td>
                      <td className="px-3 py-3"><DemoMeetLink demo={l.demo} live={live(l)} viewer="ba" google={google} compact /></td>
                      <td className="px-3 py-3 whitespace-nowrap">{dayText(l.followUpDate)}</td>
                      <td className="px-3 py-3 text-slate-600 whitespace-nowrap">{stampText(l.lastUpdated)}</td>
                      <td className="px-3 py-3">{actionsButton(l)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="md:hidden divide-y divide-slate-100">
              {items.map(l => (
                <li key={l.id} className={`p-4 space-y-2 ${initialContactId === l.id ? 'bg-blue-50/40' : ''}`}>
                  <div className="flex items-start justify-between gap-3">
                    <button type="button" className="min-w-0 text-left" onClick={() => go('tasks', { contactId: l.id })} aria-label={`Open ${l.clientName}`}>
                      <div className="font-semibold text-slate-900">{l.businessName || l.clientName}</div>
                      <div className="text-xs text-slate-500">{l.businessName ? l.clientName : 'No business name'}</div>
                    </button>
                    {actionsButton(l)}
                  </div>
                  <div className="flex flex-wrap items-center gap-2"><QualificationBadge value={l.leadTemperature} /><DemoWorkflowBadge status={l.demoStatus} /><RequestSourceBadge request={l.request} />{l.request?.requestedBy && <span className="text-xs text-slate-500">by {l.request.requestedBy.name}</span>}</div>
                  <div className="text-xs text-slate-500">
                    {l.phone ? <a href={`tel:${l.phone}`} className="text-blue-600">{l.phone}</a> : 'No number'}
                    {l.demo ? ` · Demo ${dayText(l.demo.startsAt)} ${clockText(l.demo.startsAt)}` : ''}{l.followUpDate ? ` · Follow-up ${dayText(l.followUpDate)}` : ''}
                  </div>
                  {l.demo && live(l) && <div className="text-sm"><DemoMeetLink demo={l.demo} live viewer="ba" google={google} /></div>}
                </li>
              ))}
            </ul>
            {data.total > FEED_PAGE_SIZE && <div className="p-3 border-t border-slate-100"><Pager page={page} pageSize={FEED_PAGE_SIZE} total={data.total} noun="leads" onPage={setPage} /></div>}
          </>
        )}
      </Card>

      {open && actionsMenu(open)}
      {dlg?.kind === 'view' && <ViewLead lead={dlg.lead} onClose={() => setDlg(null)} onOpenContact={() => go('tasks', { contactId: dlg.lead.id })} onResearch={() => go('research', { contactId: dlg.lead.id })} />}
      {dlg?.kind === 'contact' && <ContactClient lead={dlg.lead} onClose={() => setDlg(null)} onLogged={() => { load(); notifyBaChanged(); }} />}
      {dlg?.kind === 'schedule' && <DemoForm contactId={dlg.lead.id} onClose={() => setDlg(null)} onSaved={d => done(`The demo with ${d.client} is scheduled.`)} />}
      {dlg?.kind === 'reschedule' && <DemoForm demo={dlg.demo} onClose={() => setDlg(null)} onSaved={() => done('The demo was rescheduled.')} />}
      {dlg?.kind === 'finish' && <FinishDialog demo={dlg.demo} status={dlg.status} onClose={() => setDlg(null)} onDone={d => done(`The demo was marked ${d.status.toLowerCase()}.`)} />}
      {dlg?.kind === 'noshow' && <NoShow lead={dlg.lead} onClose={() => setDlg(null)} onDone={() => done(`${dlg.lead.clientName} was marked as a no-show.`)} />}
      {dlg?.kind === 'summary' && <Summary lead={dlg.lead} onClose={() => setDlg(null)} onDone={() => done('The demo summary was saved.')} />}
      {dlg?.kind === 'followup' && <FollowUp lead={dlg.lead} onClose={() => setDlg(null)} onDone={m => done(m)} />}
    </div>
  );
};

// A menu drawn over the page next to its button: below it when there is room, otherwise above it, never taller than the window
// (it scrolls inside). Closes on Escape, a click outside, or when the page scrolls or resizes (it would no longer sit by its button).
const ActionsPopover: React.FC<{ label: string; anchor: HTMLElement | null; onClose: () => void; children: React.ReactNode }> = ({ label, anchor, onClose, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = anchor.getBoundingClientRect();
    const gap = 6, edge = 8, w = ref.current.offsetWidth, h = ref.current.scrollHeight;
    const below = window.innerHeight - r.bottom - gap - edge, above = r.top - gap - edge;
    const down = h <= below || below >= above;
    const maxHeight = Math.max(120, down ? below : above);
    const top = down ? r.bottom + gap : r.top - gap - Math.min(h, maxHeight);
    const left = Math.min(Math.max(edge, r.right - w), window.innerWidth - w - edge);
    setPos({ top, left, maxHeight });
  }, [anchor]);
  useEffect(() => {
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchor?.contains(t)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { onClose(); anchor?.focus(); } };
    const moved = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div ref={ref} role="menu" aria-label={label} data-testid="ba-actions-menu"
      style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight } : { top: 0, left: 0, visibility: 'hidden' }}
      className="fixed z-50 w-60 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl ring-1 ring-black/5 p-1 text-sm">
      {children}
    </div>,
    document.body
  );
};

/** A website or Instagram link of the client: clickable only when it is an http(s) address; anything else is shown as typed; nothing given says so. */
const webLink = (v: string | null | undefined): React.ReactNode => {
  const t = (v ?? '').trim();
  if (!t) return 'Not given';
  return /^https?:\/\/[^\s]+$/i.test(t)
    ? <a href={t} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline break-all">{t.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')}</a>
    : <span className="break-all">{t}</span>;
};

const Row: React.FC<{ k: string; v: React.ReactNode }> = ({ k, v }) => (
  <div className="grid grid-cols-3 gap-3 py-1.5 border-b border-slate-100 last:border-0"><dt className="text-xs font-medium text-slate-500">{k}</dt><dd className="col-span-2 text-sm text-slate-900 break-words">{v || '-'}</dd></div>
);

const ViewLead: React.FC<{ lead: BaAssignedLead; onClose: () => void; onOpenContact: () => void; onResearch: () => void }> = ({ lead: l, onClose, onOpenContact, onResearch }) => (
  <Dialog title={l.clientName} description={l.businessName || 'Lead details'} onClose={onClose} wide>
    {/* what the Telecaller / Sales Executive gave at booking (20270502000200); the research page reads the same details */}
    <section data-testid="ba-business-details" aria-labelledby="vl-biz-h" className="mb-3">
      <h3 id="vl-biz-h" className="text-sm font-semibold text-slate-900">Business details</h3>
      <dl>
        <Row k="Customer name" v={l.clientName} /><Row k="Contact number" v={l.phone} /><Row k="Business name" v={l.businessName} />
        <Row k="Business category" v={l.businessCategory} /><Row k="Area / address" v={l.address ?? l.location} /><Row k="City" v={l.city} />
        <Row k="Website" v={webLink(l.website)} /><Row k="Instagram" v={webLink(l.instagram)} />
        <Row k="Customer requirements" v={l.requirements || l.handoverNote} />
      </dl>
    </section>
    <dl>
      <Row k="E-mail" v={l.email} /><Row k="Interested services" v={l.interestedServices.join(', ')} /><Row k="Call remarks" v={l.callRemarks} />
      <Row k="Lead qualification" v={<QualificationBadge value={l.leadTemperature} />} /><Row k="Follow-up date" v={dayText(l.followUpDate)} />
      <Row k="Demo requirement" v={l.demoRequired ? 'Yes' : 'No'} /><Row k="Demo status" v={<DemoWorkflowBadge status={l.demoStatus} />} />
      <Row k="Demo" v={l.demo ? `${dayText(l.demo.startsAt)}, ${clockText(l.demo.startsAt)} – ${clockText(l.demo.endsAt)}` : null} />
      {l.demo && <Row k="Messages to the client" v={<DemoMessages demoId={l.demo.id} viewer="ba" />} />}
      <Row k="Source Telecaller" v={l.sourceTelecaller?.name} /><Row k="Assigned Business Associate" v={l.assignedBa?.name} /><Row k="Last updated" v={stampText(l.lastUpdated)} />
    </dl>
    {l.request && <div className="mt-4 pt-4 border-t border-slate-100"><RequestSourceDetails request={l.request} /></div>}
    <div className="mt-4 flex justify-end gap-2"><button type="button" className={tcBtn.secondary} onClick={onClose}>Close</button><button type="button" className={tcBtn.secondary} onClick={onResearch}>View Business Research</button><button type="button" className={tcBtn.primary} onClick={onOpenContact}>Open client</button></div>
  </Dialog>
);

const ContactClient: React.FC<{ lead: BaAssignedLead; onClose: () => void; onLogged: () => void }> = ({ lead: l, onClose, onLogged }) => {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [logged, setLogged] = useState<string | null>(null);
  const digits = (l.phone || '').replace(/[^\d+]/g, '');
  // the button records the contact, then the browser opens the phone, mail or WhatsApp link
  const log = async (channel: 'CALL' | 'EMAIL' | 'WHATSAPP', href: string | null) => {
    setError(null);
    // opened first, inside the click, so a pop-up blocker does not swallow it; the record follows
    if (href) window.open(href, '_blank', 'noopener,noreferrer');
    try { await businessAssociateApi.touchContact(l.id, channel, note.trim() || null); setLogged(channel); onLogged(); } catch (err) { setError(`The link was opened, but the contact could not be recorded: ${errorMessage(err)}`); }
  };
  return (
    <Dialog title="Contact client" description={`${l.clientName}${l.businessName ? ` · ${l.businessName}` : ''}`} onClose={onClose}>
      <div className="space-y-3">
        <Field label="Note (optional)" htmlFor="cc-note"><textarea id="cc-note" className={`${tcInput} min-h-[70px]`} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} /></Field>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={tcBtn.secondary} disabled={!digits} onClick={() => void log('CALL', digits ? `tel:${digits}` : null)}>Call {l.phone || ''}</button>
          <button type="button" className={tcBtn.secondary} disabled={!digits} onClick={() => void log('WHATSAPP', digits ? `https://wa.me/${digits.replace(/^\+/, '')}` : null)}>WhatsApp</button>
          <button type="button" className={tcBtn.secondary} disabled={!l.email} onClick={() => void log('EMAIL', l.email ? `mailto:${l.email}` : null)}>E-mail</button>
        </div>
        {logged && <p role="status" className="text-sm text-emerald-700">Recorded in the lead's history.</p>}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end"><button type="button" className={tcBtn.secondary} onClick={onClose}>Close</button></div>
      </div>
    </Dialog>
  );
};

const NoShow: React.FC<{ lead: BaAssignedLead; onClose: () => void; onDone: () => void }> = ({ lead: l, onClose, onDone }) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (!l.demo) return;
    setSaving(true); setError(null);
    try { await demoPipelineApi.clientNoShow(l.demo.id); onDone(); } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  return (
    <Dialog title="Mark client no-show" description={`${l.clientName} did not join the demo`} onClose={onClose} persistent>
      <p className="text-sm text-slate-600 mb-3">This closes the demo and tells the Telecaller. It is possible only once the demo's start time has passed.</p>
      {error && <ErrorBanner message={error} />}
      <div className="mt-3 flex justify-end gap-2"><button type="button" className={tcBtn.secondary} onClick={onClose} disabled={saving}>Back</button><button type="button" className={tcBtn.primary} onClick={() => void go()} disabled={saving}>{saving ? 'Saving…' : 'Mark no-show'}</button></div>
    </Dialog>
  );
};

const Summary: React.FC<{ lead: BaAssignedLead; onClose: () => void; onDone: () => void }> = ({ lead: l, onClose, onDone }) => {
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current || !l.demo) return;
    if (!text.trim()) { setError('Write the demo summary.'); return; }
    busy.current = true; setSaving(true); setError(null);
    try { await businessAssociateApi.addDemoSummary(l.demo.id, text.trim()); onDone(); } catch (err) { setError(errorMessage(err)); busy.current = false; setSaving(false); }
  };
  return (
    <Dialog title="Add demo summary" description={`${l.clientName} · ${l.demo?.title ?? ''}`} onClose={onClose} persistent>
      <form onSubmit={submit} className="space-y-3" noValidate>
        {l.demo?.feedback && <pre className="whitespace-pre-wrap rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600">{l.demo.feedback}</pre>}
        <Field label="Summary" htmlFor="ds-text" required><textarea id="ds-text" className={`${tcInput} min-h-[110px]`} maxLength={2000} value={text} onChange={e => setText(e.target.value)} /></Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2"><button type="button" className={tcBtn.secondary} onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className={tcBtn.primary} disabled={saving}>{saving ? 'Saving…' : 'Save summary'}</button></div>
      </form>
    </Dialog>
  );
};

const FollowUp: React.FC<{ lead: BaAssignedLead; onClose: () => void; onDone: (message: string) => void }> = ({ lead: l, onClose, onDone }) => {
  const [date, setDate] = useState(l.followUpDate ?? '');
  const [flag, setFlag] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date) { setError('Choose the follow-up date.'); return; }
    setSaving(true); setError(null);
    let dateSaved = false;
    try {
      await businessAssociateApi.updateContact(l.id, { nextFollowUp: date });
      dateSaved = true;
      if (flag) await businessAssociateApi.setDemoWorkflowStatus(l.id, 'FOLLOW_UP_REQUIRED');
      onDone(`Follow-up set for ${dayText(date)}.`);
    } catch (err) {
      setError(dateSaved ? `The follow-up date was saved, but the demo status was not changed: ${errorMessage(err)}` : errorMessage(err));
      if (dateSaved) notifyBaChanged();
      setSaving(false);
    }
  };
  const canFlag = !live(l);
  return (
    <Dialog title="Schedule follow-up" description={`${l.clientName}${l.businessName ? ` · ${l.businessName}` : ''}`} onClose={onClose} persistent>
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Follow-up date" htmlFor="fu-date" required><input id="fu-date" type="date" className={tcInput} value={date} onChange={e => setDate(e.target.value)} /></Field>
        {canFlag && <label className="flex items-center gap-2 text-sm text-slate-800"><input type="checkbox" checked={flag} onChange={e => setFlag(e.target.checked)} /> Also mark the demo status as Follow-up Required</label>}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2"><button type="button" className={tcBtn.secondary} onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className={tcBtn.primary} disabled={saving}>{saving ? 'Saving…' : 'Save follow-up'}</button></div>
      </form>
    </Dialog>
  );
};


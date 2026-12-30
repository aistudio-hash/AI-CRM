import React, { useCallback, useState } from 'react';
import { CalendarPlus, Clock, FileText, IndianRupee, ListChecks, MessageCircle, MessageSquarePlus, Phone, Presentation } from 'lucide-react';
import type { Conversation, LeadStageInfo, PipelineCustomerDetail } from '../../../shared/contracts';
import { pipelineApi } from '../../lib/api/endpoints';
import { LeadInterestPitchSection } from '../team-member/pipeline/LeadInterestPitch';
import { STAGE_LABEL, STAGE_TONE } from '../team-member/pipeline/LeadStage';
import { fmtDateTime } from '../payments/PaymentBits';
import { btn, formatFollowUp, Pill } from '../team-member/pipeline/shared';
import { ContactHistoryTab } from './ContactHistoryTab';
import { FollowUpsTab } from './FollowUpsTab';
import { LeadDemoTab } from './LeadDemoTab';
import { LeadQuotationsTab } from './LeadQuotationsTab';
import { PricingTab } from './PricingTab';
import { WorkspaceTabs, workspacePanelProps } from './WorkspaceTabs';

/**
 * The lead workspace (docs/LEAD_WORKSPACE.md): the same header facts, action buttons and nine tabs on the salesperson's own lead page (EditLeadView) and in
 * the lead pop-up of the heads and managers (CustomerQuickView). It adds no rule of its own: every tab and button uses the API that already decides who may
 * read or change what, and shows its refusal.
 */
export const LEAD_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'customer', label: 'Customer Information' },
  { id: 'contact', label: 'Contact History' },
  { id: 'pitch', label: 'Product Pitch' },
  { id: 'pricing', label: 'Packages & Pricing' },
  { id: 'demo', label: 'Demos' },
  { id: 'followups', label: 'Follow-ups' },
  { id: 'quotations', label: 'Quotations' },
  { id: 'timeline', label: 'Activity Timeline' }
] as const;
export type LeadTabId = (typeof LEAD_TABS)[number]['id'];
export type LeadAction = 'interaction' | 'pitch' | 'price' | 'demo' | 'followup' | 'quotation' | 'stage';
const TAB_OF: Record<LeadAction, LeadTabId> = { interaction: 'contact', pitch: 'pitch', price: 'pricing', demo: 'demo', followup: 'followups', quotation: 'quotations', stage: 'overview' };
/** Tabs with a form somebody may be half-way through: once opened they stay, so looking at another tab does not lose what was typed. The others are read again. */
const KEEP: LeadTabId[] = ['customer', 'contact', 'pitch', 'pricing', 'followups'];

export interface LeadWorkspaceState {
  tab: LeadTabId;
  visited: LeadTabId[];
  open: (tab: LeadTabId) => void;
  act: (action: LeadAction) => void;
  /** A number that grows each time the action's button is pressed; 0 when it is not the last thing pressed. */
  start: (action: LeadAction) => number;
  stage: LeadStageInfo | null;
  setStage: (info: LeadStageInfo) => void;
  /** Read the stage again: a contact or a pitch saved on another tab may have moved it. */
  refreshStage: () => void;
}

export function useLeadWorkspace(leadId: string): LeadWorkspaceState {
  const [tab, setTab] = useState<LeadTabId>('overview');
  const [visited, setVisited] = useState<LeadTabId[]>(['overview']);
  const [last, setLast] = useState<{ action: LeadAction | null; n: number }>({ action: null, n: 0 });
  const [stage, setStage] = useState<LeadStageInfo | null>(null);
  const show = (t: LeadTabId) => {
    setTab(t);
    setVisited(v => (v.includes(t) ? v : [...v, t]));
  };
  const refreshStage = useCallback(() => {
    pipelineApi.leadStage(leadId).then(setStage, () => undefined);
  }, [leadId]);
  return {
    tab,
    visited,
    open: t => {
      setLast(l => ({ action: null, n: l.n }));
      show(t);
    },
    act: action => {
      setLast(l => ({ action, n: l.n + 1 }));
      show(TAB_OF[action]);
    },
    start: action => (last.action === action ? last.n : 0),
    stage,
    setStage,
    refreshStage
  };
}

/** The eight facts at the top of every lead. */
export const LeadSummary: React.FC<{ lead: PipelineCustomerDetail; stage: LeadStageInfo | null }> = ({ lead, stage }) => {
  const follow = formatFollowUp(lead.nextFollowUpAt);
  const facts: [string, React.ReactNode][] = [
    ['Business', lead.company],
    ['Contact person', lead.name],
    ['Phone', lead.phone],
    ['Assigned to', lead.owner?.fullName],
    ['Department', lead.departmentName],
    ['Sales stage', stage && <Pill tone={STAGE_TONE[stage.stage]}>{STAGE_LABEL[stage.stage]}</Pill>],
    ['Lead source', lead.leadSource],
    ['Next follow-up', lead.nextFollowUpAt && <span className={follow.urgent ? 'text-rose-700' : undefined}>{follow.text}</span>]
  ];
  return (
    <dl className="grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-3 text-sm" data-testid="lead-summary">
      {facts.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-[11px] text-slate-500">{k}</dt>
          <dd className="font-semibold text-slate-900 break-words">{v || '-'}</dd>
        </div>
      ))}
    </dl>
  );
};

/** The last thing said with the customer (the full history is on Contact History). */
export const LastConversation: React.FC<{ conversations: Conversation[] }> = ({ conversations }) => {
  const last = conversations[0];
  if (!last) return null;
  return (
    <div>
      <h3 className="text-xs font-bold text-slate-800 mb-2">Last conversation</h3>
      <p className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm text-slate-900 whitespace-pre-line break-words">{last.note}</p>
      <p className="mt-1 text-[11px] text-slate-500">
        {last.author ? `${last.author.fullName} · ` : ''}
        {fmtDateTime(last.occurredAt)}
      </p>
    </div>
  );
};

const LOCKED = 'The lead is with Accounts for payment confirmation. It opens again when they answer.';

/** "What do you want to do?": each button opens the tab that does it, ready to type. Calling and WhatsApp open the phone's own app. */
export const LeadActions: React.FC<{ lead: PipelineCustomerDetail; ws: LeadWorkspaceState }> = ({ lead, ws }) => {
  const locked = lead.paymentWorkflow === 'PENDING_PAYMENT_CONFIRMATION';
  const wa = (lead.whatsapp || lead.phone || '').replace(/\D/g, '');
  const cls = `${btn.secondary} justify-center sm:justify-start`;
  const actions: { id: LeadAction; label: string; icon: React.ReactNode; lock?: boolean; hide?: boolean }[] = [
    { id: 'interaction', label: 'Add interaction', icon: <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />, lock: true },
    // the database takes pitches while the lead is a lead or a potential customer
    { id: 'pitch', label: 'Pitch product', icon: <Presentation className="w-3.5 h-3.5" aria-hidden="true" />, hide: !['LEAD', 'POTENTIAL'].includes(lead.lifecycleStage) },
    { id: 'price', label: 'Add package & price', icon: <IndianRupee className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'demo', label: 'Schedule demo', icon: <CalendarPlus className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'followup', label: 'Add follow-up', icon: <Clock className="w-3.5 h-3.5" aria-hidden="true" />, lock: true },
    { id: 'quotation', label: 'Create quotation', icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" /> },
    { id: 'stage', label: 'Update stage', icon: <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />, lock: true }
  ];
  return (
    <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2" role="group" aria-label="Lead actions" data-testid="lead-actions">
      {lead.phone && (
        <a className={cls} href={`tel:${lead.phone.replace(/\s/g, '')}`}>
          <Phone className="w-3.5 h-3.5" aria-hidden="true" /> Call
        </a>
      )}
      {wa && (
        <a className={cls} href={`https://wa.me/${wa}`} target="_blank" rel="noopener noreferrer">
          <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" /> WhatsApp
        </a>
      )}
      {actions.filter(a => !a.hide).map(a => (
        <button key={a.id} type="button" className={cls} onClick={() => ws.act(a.id)} disabled={a.lock && locked} title={a.lock && locked ? LOCKED : undefined} data-testid={`act-${a.id}`}>
          {a.icon} {a.label}
        </button>
      ))}
    </div>
  );
};

/**
 * The tab strip and the panels. The caller gives what differs between the two screens (Overview, Customer Information, what else belongs to the contact
 * history, the timeline); the six working tabs are the same everywhere.
 */
export const LeadTabPanels: React.FC<{
  lead: PipelineCustomerDetail;
  ws: LeadWorkspaceState;
  overview: React.ReactNode;
  customer: React.ReactNode;
  /** Shown above and below the contact history. */
  contactBefore?: React.ReactNode;
  contactAfter?: React.ReactNode;
  timeline: React.ReactNode;
  /** Something about the lead was saved from a tab: read it again. */
  onChanged: () => void;
  /** A booking or quotation screen is open on top (a pop-up under it must not close on Escape). */
  onOverlay?: (open: boolean) => void;
}> = ({ lead, ws, overview, customer, contactBefore, contactAfter, timeline, onChanged, onOverlay }) => {
  const id = lead.id;
  const changed = () => {
    ws.refreshStage();
    onChanged();
  };
  const panel: Record<LeadTabId, React.ReactNode> = {
    overview,
    customer,
    contact: (
      <>
        {contactBefore}
        <ContactHistoryTab leadId={id} onLogged={changed} start={ws.start('interaction')} />
        {contactAfter}
      </>
    ),
    // the services can change on Customer Information: read the interest list again when they do
    pitch: <LeadInterestPitchSection key={lead.services.join()} customerId={id} onSaved={changed} start={ws.start('pitch')} hiddenNote="The pitches of this lead are not open to your role." />,
    pricing: <PricingTab leadId={id} start={ws.start('price')} />,
    demo: <LeadDemoTab leadId={id} start={ws.start('demo')} onBooked={changed} onOverlay={onOverlay} />,
    followups: <FollowUpsTab lead={lead} start={ws.start('followup')} onSaved={changed} />,
    quotations: <LeadQuotationsTab leadId={id} start={ws.start('quotation')} onChanged={changed} onOverlay={onOverlay} />,
    timeline
  };
  return (
    <>
      <WorkspaceTabs label="Lead workspace" active={ws.tab} onChange={t => ws.open(t as LeadTabId)} tabs={LEAD_TABS.map(t => ({ ...t }))} />
      {LEAD_TABS.map(t => {
        const active = ws.tab === t.id;
        if (!active && !(KEEP.includes(t.id) && ws.visited.includes(t.id))) return null;
        return (
          <div key={t.id} {...workspacePanelProps(t.id)} className="space-y-4" hidden={!active}>
            {panel[t.id]}
          </div>
        );
      })}
    </>
  );
};

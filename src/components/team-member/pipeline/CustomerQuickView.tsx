import React, { useEffect, useState } from 'react';
import { AiWebsiteOnboardingCard } from './AiWebsiteOnboarding';
import { AI_WEBSITE_SERVICE } from '../../../../shared/validation';
import { DeleteCustomerButton } from '../../common/DeleteCustomer';
import type { PaymentOverview, PipelineCustomerDetail } from '../../../../shared/contracts';
import { errorMessage } from '../../../lib/api/client';
import { pipelineApi } from '../../../lib/api/endpoints';
import { fmtDate, fmtDateTime, MoneyTiles, PaymentHistory, PaymentStatusBadge, WorkflowBadge } from '../../payments/PaymentBits';
import { ErrorBanner, Loading, Modal } from '../../support-member/SupportParts';
import { ActivityCard } from './LeadForms';
import { LeadWhatsAppStatus } from '../../leads/LeadWhatsApp';
import { LeadStageSection } from './LeadStage';
import { ContactHistoryTab } from '../../leads/ContactHistoryTab';
import { PricingTab } from '../../leads/PricingTab';
import { LeadDemoTab } from '../../leads/LeadDemoTab';
import { LeadQuotationsTab } from '../../leads/LeadQuotationsTab';
import { WorkspaceTabs, workspacePanelProps } from '../../leads/WorkspaceTabs';
import { CrocodialLeadActivityCard } from '../../crocodial/CrocodialLeadActivityCard';
import { ServiceChips, useServiceCatalog } from './shared';

/** A customer's details in a pop-up (opened by clicking a row). Read-only. */
export const CustomerQuickView: React.FC<{ id: string; title?: string; onClose: () => void }> = ({ id, title, onClose }) => {
  const { byCode } = useServiceCatalog();
  const [c, setC] = useState<PipelineCustomerDetail | null>(null);
  const [pay, setPay] = useState<PaymentOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    pipelineApi.get(id).then(setC, e => setError(errorMessage(e)));
    pipelineApi.paymentOverview(id).then(setPay, () => setPay(null));
  }, [id]);

  return (
    <Modal title={title || c?.company || c?.name || 'Customer'} wide onClose={onClose}>
      {error ? (
        <ErrorBanner message={error} />
      ) : !c ? (
        <Loading label="Loading customer..." />
      ) : (
        <CustomerBody id={id} c={c} pay={pay} byCode={byCode} onClose={onClose} />
      )}
    </Modal>
  );
};

type Detail = PipelineCustomerDetail;

/**
 * A customer past the lead stage keeps the single page. A lead (or a potential / onboarding / lost one) opens as a small workspace of tabs: Overview,
 * Customer, Contact History, Demo, Quotations and Timeline. Demo and Quotations only show what the demo pipeline and the quotation screens already hold.
 */
const CustomerBody: React.FC<{ id: string; c: Detail; pay: PaymentOverview | null; byCode: ReturnType<typeof useServiceCatalog>['byCode']; onClose: () => void }> = ({ id, c, pay, byCode, onClose }) => {
  const isLead = c.lifecycleStage !== 'CUSTOMER';
  const [tab, setTab] = useState('overview');
  const badges = (
    <div className="flex flex-wrap items-center gap-2">
      <PaymentStatusBadge status={c.paymentStatus} />
      <WorkflowBadge workflow={c.paymentWorkflow} />
    </div>
  );
  const facts = (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
      {(
        [
          ['Business', c.company],
          ['Customer Name', c.name],
          ['Phone', c.phone],
          ['WhatsApp', c.whatsapp],
          ['E-mail', c.email],
          ['City', c.city],
          ['Lead source', c.leadSource],
          ['Salesperson', c.owner?.fullName],
          ['Next follow-up', c.nextFollowUpAt ? fmtDateTime(c.nextFollowUpAt) : null],
          ['Payment due', c.paymentDueDate ? fmtDate(c.paymentDueDate) : null]
        ] as const
      ).map(([k, v]) => (
        <div key={k}>
          <dt className="text-[11px] text-slate-400">{k}</dt>
          <dd className="font-semibold text-slate-900 break-words">{v || '-'}</dd>
        </div>
      ))}
    </dl>
  );
  const services = (
    <div>
      <h3 className="text-xs font-bold text-slate-800 mb-2">Services</h3>
      <ServiceChips codes={c.services} catalog={byCode} max={12} />
    </div>
  );
  const payments = pay && (
    <div className="space-y-3">
      <h3 className="text-xs font-bold text-slate-800">Payments</h3>
      <MoneyTiles deal={pay.dealAmount} agreed={pay.agreedAmount} basis={pay.taxBasis} verified={pay.verified} pending={pay.pending} balance={pay.balance} />
      <PaymentHistory payments={pay.payments} />
    </div>
  );
  const lastConversation = c.conversations.length > 0 && (
    <div>
      <h3 className="text-xs font-bold text-slate-800 mb-2">Last conversation</h3>
      <p className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-sm text-slate-900 whitespace-pre-line break-words">{c.conversations[0].note}</p>
      <p className="mt-1 text-[11px] text-slate-500">
        {c.conversations[0].author ? `${c.conversations[0].author.fullName} · ` : ''}
        {fmtDateTime(c.conversations[0].occurredAt)}
      </p>
    </div>
  );
  const remove = <div className="flex justify-end"><DeleteCustomerButton customerId={id} name={c.company || c.name} onDeleted={onClose} /></div>;

  if (!isLead) {
    return (
      <div className="space-y-5">
        {badges}
        {facts}
        {services}
        <AiWebsiteOnboardingCard data={c.aiWebsiteOnboarding} hasService={c.services.includes(AI_WEBSITE_SERVICE)} />
        {payments}
        {lastConversation}
        <LeadWhatsAppStatus customerId={id} />
        <CrocodialLeadActivityCard customerId={id} />
        <ActivityCard activities={c.activities} title="Last activities" />
        {remove}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {badges}
      <WorkspaceTabs
        label="Lead workspace"
        active={tab}
        onChange={setTab}
        tabs={[{ id: 'overview', label: 'Overview' }, { id: 'customer', label: 'Customer' }, { id: 'contact', label: 'Contact History' }, { id: 'pricing', label: 'Pricing' }, { id: 'demo', label: 'Demo' }, { id: 'quotations', label: 'Quotations' }, { id: 'timeline', label: 'Timeline' }]}
      />
      {tab === 'overview' && (
        <div {...workspacePanelProps('overview')} className="space-y-5">
          <LeadStageSection customerId={id} />
          {facts}
          {services}
          {lastConversation}
        </div>
      )}
      {tab === 'customer' && (
        <div {...workspacePanelProps('customer')} className="space-y-5">
          {facts}
          {services}
          <AiWebsiteOnboardingCard data={c.aiWebsiteOnboarding} hasService={c.services.includes(AI_WEBSITE_SERVICE)} />
          {payments}
          {remove}
        </div>
      )}
      {tab === 'contact' && (
        <div {...workspacePanelProps('contact')} className="space-y-5">
          <ContactHistoryTab leadId={id} />
          <LeadWhatsAppStatus customerId={id} />
          <CrocodialLeadActivityCard customerId={id} />
        </div>
      )}
      {tab === 'pricing' && (
        <div {...workspacePanelProps('pricing')}>
          <PricingTab leadId={id} />
        </div>
      )}
      {tab === 'demo' && (
        <div {...workspacePanelProps('demo')}>
          <LeadDemoTab leadId={id} />
        </div>
      )}
      {tab === 'quotations' && (
        <div {...workspacePanelProps('quotations')}>
          <LeadQuotationsTab leadId={id} />
        </div>
      )}
      {tab === 'timeline' && (
        <div {...workspacePanelProps('timeline')}>
          <ActivityCard activities={c.activities} title="Timeline" />
        </div>
      )}
    </div>
  );
};

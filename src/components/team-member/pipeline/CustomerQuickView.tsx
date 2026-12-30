import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { LastConversation, LeadActions, LeadSummary, LeadTabPanels, useLeadWorkspace } from '../../leads/LeadWorkspace';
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
  /** Something was saved from a tab: read the lead again; what is shown stays if that fails. */
  const reload = useCallback(() => { pipelineApi.get(id).then(setC, () => undefined); }, [id]);
  // the booking window or the quotation editor is open on top: Escape belongs to it, not to this pop-up
  const covered = useRef(false);
  const uncover = useRef(0);
  const overlay = useCallback((open: boolean) => {
    window.clearTimeout(uncover.current);
    if (open) covered.current = true;
    // the key press that closed the window on top reaches this pop-up next: let it pass first
    else uncover.current = window.setTimeout(() => { covered.current = false; });
  }, []);
  const close = useCallback(() => { if (!covered.current) onClose(); }, [onClose]);

  return (
    <Modal title={title || c?.company || c?.name || 'Customer'} wide onClose={close}>
      {error ? (
        <ErrorBanner message={error} />
      ) : !c ? (
        <Loading label="Loading customer..." />
      ) : (
        <CustomerBody id={id} c={c} pay={pay} byCode={byCode} onClose={onClose} onChanged={reload} onOverlay={overlay} />
      )}
    </Modal>
  );
};

type Detail = PipelineCustomerDetail;

/**
 * A customer past the lead stage keeps the single page. A lead (or a potential / onboarding / lost one) opens as the lead workspace (LeadWorkspace.tsx): the
 * same facts, action buttons and nine tabs as the salesperson's own lead page, without the form that edits the lead's details.
 */
const CustomerBody: React.FC<{
  id: string;
  c: Detail;
  pay: PaymentOverview | null;
  byCode: ReturnType<typeof useServiceCatalog>['byCode'];
  onClose: () => void;
  onChanged: () => void;
  onOverlay: (open: boolean) => void;
}> = ({ id, c, pay, byCode, onClose, onChanged, onOverlay }) => {
  const isLead = c.lifecycleStage !== 'CUSTOMER';
  const ws = useLeadWorkspace(id);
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
          ...(c.alternatePhone !== undefined ? ([['Alternate phone', c.alternatePhone]] as const) : []),
          ['E-mail', c.email],
          ...(c.website !== undefined ? ([['Website', c.website]] as const) : []),
          ['City', c.city],
          ...(c.state !== undefined ? ([['State', c.state]] as const) : []),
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
  const lastConversation = <LastConversation conversations={c.conversations} />;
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
      <LeadSummary lead={c} stage={ws.stage} />
      <LeadActions lead={c} ws={ws} />
      <LeadTabPanels
        lead={c}
        ws={ws}
        onChanged={onChanged}
        onOverlay={onOverlay}
        overview={
          <>
            <LeadStageSection customerId={id} onSaved={onChanged} onInfo={ws.setStage} start={ws.start('stage')} />
            {services}
            {lastConversation}
          </>
        }
        customer={
          <>
            {facts}
            {services}
            <AiWebsiteOnboardingCard data={c.aiWebsiteOnboarding} hasService={c.services.includes(AI_WEBSITE_SERVICE)} />
            {payments}
            {remove}
          </>
        }
        contactAfter={
          <>
            <LeadWhatsAppStatus customerId={id} />
            <CrocodialLeadActivityCard customerId={id} />
          </>
        }
        timeline={<ActivityCard activities={c.activities} title="Activity timeline" />}
      />
    </div>
  );
};

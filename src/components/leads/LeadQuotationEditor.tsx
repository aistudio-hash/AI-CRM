import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { quotationClientsApi } from '../../lib/api/endpoints';
import { userMessage } from '../../lib/feedback/errors';
import { lockScroll } from '../../lib/scrollLock';
import { QuotationEditor } from '../business-associate/QuotationPage';
import { companyQuotationSource, companyWebQuotationSource } from '../quotations/sources';
import { btn, ErrorBanner, Spinner } from '../team-member/pipeline/shared';

/**
 * The CRM's own quotation editor (the one of the Quotations screen), opened for one lead on top of the lead, so nothing typed on the lead is lost. Prices,
 * discounts, approvals and who may quote whom are decided exactly as in that screen: this only fills in the client.
 */
export const LeadQuotationEditor: React.FC<{ leadId: string; quotationId: string | null; onClose: () => void }> = ({ leadId, quotationId, onClose }) => {
  const [id, setId] = useState(quotationId);
  const [web, setWeb] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    quotationClientsApi.workflow().then(w => setWeb(w.webProposal), e => setError(userMessage(e)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => lockScroll(), []);
  return createPortal(
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-slate-50" role="dialog" aria-modal="true" aria-label="Quotation" data-testid="lead-quotation-editor">
      <div className="mx-auto max-w-7xl p-4 sm:p-6">
        {web === null ? (
          <div className="space-y-3">
            <button type="button" className={btn.secondary} onClick={onClose}>Back to the lead</button>
            {error ? <ErrorBanner message={error} onRetry={load} /> : <Spinner label="Loading the quotation…" />}
          </div>
        ) : (
          <QuotationEditor source={web ? companyWebQuotationSource : companyQuotationSource} id={id} contactId={id ? null : leadId} closeLabel="Back to the lead" onClose={onClose} onOpen={setId} />
        )}
      </div>
    </div>,
    document.body
  );
};

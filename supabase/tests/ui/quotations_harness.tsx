import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';
import { QuotationsPage } from '../../../src/components/quotations/QuotationsPage';
import { QuotationPage } from '../../../src/components/business-associate/QuotationPage';

import { openFromNotification } from '../../../src/components/issues/issueEvents';
import { useNegotiationPage } from '../../../src/components/quotations/negotiationShared';

/** A dashboard with one Quotations page (Team Lead, Department Head, Sales Head, MD): a tapped notice opens it. */
const OtherRole: React.FC = () => {
  const [nav, setNav] = React.useState('home');
  const negotiation = useNegotiationPage(nav === 'quotations', React.useCallback(() => setNav('quotations'), []));
  return <>
    <button type="button" onClick={() => setNav('home')}>Home</button><button type="button" onClick={() => setNav('quotations')}>Quotations page</button>
    <button type="button" onClick={() => openFromNotification({ type: 'PROPOSAL_CHANGES_REQUESTED', entityType: 'ba_quotation', entityId: 'q-n2' } as never)}>Tap the notice</button>
    {nav === 'quotations' && <QuotationsPage key={negotiation.key} negotiationFor={negotiation.negotiationFor} />}
  </>;
};
(window as any).mountOther = () => createRoot(document.getElementById('root')!).render(<OtherRole />);

(window as any).mount = (which: 'member' | 'ceo' | 'ba') => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider><div className="px-4 sm:px-6 lg:px-8 py-5">
    {which === 'ba' ? <QuotationPage go={() => undefined} /> : <QuotationsPage canApprove={which === 'ceo'} />}
  </div></AppFeedbackProvider>
);

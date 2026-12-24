import React from 'react';
import { createRoot } from 'react-dom/client';
import { AppFeedbackProvider } from '../../../src/components/feedback/AppFeedback';
import { QuotationsPage } from '../../../src/components/quotations/QuotationsPage';
import { QuotationPage } from '../../../src/components/business-associate/QuotationPage';

(window as any).mount = (which: 'member' | 'ceo' | 'ba') => createRoot(document.getElementById('root')!).render(
  <AppFeedbackProvider><div className="px-4 sm:px-6 lg:px-8 py-5">
    {which === 'ba' ? <QuotationPage go={() => undefined} /> : <QuotationsPage canApprove={which === 'ceo'} />}
  </div></AppFeedbackProvider>
);

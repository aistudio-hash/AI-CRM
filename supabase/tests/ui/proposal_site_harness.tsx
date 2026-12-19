import React from 'react';
import { createRoot } from 'react-dom/client';
import PublicProposalPage from '../../../src/components/quotations/PublicProposalPage';

createRoot(document.getElementById('root')!).render(<PublicProposalPage token={new URLSearchParams(location.search).get('t') ?? ''} />);

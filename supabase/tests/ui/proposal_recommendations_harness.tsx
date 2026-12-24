import React from 'react';
import { createRoot } from 'react-dom/client';
import { ProposalRecommendations } from '../../../src/components/quotations/ProposalRecommendations';

const editable = new URLSearchParams(location.search).get('ro') !== '1';
createRoot(document.getElementById('root')!).render(<div style={{ maxWidth: 1000, margin: '16px auto', padding: 16 }}><ProposalRecommendations proposalId="00000000-0000-4000-8000-0000000000a1" editable={editable} onSaved={() => { (window as unknown as { saved: number }).saved = ((window as unknown as { saved?: number }).saved ?? 0) + 1; }} /></div>);

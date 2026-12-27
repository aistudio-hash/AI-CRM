import React from 'react';
import { createRoot } from 'react-dom/client';
import { OnlinePayments } from '../../../src/components/accounts/OnlinePayments';
import './withAppFeedback';

createRoot(document.getElementById('root')!).render(<div style={{ padding: 16 }}><OnlinePayments /></div>);

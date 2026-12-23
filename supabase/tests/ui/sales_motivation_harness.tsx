import React from 'react';
import { createRoot } from 'react-dom/client';
import { SalesMotivationCenter } from '../../../src/components/notifications/SalesMotivationCenter';
import './withAppFeedback';

// The Sales Motivation section of the Notification Center (migration 20270609000200)
function Host() {
  return (
    <div className="p-4 max-w-4xl space-y-4">
      <SalesMotivationCenter />
      <p data-testid="after">after</p>
    </div>
  );
}
(window as any).mountMotivation = () => createRoot(document.getElementById('root')!).render(<Host />);

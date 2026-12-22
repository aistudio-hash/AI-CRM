import React from 'react';
import { createRoot } from 'react-dom/client';
import { SalesReports } from '../../../src/components/team-member/pipeline/SalesReports';
import './withAppFeedback';

// The Sales "Reports" tab (migration 20270606000100)
function Host({ departmentId }: { departmentId?: string }) {
  return (
    <div className="p-4 max-w-6xl space-y-4">
      <SalesReports departmentId={departmentId} />
    </div>
  );
}
(window as any).mountReports = (departmentId?: string) => createRoot(document.getElementById('root')!).render(<Host departmentId={departmentId} />);

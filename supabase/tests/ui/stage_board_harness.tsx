import React from 'react';
import { createRoot } from 'react-dom/client';
import { StageBoard } from '../../../src/components/team-member/pipeline/StageBoard';
import './withAppFeedback';

// The Sales "Pipeline board" (migration 20270530000100); the opened lead id is shown so a test can see which lead a click opens
function Host({ departmentId }: { departmentId?: string }) {
  const [opened, setOpened] = React.useState<string | null>(null);
  return (
    <div className="p-4 max-w-6xl space-y-4">
      <StageBoard departmentId={departmentId} onOpen={setOpened} />
      <p data-testid="opened">{opened ?? ''}</p>
    </div>
  );
}
(window as any).mountBoard = (departmentId?: string) => createRoot(document.getElementById('root')!).render(<Host departmentId={departmentId} />);

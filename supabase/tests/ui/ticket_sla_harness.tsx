import React from 'react';
import { createRoot } from 'react-dom/client';
import { SlaBadge, TicketSlaPanel } from '../../../src/components/bugs/TicketSla';
import { TicketSlaCard } from '../../../src/components/ai-studio/TicketSlaCard';
import './withAppFeedback';

// Phase 3c: the reply clock on a row of the team's list, every measure on the ticket, and the Managing Director's settings card
const brief = (responseMinutes: number, responseState: string) => ({ targetKey: 'HIGH', responseTargetMinutes: 60, responseMinutes, responseState }) as any;
(window as any).mountBadges = () => createRoot(document.getElementById('root')!).render(
  <div className="p-4 flex flex-col gap-2 text-[11px]">
    <div data-testid="due"><SlaBadge sla={brief(20, 'DUE')} /></div>
    <div data-testid="late"><SlaBadge sla={brief(95, 'OVERDUE')} /></div>
    <div data-testid="met"><SlaBadge sla={brief(40, 'MET')} /></div>
    <div data-testid="old"><SlaBadge sla={null} /></div>
    <div data-testid="before"><SlaBadge /></div>
  </div>
);
(window as any).mountPanel = (withResolution: boolean) => createRoot(document.getElementById('root')!).render(
  <div className="p-4 max-w-xl">
    <TicketSlaPanel sla={{ ...brief(40, 'MET'), resolutionTargetMinutes: withResolution ? 600 : null, resolutionMinutes: withResolution ? 180 : null,
      resolutionState: withResolution ? 'DUE' : 'NONE', acknowledgedAt: '2026-11-30T04:55:00Z', acknowledgeMinutes: 25, firstResponseAt: '2026-11-30T05:10:00Z',
      investigationAt: null, investigationMinutes: null, resolvedAt: null, waitingMinutes: 120, escalated: false,
      coverage: { start: '10:00', end: '19:00', allDays: false } }} />
  </div>
);
(window as any).mountCard = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-4xl"><TicketSlaCard /></div>);

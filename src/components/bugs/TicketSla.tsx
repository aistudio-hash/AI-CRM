import React from 'react';
import type { DevBugSla, DevBugSlaBrief } from '../../../shared/contracts';
import { bugWhen } from './bugUi';
import { SLA_TARGET_LABEL, SLA_TONE_CLASS, slaMinutes, slaReplyBadge } from './ticketSlaText';

/** The reply clock on a row of the team's list (20270412000900); nothing before the migration or for old tickets */
export const SlaBadge: React.FC<{ sla?: DevBugSlaBrief | null }> = ({ sla }) => {
  const b = slaReplyBadge(sla);
  if (!b) return null;
  return <span className={`rounded-full border px-2 font-semibold ${SLA_TONE_CLASS[b.tone]}`} data-testid="bug-row-sla">{b.text}</span>;
};

const STATE_TEXT: Record<string, string> = { DUE: 'running', DUE_SOON: 'running, three quarters gone', OVERDUE: 'past the target', MET: 'met', MISSED: 'missed', NONE: '–' };

/** Every measure of a ticket, for the team (the reporter never sees it) */
export const TicketSlaPanel: React.FC<{ sla?: DevBugSla | null }> = ({ sla }) => {
  if (!sla) return null;
  const at = (iso: string | null, minutes: number | null) => (iso ? `${bugWhen(iso)} (${slaMinutes(minutes)} in)` : 'Not yet');
  return (
    <section className="rounded-lg border border-slate-200 p-3" data-testid="bug-sla" aria-label="Reply target">
      <h3 className="text-xs font-bold uppercase text-slate-500 mb-1">Reply target</h3>
      <p className="text-xs text-slate-500 mb-2">
        {SLA_TARGET_LABEL[sla.targetKey] ?? sla.targetKey}: a reply within {slaMinutes(sla.responseTargetMinutes)} of working time
        ({sla.coverage.start} to {sla.coverage.end}{sla.coverage.allDays ? ', every day' : ', working days'}). A target, not a promise.
      </p>
      <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-500">Reply</dt>
        <dd>{slaMinutes(sla.responseMinutes)} of {slaMinutes(sla.responseTargetMinutes)}: {STATE_TEXT[sla.responseState] ?? sla.responseState}{sla.escalated ? ' · the lead was told' : ''}</dd>
        <dt className="text-slate-500">Acknowledged</dt><dd>{at(sla.acknowledgedAt, sla.acknowledgeMinutes)}</dd>
        <dt className="text-slate-500">First reply</dt><dd>{at(sla.firstResponseAt, sla.firstResponseAt ? sla.responseMinutes : null)}</dd>
        <dt className="text-slate-500">Investigation</dt><dd>{at(sla.investigationAt, sla.investigationMinutes)}</dd>
        <dt className="text-slate-500">Waiting for the reporter</dt><dd>{slaMinutes(sla.waitingMinutes)}</dd>
        {sla.resolutionTargetMinutes != null && (
          <>
            <dt className="text-slate-500">Resolution</dt>
            <dd>{slaMinutes(sla.resolutionMinutes)} of {slaMinutes(sla.resolutionTargetMinutes)}: {STATE_TEXT[sla.resolutionState] ?? sla.resolutionState}</dd>
          </>
        )}
      </dl>
    </section>
  );
};

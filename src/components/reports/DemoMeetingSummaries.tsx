import React from 'react';
import type { DemoMeeting } from '../../../shared/contracts';
import { dateLabel, timeLabel } from './reportUi';

const QUOTE: Record<string, string> = { DRAFT: 'Draft', FINAL: 'Prepared, not sent', SENT: 'Sent', ACCEPTED: 'Accepted', REJECTED: 'Rejected', EXPIRED: 'Expired' };
const Part: React.FC<{ label: string; text: string | null }> = ({ label, text }) => text ? (
  <div><h5 className="text-[11px] font-semibold text-slate-500">{label}</h5><p className="whitespace-pre-line break-words text-slate-800">{text}</p></div>
) : null;

/** Demo Meeting Summary, client by client: beside a submitted daily report and in HR's Employee Performance (20270607000200). Reading only. */
export const DemoMeetingSummaries: React.FC<{ items: DemoMeeting[]; showAssociate?: boolean }> = ({ items, showAssociate }) => (
  <ul className="space-y-2" data-testid="demo-meeting-summaries">
    {items.map(m => (
      <li key={m.demoId} className="rounded-lg border border-slate-200 bg-white">
        <details>
          <summary className="cursor-pointer px-3 py-2 text-xs text-slate-600">
            <b className="text-sm text-slate-900">{m.businessName || m.clientName || 'Client'}</b>{m.businessName && m.clientName ? ` · ${m.clientName}` : ''}
            {' · '}{timeLabel(m.actualStart ?? m.scheduledStart)}
            {' · '}{m.durationSeconds == null ? 'duration not recorded' : `${Math.max(1, Math.round(m.durationSeconds / 60))} min`}
            {showAssociate && m.businessAssociate ? ` · ${m.businessAssociate.name}` : ''}
            {' · '}Quotation: {m.quotation ? QUOTE[m.quotation.status] ?? m.quotation.status : 'Not prepared'}
          </summary>
          <div className="space-y-2 border-t border-slate-100 px-3 py-2 text-sm">
            {m.summary ? <Part label={m.source === 'MANUAL' ? 'Meeting summary (written by the Business Associate)' : m.edited ? 'Meeting summary (Gemini, edited by the Business Associate)' : 'Meeting summary (Gemini)'} text={m.summary} />
              : <p className="text-xs italic text-slate-500">No meeting notes are available for this demo.</p>}
            <Part label="Client requirements" text={m.requirements} />
            <Part label="Action items" text={m.actionItems} />
            <Part label="Follow-up" text={m.followUp} />
            <p className="text-xs text-slate-500">Next follow-up: {m.nextFollowUp ? dateLabel(m.nextFollowUp) : 'not set'}</p>
          </div>
        </details>
      </li>
    ))}
  </ul>
);

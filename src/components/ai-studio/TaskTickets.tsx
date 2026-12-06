import React, { useEffect, useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import type { AiStudioTaskTicket } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { BUG_STATUS_LABEL, bugWhen } from '../bugs/bugUi';

/**
 * Phase 3b (20270414000700): the tickets this task works on, for the Developers team only. The database answers null to anyone else
 * (the Managing Director opens every task but reads no ticket, D8) and before the migration; then nothing is shown. Search the Bugs page
 * by the reference to open a ticket.
 */
export const TaskTickets: React.FC<{ taskId: string; version?: unknown }> = ({ taskId, version }) => {
  const [tickets, setTickets] = useState<AiStudioTaskTicket[] | null>(null);
  useEffect(() => {
    let live = true;
    aiStudioApi.taskTickets(taskId).then(x => { if (live) setTickets(Array.isArray(x) ? x : null); }, () => { if (live) setTickets(null); });
    return () => { live = false; };
  }, [taskId, version]);
  if (!tickets || tickets.length === 0) return null;
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="task-tickets" aria-label="Tickets this task works on">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-500"><LifeBuoy className="w-3.5 h-3.5" aria-hidden /> Tickets ({tickets.length})</h3>
      <ul className="space-y-1">
        {tickets.map(t => (
          <li key={t.id} className="text-sm">
            <span className="font-mono font-semibold text-slate-800">{t.reference}</span> <span className="text-slate-700">{t.title}</span>
            <div className="text-xs text-slate-500">
              {BUG_STATUS_LABEL[t.status] ?? t.status} · {t.priority.charAt(0) + t.priority.slice(1).toLowerCase()}{t.department ? ` · ${t.department}` : ''} · reported {bugWhen(t.createdAt)}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
};

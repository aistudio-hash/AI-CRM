import React, { useEffect, useState } from 'react';
import type { FieldLeadMyAddedItem, FieldLeadMyAddedList } from '../../../shared/contracts';
import { ApiError, errorMessage } from '../../lib/api/client';
import { fieldVisitApi } from '../../lib/api/endpoints';
import { listenToTables } from '../../lib/realtimeShared';
import { PageTitle } from '../layout/shell';
import { Card, ErrorBanner, Pager, Pill, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, dateTimeText } from '../telecaller/ui';

/**
 * Appointo › My appointments for a Sales Executive (Appointo V1, docs/superpowers/specs/2026-12-08-appointo-design.md): the demos booked for
 * the leads they added in the field, with the time, the presenter, the status and the meeting link. Read only: the Sales Executive is the
 * creator, never the presenter, and the database lists only the leads they created (field_lead_my_added, status DEMO).
 */
const LIFECYCLE: Record<string, string> = {
  SCHEDULED: 'Scheduled', IN_PROGRESS: 'In progress', COMPLETED: 'Completed', FOLLOW_UP_REQUIRED: 'Done, follow-up required', CONVERTED: 'Done, converted',
  NOT_INTERESTED: 'Done, not interested', RESCHEDULED: 'Rescheduled', CANCELLED: 'Cancelled', CUSTOMER_DID_NOT_ATTEND: 'Missed by the customer'
};
const live = (r: FieldLeadMyAddedItem) => !!r.demo && (r.demo.status === 'SCHEDULED' || r.demo.status === 'RESCHEDULED');

export const MyAppointmentsPage: React.FC = () => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<FieldLeadMyAddedList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = () => setTick(t => t + 1);

  useEffect(() => {
    let gone = false;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        let res: FieldLeadMyAddedList;
        try {
          res = await fieldVisitApi.myAddedLeads({ status: 'DEMO', page, pageSize });
        } catch (err) {
          // before migration 20270423000100 the database does not know DEMO: show this page's leads that have a demo
          if (!(err instanceof ApiError) || !/Unknown status/i.test(err.message)) throw err;
          const all = await fieldVisitApi.myAddedLeads({ status: 'ALL', page, pageSize });
          res = { ...all, items: all.items.filter(r => r.demo) };
        }
        if (!gone) setData(res);
      } catch (err) {
        if (!gone) setError(errorMessage(err));
      } finally {
        if (!gone) setLoading(false);
      }
    })();
    return () => { gone = true; };
  }, [page, pageSize, tick]);
  useEffect(() => setPage(1), [pageSize]);
  // the presenter's outcome, a reschedule or a cancellation shows here without a refresh: whoever added the lead is notified of each
  useEffect(() => { try { return listenToTables(['notifications', 'ba_demos', 'ba_contacts'], reload); } catch { return undefined; } }, []);

  return (
    <div className="space-y-5" data-testid="my-appointments">
      <PageTitle title="My appointments" subtitle="The demos booked for the leads you added. The Business Associate who presents is chosen by the system." />
      <Card className="overflow-hidden">
        {error && <div className="p-4"><ErrorBanner message={error} onRetry={reload} /></div>}
        {loading && !data ? (
          <Spinner />
        ) : data && data.items.length === 0 ? (
          <EmptyState title="No appointments yet">When a demo is booked for a lead you added, it appears here.</EmptyState>
        ) : data ? (
          <>
            <ul className="divide-y divide-slate-100">
              {data.items.map(r => (
                <li key={r.leadId} className="p-4 flex flex-wrap items-start justify-between gap-3" data-testid="my-appointment-row">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 break-words">{r.name}</span>
                      {r.demo && <Pill tone={r.demo.status === 'CANCELLED' ? 'slate' : r.demo.status === 'COMPLETED' ? 'green' : 'indigo'}>{LIFECYCLE[r.demo.lifecycle] ?? r.demo.lifecycle}</Pill>}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 break-words">{[r.company, r.phone].filter(Boolean).join(' · ') || '-'}</div>
                    {r.demo && (
                      <div className="text-xs text-slate-700 mt-1 space-y-0.5">
                        <div>{dateTimeText(r.demo.startsAt)}</div>
                        <div>Presenter: {r.demo.presenter ?? 'Not assigned yet'}{r.businessAssociate && r.businessAssociate !== r.demo.presenter ? ` · Client's Business Associate: ${r.businessAssociate}` : ''}</div>
                      </div>
                    )}
                  </div>
                  {live(r) && r.demo?.meetingLink && /^https?:\/\//i.test(r.demo.meetingLink) && (
                    <a href={r.demo.meetingLink} target="_blank" rel="noopener noreferrer" className="min-h-[44px] inline-flex items-center rounded-xl border border-slate-200 px-3 text-sm font-semibold text-indigo-700"
                      aria-label={`Open the meeting link for ${r.name}`}>
                      Meeting link
                    </a>
                  )}
                </li>
              ))}
            </ul>
            <Pager page={page} pageSize={pageSize} total={data.total} noun="appointments" onPage={setPage} onPageSize={setPageSize} />
          </>
        ) : null}
      </Card>
    </div>
  );
};

export default MyAppointmentsPage;

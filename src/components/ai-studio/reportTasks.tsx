import React from 'react';
import type { AiStudioHrReview, AiStudioHrTask, AiStudioTaskStatus } from '../../../shared/contracts';
import { TableWrap, dateText, dateTimeText } from './ui';

/** The day (India) of a moment: what "due today" and "overdue" are compared with. */
export const indiaDay = (iso: string) => new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

/** Where a task stands against its deadline on a day: today in the form, the day of the submission in a report. */
export type DeadlineStatus = 'On track' | 'Due today' | 'Overdue' | 'Completed' | 'Cancelled' | 'No deadline';
export function deadlineStatus(t: { dueDate?: string | null; progress: number | null; status: AiStudioTaskStatus | null; completed?: boolean }, day: string): DeadlineStatus {
  if (t.completed || t.status === 'COMPLETED' || t.progress === 100) return 'Completed';
  if (t.status === 'CANCELLED') return 'Cancelled';
  if (!t.dueDate) return 'No deadline';
  return t.dueDate < day ? 'Overdue' : t.dueDate === day ? 'Due today' : 'On track';
}
const STYLE: Record<DeadlineStatus, string> = {
  'On track': 'bg-blue-50 text-blue-700', 'Due today': 'bg-amber-50 text-amber-800', Overdue: 'bg-rose-50 text-rose-700', Completed: 'bg-emerald-50 text-emerald-700',
  Cancelled: 'bg-slate-100 text-slate-600', 'No deadline': 'bg-slate-100 text-slate-600'
};
export const DeadlineBadge: React.FC<{ status: DeadlineStatus }> = ({ status }) => (
  <span className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${STYLE[status]}`}>{status}</span>
);

/** A report's tasks: Assigned task | Deadline | Progress | Status, as they were when it was submitted. */
export const ReportTaskTable: React.FC<{ tasks: AiStudioHrTask[]; day: string }> = ({ tasks, day }) => tasks.length === 0
  ? <p className="text-sm text-slate-500">No specific task.</p>
  : (
    <div className="rounded-xl border border-slate-200 overflow-hidden">
      <TableWrap>
        <table className="w-full text-xs sm:text-sm" data-testid="report-task-table">
          <thead className="border-b border-slate-100 text-left text-[11px] sm:text-xs text-slate-500">
            <tr>{['Assigned task', 'Deadline', 'Progress', 'Status'].map(h => <th key={h} className="px-1.5 sm:px-4 py-2 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-700">
            {tasks.map((t, i) => (
              <tr key={`${t.taskId}-${i}`} className="align-top">
                <td className="px-1.5 sm:px-4 py-2.5 min-w-[5rem]">
                  <span className="font-semibold text-slate-900 break-words">{t.title}</span>
                  {t.assignedAt && <span className="block text-xs text-slate-500">Assigned {dateText(indiaDay(t.assignedAt))}</span>}
                </td>
                <td className="px-1.5 sm:px-4 py-2.5">{t.dueDate ? dateText(t.dueDate) : 'None'}</td>
                <td className="px-1.5 sm:px-4 py-2.5 tabular-nums">{t.progress ?? 0}%</td>
                <td className="px-1.5 sm:px-4 py-2.5"><DeadlineBadge status={deadlineStatus(t, day)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );

/** HR's reviews of a report, oldest first, with who wrote each and when. */
export const HrReviewList: React.FC<{ reviews: AiStudioHrReview[] }> = ({ reviews }) => (
  <ul className="space-y-2" data-testid="hr-review-list">
    {reviews.map(v => (
      <li key={v.id} className="rounded-xl bg-slate-50 px-3 py-2">
        <p className="text-sm text-slate-800 whitespace-pre-wrap break-words">{v.note}</p>
        <p className="mt-0.5 text-xs text-slate-500">{v.reviewerName} · {dateTimeText(v.createdAt)}</p>
      </li>
    ))}
  </ul>
);

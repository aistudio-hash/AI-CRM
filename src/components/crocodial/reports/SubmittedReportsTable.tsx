import React from 'react';
import { Download, Eye } from 'lucide-react';
import type { CrocSubmittedReport } from '../../../../shared/contracts';
import { DIVISION_LABEL, istDateTime, periodText, submitterRole } from './format';
import { ui } from '../ui';

/**
 * The list of submitted Crocodial activity reports, with the columns the brief asks for:
 * Department | Division | Reporting Period | Submitted By | Designation (OH / DH) | Submitted On | Actions (View / Download).
 * Used by HR's Crocodial Activity page and by the sender's own history. Times are India time.
 */
export const SubmittedReportsTable: React.FC<{
  items: CrocSubmittedReport[];
  onView: (r: CrocSubmittedReport) => void;
  onDownload: (r: CrocSubmittedReport) => void;
  busyId?: string | null;
  /** HR's page groups the rows under a department heading itself, so it hides the repeated department name */
  label?: string;
}> = ({ items, onView, onDownload, busyId, label = 'Submitted Crocodial activity reports' }) => (
  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
    <table className="w-full text-left text-xs" aria-label={label} data-testid="croc-reports-table">
      <thead className="bg-slate-50 text-[11px] uppercase text-slate-500">
        <tr>{['Department', 'Division', 'Reporting Period', 'Submitted By', 'Designation', 'Submitted On', 'Actions'].map(h => <th key={h} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{h}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {items.map(r => (
          <tr key={r.id} data-testid="croc-report-row">
            <td className="px-3 py-2 font-semibold text-slate-800">{r.department}</td>
            <td className="px-3 py-2">{DIVISION_LABEL[r.division]}</td>
            <td className="whitespace-nowrap px-3 py-2">
              {periodText(r.periodStart, r.periodEnd)}
              {r.periodPreset ? <span className="block text-[11px] text-slate-500">{r.periodPreset}</span> : null}
              {r.employeeFilterName || r.designationFilter ? <span className="block text-[11px] text-slate-500">{r.employeeFilterName ? `Employee: ${r.employeeFilterName}` : `Designation filter applied`}</span> : null}
            </td>
            <td className="px-3 py-2">{r.submittedBy}</td>
            <td className="px-3 py-2"><span title={submitterRole(r.submittedDesignation)} className="inline-flex h-5 items-center rounded-full bg-indigo-50 px-2 text-[11px] font-bold text-indigo-700">{r.submittedDesignation}</span></td>
            <td className="whitespace-nowrap px-3 py-2">{istDateTime(r.submittedAt)}</td>
            <td className="px-3 py-2">
              <div className="flex gap-1.5">
                <button type="button" className={ui.btn.secondarySm} onClick={() => onView(r)} disabled={busyId === r.id} aria-label={`View the ${r.department} ${DIVISION_LABEL[r.division]} report`}>
                  <Eye className="h-3.5 w-3.5" aria-hidden /> View
                </button>
                <button type="button" className={ui.btn.secondarySm} onClick={() => onDownload(r)} disabled={busyId === r.id} aria-label={`Download the ${r.department} ${DIVISION_LABEL[r.division]} report`}>
                  <Download className="h-3.5 w-3.5" aria-hidden /> Download
                </button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
export default SubmittedReportsTable;

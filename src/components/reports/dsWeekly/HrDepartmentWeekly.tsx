import React from 'react';
import { DswForwardedReports } from './DswForwardedReports';

/** HR > Reports > Department Weekly Reports (20270328000100): the weekly reports forwarded to HR, for the HR members named to receive them. */
const HrDepartmentWeekly: React.FC = () => (
  <div className="p-4 sm:p-6 space-y-4 max-w-7xl mx-auto" data-testid="hr-department-weekly">
    <header>
      <h1 className="text-xl font-bold text-slate-900">Department Weekly Reports</h1>
      <p className="text-sm text-slate-500">The weekly reports the Department Heads forwarded to HR. Open a report, download it, add HR remarks and mark it reviewed.</p>
    </header>
    <DswForwardedReports viewer="HR" />
  </div>
);
export default HrDepartmentWeekly;

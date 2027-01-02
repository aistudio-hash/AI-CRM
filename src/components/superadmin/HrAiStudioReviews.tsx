import React, { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { HrPageHeader } from '../hr/hrUi';
import { ReportList } from '../hr/mdReports/ReportList';
import { DailyReportReviews } from '../hr/DailyReportReviews';
import { Tabs } from '../tasks/head/headParts';

type View = 'sent' | 'all';

/**
 * Super Admin > HR Reviews of AI Studio (20270719000100): the reports HR sent (the daily reports as a PDF grouped by team and employee, or any Excel,
 * CSV, PDF or Google Sheet link), newest first. The second view is every AI Studio daily report, filtered by team and employee, with View Report and PDF.
 */
const HrAiStudioReviews: React.FC = () => {
  const [view, setView] = useState<View>('sent');
  return (
    <div className="space-y-6">
      <HrPageHeader icon={ClipboardCheck} title="HR Reviews of AI Studio" subtitle="The reports HR sent you. A report is marked as seen when you open or download it." />
      <Tabs<View> label="Report views" value={view} options={[{ id: 'sent', label: 'Sent by HR' }, { id: 'all', label: 'By team and employee' }]} onChange={setView} />
      {view === 'sent' ? <ReportList view="received" /> : <DailyReportReviews forward={false} />}
    </div>
  );
};
export default HrAiStudioReviews;

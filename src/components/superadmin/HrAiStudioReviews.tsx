import React from 'react';
import { ClipboardCheck } from 'lucide-react';
import { HrPageHeader } from '../hr/hrUi';
import { ReportList } from '../hr/mdReports/ReportList';

/** Super Admin > HR Reviews of AI Studio (20270719000100): the reports HR sent (Excel, CSV, PDF or a Google Sheet link), newest first. */
const HrAiStudioReviews: React.FC = () => (
  <div className="space-y-6">
    <HrPageHeader icon={ClipboardCheck} title="HR Reviews of AI Studio" subtitle="The reports HR sent you. A report is marked as seen when you open or download it." />
    <ReportList view="received" />
  </div>
);
export default HrAiStudioReviews;

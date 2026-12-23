import React from 'react';
import { createRoot } from 'react-dom/client';
import { MeetingNotesPage } from '../../../src/components/business-associate/MeetingNotesPage';
import { BaDailyDemoReport } from '../../../src/components/reports/BaDailyDemoReport';
import { DailyReportForm } from '../../../src/components/reports/DailyReportForm';
import { ReportBox } from '../../../src/components/reports/hierarchy/dailyReportUi';
import { HrEmployeePerformance } from '../../../src/components/crocodial/reports/HrEmployeePerformance';
import './withAppFeedback';

const w = window as any;
w.went = [];
const show = (el: React.ReactNode) => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl">{el}</div>);
w.mountNotes = () => show(<MeetingNotesPage go={(p, t) => w.went.push([p, t])} />);
w.mountForm = () => show(<DailyReportForm kind="MEMBER" businessAssociate={w.__profile.salesSubRole === 'BUSINESS_ASSOCIATE'} reportsTo={['Lead']} onDone={() => undefined} />);
w.mountDemoReport = () => show(<BaDailyDemoReport reportsTo={['Lead']} visibleTo={['Lead', 'Head']} reloadKey={0} onSent={() => w.went.push('sent')} />);
w.mountReport = () => show(<ReportBox reportId="33333333-3333-4333-8333-333333333333" onClose={() => undefined} />);
w.mountHr = () => show(<HrEmployeePerformance />);

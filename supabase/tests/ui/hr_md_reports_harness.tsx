// Mounts the HR menu with Submit Reports to Super Admin, and the Super Admin's HR Reviews of AI Studio, for ui_hr_md_reports.test.mjs.
import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Sidebar, type ActiveTab } from '../../../src/components/layout/Sidebar';
import SubmitReports from '../../../src/components/hr/mdReports/SubmitReports';
import HrAiStudioReviews from '../../../src/components/superadmin/HrAiStudioReviews';
import './withAppFeedback';

const Hr: React.FC = () => {
  const [tab, setTab] = useState<ActiveTab>('dashboard');
  return <div className="flex"><Sidebar activeTab={tab} onSelectTab={setTab} departmentId="hr" /><main className="flex-1 min-w-0 p-4">{tab === 'hr_submit_reports' ? <SubmitReports /> : <p>Home</p>}</main></div>;
};
let root: Root | null = null;
(window as any).mount = (what: 'hr' | 'form' | 'sa') => {
  root?.unmount();
  root = createRoot(document.getElementById('root')!);
  root.render(what === 'hr' ? <Hr /> : what === 'form' ? <main className="p-4"><SubmitReports /></main> : <main className="p-4"><HrAiStudioReviews /></main>);
};

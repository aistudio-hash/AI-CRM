import React from 'react';
import { createRoot } from 'react-dom/client';
import { useWorkTasks } from '../../../src/lib/workTasks';
import { HeadReports } from '../../../src/components/tasks/head/HeadReports';
import './withAppFeedback';

/**
 * The real useWorkTasks hook and the real Task Reports page (HeadReports), over the stand-in Supabase client of task_management_stubs.ts: the tables
 * (window.__tables) hold what the signed-in person's row-level security lets `profiles` list, and window.__named is what work_task_people() adds
 * (20270509000200). The lists the hook returns are shown as text so the test can read them.
 */
const w = window as any;
let root: ReturnType<typeof createRoot> | null = null;
const Page: React.FC = () => {
  const data = useWorkTasks();
  if (data.loading) return <p>Loading…</p>;
  return (
    <div className="p-4">
      <HeadReports data={data} />
      <p data-testid="people-ids">{data.people.map(p => p.id).join(',')}</p>
      <p data-testid="directory-ids">{data.directory.map(p => p.id).join(',')}</p>
    </div>
  );
};
w.mount = () => { root?.unmount(); root = createRoot(document.getElementById('root')!); root.render(<Page />); };

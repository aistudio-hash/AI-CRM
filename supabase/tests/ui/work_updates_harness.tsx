import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { MyUpdateRequests, TaskWorkUpdates, WorkUpdatesPanel } from '../../../src/components/tasks/WorkUpdates';
import './withAppFeedback';

// One root at a time: the previous screen is removed and the new one is in the page (still loading) when the call returns. A new root on the same container each
// time left the old screen's content on show until the new one was committed, so a test that waited for text of the screen it had just opened could be satisfied
// by the old one and then read the new one before its data had arrived (failed on a slow CI machine only).
let current: Root | null = null;
const show = (node: React.ReactNode) => {
  current?.unmount();
  current = createRoot(document.getElementById('root')!);
  flushSync(() => current!.render(node));
};
(window as any).mountManager = () => show(<div className="p-4 max-w-4xl"><WorkUpdatesPanel /></div>);
(window as any).mountEmployee = () => show(<div className="p-4 max-w-4xl"><MyUpdateRequests /></div>);
(window as any).mountTask = (taskId: string) => show(<div className="p-4 max-w-4xl"><TaskWorkUpdates taskId={taskId} assigneeName="Nina Member" startOpen /></div>);

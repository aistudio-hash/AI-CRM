import React from 'react';
import { createRoot } from 'react-dom/client';
import { OperationsAssign } from '../../../src/components/tasks/head/TaskHierarchy';
import './withAppFeedback';

/** The Operations Head's Assign page (the form and "Tasks you assigned"), with the tasks put in window.__state.ops first. */
(window as any).mountOps = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-6xl"><OperationsAssign /></div>);

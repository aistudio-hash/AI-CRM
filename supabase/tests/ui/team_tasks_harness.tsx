import React from 'react';
import { createRoot } from 'react-dom/client';
import { OperationsAssign } from '../../../src/components/tasks/head/TaskHierarchy';
import { setRealtimePacingForTests } from '../../../src/lib/realtimeShared';
import './withAppFeedback';

// live changes arrive at once in the test (the app paces them 0.4 to 2 seconds)
setRealtimePacingForTests({ delay: () => 5, setTimer: (fn, ms) => { setTimeout(fn, ms); }, isHidden: () => false, onVisible: () => () => undefined });
(window as any).mount = () => createRoot(document.getElementById('root')!).render(<div className="p-4"><OperationsAssign /></div>);

import React from 'react';
import { createRoot } from 'react-dom/client';
import { OperationsAssign } from '../../../src/components/tasks/head/TaskHierarchy';
import { setRealtimePacingForTests } from '../../../src/lib/realtimeShared';
import './withAppFeedback';
import { watchOverlays } from '../../../src/lib/overlayScrollLock';
import { lockScroll } from '../../../src/lib/scrollLock';

// the real app starts this in main.tsx: any full-screen pop-up also locks the page, and the two locks must not fight
watchOverlays();
(window as any).lockScroll = lockScroll;

// live changes arrive at once in the test (the app paces them 0.4 to 2 seconds)
setRealtimePacingForTests({ delay: () => 5, setTimer: (fn, ms) => { setTimeout(fn, ms); }, isHidden: () => false, onVisible: () => () => undefined });
(window as any).mount = () => createRoot(document.getElementById('root')!).render(<div className="p-4"><OperationsAssign /></div>);

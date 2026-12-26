import React from 'react';
import { createRoot } from 'react-dom/client';
import { MeetingWorkspace } from '../../../src/components/business-associate/MeetingWorkspace';
import { meetJoinPressed, useMeetAssistantConnection } from '../../../src/lib/meetAssistant';
import './withAppFeedback';

const App: React.FC = () => { useMeetAssistantConnection('b1'); return <div className="p-4 max-w-6xl"><MeetingWorkspace /></div>; };
(window as any).join = meetJoinPressed;
(window as any).mount = () => createRoot(document.getElementById('root')!).render(<App />);

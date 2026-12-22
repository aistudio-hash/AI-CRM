import React from 'react';
import { createRoot } from 'react-dom/client';
import { VoiceTests } from '../../../src/components/hr-recruiter/VoiceTests';
import './withAppFeedback';

/** The "Voice test" section of a candidate's Assessment Results (Recruiter portal). */
(window as any).mountVoice = () => createRoot(document.getElementById('root')!).render(<div className="p-3"><VoiceTests applicationId="app-1" /></div>);

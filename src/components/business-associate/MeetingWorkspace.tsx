import React, { useState } from 'react';
import { PageTitle } from '../layout/shell';
import { Tabs } from '../tasks/head/headParts';
import { MeetingActivity } from './MeetingActivity';
import { MeetingSummaryPage } from './MeetingSummaryPage';

/** AI Meeting Summary: the meetings that arrive by themselves (Meeting activity), and the phase 1 page for a transcript that is pasted in. */
export const MeetingWorkspace: React.FC = () => {
  const [tab, setTab] = useState<'activity' | 'paste'>('activity');
  return (
    <div className="space-y-5">
      {tab === 'activity' && <PageTitle title="AI Meeting Summary" subtitle="Your demos in Google Meet: real duration, transcript and summary, written by the CRM's own engine." />}
      <Tabs label="AI Meeting Summary" value={tab} options={[{ id: 'activity', label: 'Meeting activity' }, { id: 'paste', label: 'Paste a transcript' }]} onChange={setTab} />
      {tab === 'activity' ? <MeetingActivity /> : <MeetingSummaryPage />}
    </div>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import type { GoogleCalendarStatus } from '../../../shared/contracts';
import { meetingsApi } from '../../lib/api/meetings';
import { openGoogleCalendarSettings } from '../meetings/meetingEvents';

/**
 * The joining link of a Business Associate demo, as the Business Associate and the Telecaller see it (20270430000100).
 *
 * An online demo gets its Google Meet link from the presenting Business Associate's own Google Calendar, a few seconds after it is booked.
 * Until then the cell says "Meet link pending"; to a Business Associate whose Google is not connected it says why, with a way to connect.
 * An in-person demo has no link and never shows "pending".
 */
export interface DemoMeetLinkProps {
  demo: { mode: 'ONLINE' | 'IN_PERSON'; meetingLink: string | null } | null | undefined;
  /** a demo that is still to happen (scheduled / confirmed / in progress); a finished or cancelled one shows nothing */
  live: boolean;
  viewer: 'ba' | 'telecaller';
  /** the viewer's own Google Calendar (Business Associate only); null while it is loading or could not be read */
  google?: GoogleCalendarStatus | null;
  /** a row of a table: shorter labels, no wrapping */
  compact?: boolean;
}

export const DemoMeetLink: React.FC<DemoMeetLinkProps> = ({ demo, live, viewer, google, compact }) => {
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 2500);
    return () => clearTimeout(t);
  }, [copied]);

  if (!demo || !live) return <span className="text-slate-400">-</span>;
  if (demo.mode === 'IN_PERSON') return <span className="text-slate-600 whitespace-nowrap">In person</span>;
  const link = demo.meetingLink;
  if (link) {
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(link);
        setCopied('ok');
      } catch {
        setCopied('failed');
      }
    };
    return (
      <span className={`inline-flex items-center gap-2 ${compact ? 'whitespace-nowrap' : 'flex-wrap'}`}>
        <a href={link} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline font-medium whitespace-nowrap">Join Google Meet</a>
        <button type="button" onClick={() => void copy()} className="text-xs text-slate-600 hover:text-slate-900 underline whitespace-nowrap" aria-label="Copy Meeting Link">
          {copied === 'ok' ? 'Copied' : 'Copy Meeting Link'}
        </button>
        {copied === 'failed' && <span role="status" className="text-xs text-slate-600 break-all">{link}</span>}
        {copied === 'ok' && <span role="status" className="sr-only">Meeting link copied</span>}
      </span>
    );
  }
  if (viewer === 'ba' && google && google.configured && !google.connected) {
    return (
      <button type="button" onClick={openGoogleCalendarSettings} className="text-amber-700 hover:underline text-left font-medium">
        No Meet link yet: connect Google
      </button>
    );
  }
  return <span className="text-slate-500 whitespace-nowrap" title="The Google Meet link appears here a few seconds after the demo is booked.">Meet link pending</span>;
};

/** The signed-in person's Google Calendar connection (the Meetings API); null while loading or when it cannot be read. */
export function useMyGoogleCalendar(enabled = true): GoogleCalendarStatus | null {
  const [google, setGoogle] = useState<GoogleCalendarStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    meetingsApi.google().then(g => { if (live) setGoogle(g); }).catch(() => { if (live) setGoogle(null); });
    return () => { live = false; };
  }, [enabled]);
  return google;
}

/** On the Business Associate's dashboard: their online demos cannot get a Meet link until their own Google Calendar is connected. */
export const DemoGoogleBanner: React.FC<{ google: GoogleCalendarStatus | null }> = ({ google }) => {
  if (!google || !google.configured || google.connected) return null;
  return (
    <div role="status" data-testid="demo-google-banner" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="flex-1 min-w-[16rem]">
        {google.status === 'NEEDS_RECONNECT' ? 'Google stopped accepting the CRM\'s access to your calendar.' : 'Your Google Calendar is not connected.'}
        {' '}Your online demos get their Google Meet link from your own Google account, so they have no link until you connect it.
      </span>
      <button type="button" onClick={openGoogleCalendarSettings} className="rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold px-3 py-1.5">
        Connect Google Calendar
      </button>
    </div>
  );
};

/**
 * Google creates the Meet link a few seconds after a booking (the sync runs after the response), and the link is stored on the meeting, which
 * the screens' live reload does not watch. While a shown online demo still waits for its link, reload a few times, then stop: this is a short
 * follow-up after a change, not a polling timer. `data` is the screen's loaded data: each new load counts as one try.
 */
export function useMeetLinkFollowUp(waiting: boolean, reload: () => void, data: unknown, tries = 3, everyMs = 10_000) {
  const count = useRef(0);
  useEffect(() => {
    if (!waiting) { count.current = 0; return; }
    if (count.current >= tries) return;
    const t = setTimeout(() => { count.current += 1; reload(); }, everyMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, data]);
}

/** A live online demo that has no Meet link yet. */
export const waitsForMeetLink = (demo: { mode: 'ONLINE' | 'IN_PERSON'; meetingLink: string | null } | null | undefined, live: boolean) =>
  !!demo && live && demo.mode === 'ONLINE' && !demo.meetingLink;

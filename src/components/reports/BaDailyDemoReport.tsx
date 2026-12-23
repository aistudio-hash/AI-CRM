import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { BaDemoReport } from '../../../shared/contracts';
import { conductedOnly } from '../../../shared/baDemoReport';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi } from '../../lib/api/demoNotes';
import { useLatestRequest } from '../../lib/latestRequest';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { DemoDays, DemoFigures, DemoPdfButton, useDemoPeriod, useDemoRefresh } from './DemoMeetingSummaries';
import { longDateLabel } from './reportUi';

/**
 * Daily Reports > Daily Demo Report (20270612000100): the demos the Business Associate conducted and Gemini's notes, date by date and client by client, straight from the
 * records. There is nothing to submit: HR reads the same report (HR > Reports > Business Associate Demo Reports). The only action is correcting the notes.
 */
export const BaDailyDemoReport: React.FC<{ reloadKey?: number }> = ({ reloadKey = 0 }) => {
  const { from, to, valid, picker } = useDemoPeriod('day');
  const [data, setData] = useState<BaDemoReport | null>(null);
  const [error, setError] = useState('');
  const latest = useLatestRequest();
  const load = useCallback(() => {
    if (!valid) return;
    const current = latest();
    demoNotesApi.myReport(from, to).then(r => { if (current()) { setData(r); setError(''); } }, e => { if (current()) setError(errorMessage(e)); });
  }, [from, to, valid, latest]);
  useEffect(() => { setData(null); setError(''); load(); }, [load]);
  useEffect(() => { if (reloadKey) load(); }, [reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useDemoRefresh(load, data?.demos, to);
  const demos = conductedOnly(data?.demos ?? []);

  const single = from === to;
  return (
    <div className="space-y-3" data-testid="ba-demo-report">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-slate-900">{single ? 'Daily Demo Report' : 'Demo Report'}
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700"><RefreshCw className="h-3 w-3" aria-hidden="true" /> Auto-synced</span></h2>
          {valid ? <p className="text-sm text-slate-500">{single ? longDateLabel(from) : `${longDateLabel(from)} - ${longDateLabel(to)}`}{data ? ` · ${data.associate.name}` : ''}</p> : null}
        </div>
        <DemoPdfButton load={() => demoNotesApi.myReportPdf(from, to)} disabled={!demos.length} />
      </div>
      {picker}
      {error ? <ErrorBanner message={error} onRetry={load} /> : null}
      {valid && !data && !error ? <Spinner label="Loading your demos..." /> : null}
      {data?.summary ? (
        <>
          <DemoFigures figures={data.summary} />
          {data.google && data.google !== 'READY' ? <p role="note" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Google Meet notes are not allowed yet. Open Appointo, Meeting notes, and choose Allow meeting notes once.</p> : null}
          {demos.length ? <DemoDays items={demos} showDates={!single} onCorrected={load} />
            : <p className="rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center text-sm text-slate-500">No demos were conducted {single ? 'on this day' : 'in this period'}.</p>}
          {data.demos.length >= 300 ? <p className="text-xs text-amber-700">Only the first 300 demos are listed. Choose a shorter period for the others.</p> : null}
          <p className="text-xs text-slate-500">Automatically updated and available to HR.</p>
        </>
      ) : null}
    </div>
  );
};

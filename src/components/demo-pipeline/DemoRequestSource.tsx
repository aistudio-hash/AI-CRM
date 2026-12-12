import React from 'react';
import { DEMO_REQUEST_SOURCE_LABEL, type DemoRequestInfo, type DemoRequestSource, type DemoRequestSourceKind } from '../../../shared/contracts';
import { dateTimeText } from '../telecaller/ui';

/**
 * Who asked for a demo (migration 20270502000200): a Telecaller or a Sales Executive, kept on the lead's Business Associate contact so that it
 * survives a reassignment. The lead's own source (Field Visit, Crocodial, the Sales Pipeline) is shown beside it and never replaced by it.
 */
const TONE: Record<DemoRequestSourceKind, string> = {
  TELECALLER: 'bg-violet-50 text-violet-700 ring-violet-200',
  SALES_EXECUTIVE: 'bg-teal-50 text-teal-700 ring-teal-200',
  BUSINESS_ASSOCIATE: 'bg-amber-50 text-amber-700 ring-amber-200',
  OTHER: 'bg-slate-100 text-slate-600 ring-slate-200'
};

export const RequestSourceBadge: React.FC<{ request: DemoRequestInfo | null | undefined }> = ({ request }) => {
  if (!request) return null;
  return (
    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ring-1 ring-inset ${TONE[request.source] ?? TONE.OTHER}`}
      data-testid="request-source" data-source={request.source}>
      {request.sourceLabel}
    </span>
  );
};

export type RequestSourceFilter = 'ALL' | DemoRequestSource;
export const RequestSourceSelect: React.FC<{ value: RequestSourceFilter; onChange: (v: RequestSourceFilter) => void; className: string; id?: string }> = ({ value, onChange, className, id = 'request-source-filter' }) => (
  <select id={id} aria-label="Demo request source" className={className} value={value} onChange={e => onChange(e.target.value as RequestSourceFilter)} data-testid="request-source-filter">
    <option value="ALL">All Sources</option>
    {(Object.keys(DEMO_REQUEST_SOURCE_LABEL) as DemoRequestSource[]).map(s => <option key={s} value={s}>{DEMO_REQUEST_SOURCE_LABEL[s]}</option>)}
  </select>
);

const name = (p: { name: string } | null | undefined) => p?.name ?? '-';

/** The whole attribution, for a lead's detail view. */
export const RequestSourceDetails: React.FC<{ request: DemoRequestInfo | null | undefined }> = ({ request }) => {
  if (!request) return null;
  const lg = request.leadGeneration;
  const rows: [string, React.ReactNode][] = [
    ['Request source', <RequestSourceBadge request={request} />],
    ['Lead generation source', lg.recorded && lg.recorded !== lg.channel ? `${lg.channel} (${lg.recorded})` : lg.channel],
    ['Requested by', name(request.requestedBy)],
    ['Designation', request.designation ?? '-'],
    ['Department', name(request.department)],
    ['Original lead creator', name(request.leadCreator)],
    ['Appointment booked by', name(request.bookedBy)],
    ['Requested on', request.requestedAt ? dateTimeText(request.requestedAt) : '-'],
    ['Scheduled for', request.scheduledAt ? dateTimeText(request.scheduledAt) : '-'],
    ['Assigned Business Associate', name(request.presenter)]
  ];
  return (
    <section aria-label="Demo request source" data-testid="request-source-details">
      <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500 mb-2">Demo request source</h3>
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-xs text-slate-500">{k}</dt>
            <dd className="text-slate-800 break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
};

import React, { useMemo } from 'react';
import { ExternalLink } from 'lucide-react';
import type { TrackedPosition } from '../../../shared/contracts';
import { buildTimeline, distanceText, durationText, googleRouteUrl, projectRoute } from '../../services/fieldVisitTimeline';
import { clockText, coordText } from './TrackingBits';

const W = 320;
const H = 200;

/**
 * The location timeline of a field visit: a drawing of the route the positions make (start, end, and where the person stayed), the figures
 * (how long, how far in a straight line, how many positions, how many stays) and the positions in time order. Built only from the positions the
 * phone sent. It is a sketch of the route, not a map: Google Maps draws the roads from the link.
 */
export const RouteTimeline: React.FC<{ locations: TrackedPosition[]; label: string; pingIntervalSeconds?: number }> = ({ locations, label, pingIntervalSeconds }) => {
  const tl = useMemo(() => buildTimeline(locations), [locations]);
  const xy = useMemo(() => projectRoute(tl.points, W, H), [tl.points]);
  const link = useMemo(() => googleRouteUrl(tl.points), [tl.points]);
  const stopAt = useMemo(() => new Map(tl.stops.map(s => [s.firstIndex, s])), [tl.stops]);
  if (tl.points.length === 0) return null;

  const path = xy.map((q, i) => `${i === 0 ? 'M' : 'L'}${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
  const last = tl.points.length - 1;
  const summary = `${label}: ${tl.points.length} position${tl.points.length === 1 ? '' : 's'}, ${durationText(tl.durationMinutes)}, ${distanceText(tl.distanceMeters)} in a straight line, ${tl.stops.length} stay${tl.stops.length === 1 ? '' : 's'}`;

  return (
    <div className="space-y-2.5" data-testid="route-timeline">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        {[
          ['Duration', durationText(tl.durationMinutes)],
          ['Distance', `${distanceText(tl.distanceMeters)} (straight line)`],
          ['Positions', String(tl.points.length)],
          ['Stays', String(tl.stops.length)]
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
            <dt className="text-slate-500">{k}</dt>
            <dd className="font-bold text-slate-800" data-testid={`route-${k.toLowerCase()}`}>{v}</dd>
          </div>
        ))}
      </dl>

      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-48 sm:h-56 rounded-xl border border-slate-200 bg-slate-50" role="img" aria-label={summary} data-testid="route-drawing">
        {tl.points.length > 1 && <path d={path} fill="none" stroke="#6366f1" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />}
        {xy.map((q, i) => (i === 0 || i === last ? null : <circle key={i} cx={q.x} cy={q.y} r="3" fill="#6366f1" />))}
        {tl.stops.map(s => {
          const q = xy[s.firstIndex];
          return q ? <circle key={s.from} cx={q.x} cy={q.y} r="9" fill="#f59e0b" fillOpacity="0.35" stroke="#d97706" strokeWidth="1.5"><title>{`Stayed ${durationText(s.minutes)}`}</title></circle> : null;
        })}
        <circle cx={xy[0].x} cy={xy[0].y} r="6" fill="#16a34a" stroke="#fff" strokeWidth="2" />
        {last > 0 && <circle cx={xy[last].x} cy={xy[last].y} r="6" fill="#dc2626" stroke="#fff" strokeWidth="2" />}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-green-600 align-middle mr-1" aria-hidden="true" />Start</span>
          <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-red-600 align-middle mr-1" aria-hidden="true" />Latest</span>
          <span><span className="inline-block w-2.5 h-2.5 rounded-full bg-amber-400 align-middle mr-1" aria-hidden="true" />Stayed 10 min or more</span>
        </span>
        {link && (
          <a href={link} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 font-semibold text-indigo-600 hover:underline" data-testid="route-google-link">
            Open the route in Google Maps <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
        )}
      </div>
      <p className="text-[11px] text-slate-500">
        {pingIntervalSeconds ? `The phone sends a position about every ${Math.round(pingIntervalSeconds / 60)} minutes while the page is open, so this is a sketch of the route, not every turn. ` : ''}
        Distances are straight lines between positions.
        {locations.length >= 500 ? ' Only the latest 500 positions are shown.' : ''}
      </p>

      <ol className="max-h-64 overflow-y-auto divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-[11px]" aria-label="Location history">
        {tl.points.map((p, i) => {
          const leg = i > 0 ? tl.legs[i - 1] : null;
          const stay = stopAt.get(i);
          return (
            <li key={`${p.recordedAt}-${p.latitude}-${p.longitude}`} className="px-2.5 py-1.5">
              <div className="flex justify-between gap-2">
                <span className="font-mono text-slate-700">{i === 0 ? 'Start · ' : ''}{coordText(p)}</span>
                <span className="text-slate-500">{clockText(p.recordedAt)} · ±{p.accuracyMeters} m</span>
              </div>
              {leg && leg.meters > 0 && <p className="text-slate-500">Moved {distanceText(leg.meters)} in {durationText(leg.minutes)} from the position before.</p>}
              {stay && <p className="font-semibold text-amber-700">Stayed here about {durationText(stay.minutes)}.</p>}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

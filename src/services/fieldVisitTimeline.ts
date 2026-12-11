import type { TrackedPosition } from '../../shared/contracts';
import { distanceMeters } from './fieldVisitTracking';

/**
 * The location timeline of one field visit, worked out from the positions the phone sent: the route in time order, the straight-line distance
 * between positions, how long the visit lasted and where the person stayed. It is built from what was sent and nothing else; it is not a road
 * route (the phone sends a position every few minutes), so the distance is a straight-line minimum, not what an odometer would read.
 * No import of the browser or the API: it is used by the screens and checked by a unit test.
 */
export interface TimelineStop {
  latitude: number;
  longitude: number;
  from: string;
  to: string;
  minutes: number;
  /** Index of the first position of the stay in `VisitTimeline.points`. */
  firstIndex: number;
}
export interface TimelineLeg {
  /** Index of the position the leg starts from. */
  fromIndex: number;
  meters: number;
  minutes: number;
}
export interface VisitTimeline {
  /** Oldest first. */
  points: TrackedPosition[];
  /** Straight-line distance between consecutive positions, ignoring movements smaller than the GPS error. */
  distanceMeters: number;
  /** First position to last position. */
  durationMinutes: number;
  stops: TimelineStop[];
  legs: TimelineLeg[];
}

export interface TimelineOptions {
  /** Positions within this many metres of where a stay began belong to the stay. */
  stayMeters?: number;
  /** A stay needs at least this many minutes between its first and last position. */
  minStayMinutes?: number;
}

const minutesBetween = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60_000));

export function buildTimeline(locations: readonly TrackedPosition[], opts: TimelineOptions = {}): VisitTimeline {
  const stayMeters = opts.stayMeters ?? 100;
  const minStay = opts.minStayMinutes ?? 10;
  // oldest first, and two positions with the same time and place are one
  const sorted = [...locations].sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
  const points = sorted.filter((p, i) => i === 0 || p.recordedAt !== sorted[i - 1].recordedAt || p.latitude !== sorted[i - 1].latitude || p.longitude !== sorted[i - 1].longitude);

  let total = 0;
  const legs: TimelineLeg[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const raw = distanceMeters(a, b);
    // a move smaller than the phone's own error (or 30 m) is GPS drift, not travel
    const moved = raw > Math.max(30, (a.accuracyMeters + b.accuracyMeters) / 2) ? raw : 0;
    total += moved;
    legs.push({ fromIndex: i - 1, meters: Math.round(moved), minutes: minutesBetween(a.recordedAt, b.recordedAt) });
  }

  // stays: consecutive positions that stay within `stayMeters` of the first one of the run
  const stops: TimelineStop[] = [];
  let start = 0;
  for (let i = 1; i <= points.length; i++) {
    const inRun = i < points.length && distanceMeters(points[start], points[i]) <= stayMeters;
    if (inRun) continue;
    const last = points[i - 1];
    const first = points[start];
    if (i - 1 > start && minutesBetween(first.recordedAt, last.recordedAt) >= minStay) {
      const run = points.slice(start, i);
      stops.push({
        latitude: run.reduce((s, p) => s + p.latitude, 0) / run.length,
        longitude: run.reduce((s, p) => s + p.longitude, 0) / run.length,
        from: first.recordedAt,
        to: last.recordedAt,
        minutes: minutesBetween(first.recordedAt, last.recordedAt),
        firstIndex: start
      });
    }
    start = i;
  }

  return {
    points,
    distanceMeters: Math.round(total),
    durationMinutes: points.length > 1 ? minutesBetween(points[0].recordedAt, points[points.length - 1].recordedAt) : 0,
    stops,
    legs
  };
}

export function distanceText(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(meters < 10_000 ? 2 : 1)} km`;
}

export function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * A Google Maps directions link through the route: the first position, the last, and at most `maxWaypoints` evenly chosen positions between
 * them (Google accepts only a few in a link). One position gives a plain "show this place" link. Google draws the roads; we send only what the
 * phone reported.
 */
export function googleRouteUrl(points: readonly Pick<TrackedPosition, 'latitude' | 'longitude'>[], maxWaypoints = 8): string | null {
  if (points.length === 0) return null;
  const at = (p: Pick<TrackedPosition, 'latitude' | 'longitude'>) => `${Number(p.latitude).toFixed(6)},${Number(p.longitude).toFixed(6)}`;
  if (points.length === 1) return `https://www.google.com/maps?q=${at(points[0])}`;
  const middle = points.slice(1, -1);
  const step = middle.length > maxWaypoints ? middle.length / maxWaypoints : 1;
  const waypoints: string[] = [];
  for (let k = 0; k < Math.min(middle.length, maxWaypoints); k++) waypoints.push(at(middle[Math.floor(k * step)]));
  const q = new URLSearchParams({ api: '1', origin: at(points[0]), destination: at(points[points.length - 1]) });
  if (waypoints.length) q.set('waypoints', waypoints.join('|'));
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/** Positions on a flat drawing of `width` x `height` (an equirectangular projection corrected for latitude), with `pad` around them. */
export function projectRoute(points: readonly Pick<TrackedPosition, 'latitude' | 'longitude'>[], width: number, height: number, pad = 18): { x: number; y: number }[] {
  if (points.length === 0) return [];
  const lats = points.map(p => p.latitude);
  const lngs = points.map(p => p.longitude);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  // all positions in one place: draw them in the middle
  if (maxLat - minLat < 1e-9 && maxLng - minLng < 1e-9) return points.map(() => ({ x: width / 2, y: height / 2 }));
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const spanX = Math.max((maxLng - minLng) * k, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const offX = (width - spanX * scale) / 2;
  const offY = (height - spanY * scale) / 2;
  return points.map(p => ({ x: offX + (p.longitude - minLng) * k * scale, y: height - (offY + (p.latitude - minLat) * scale) }));
}

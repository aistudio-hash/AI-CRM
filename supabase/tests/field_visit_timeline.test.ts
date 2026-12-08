// Field Visit location timeline: the route, distance, duration and stays worked out from the positions a phone sent, the ping interval the phone
// follows, how the Live / Stale / Offline label allows for it, and the links and drawing coordinates (src/services/fieldVisitTimeline.ts,
// src/services/fieldVisitTracking.ts).
import { buildTimeline, distanceText, durationText, googleRouteUrl, projectRoute } from '../../src/services/fieldVisitTimeline';
import { freshness, shouldSend } from '../../src/services/fieldVisitTracking';

let passed = 0;
const check = (ok: boolean, name: string) => { if (!ok) { console.error('not ok -', name); process.exit(1); } passed++; console.log('ok -', name); };

const t0 = Date.parse('2026-12-07T05:00:00.000Z');
const min = (m: number) => new Date(t0 + m * 60_000).toISOString();
const p = (lat: number, lng: number, m: number, acc = 10) => ({ latitude: lat, longitude: lng, accuracyMeters: acc, recordedAt: min(m) });

// ---- the ping interval the server sets
check(shouldSend(null, p(18.52, 73.85, 0), 600_000), 'the first position is always sent');
check(!shouldSend(p(18.52, 73.85, 0), p(18.53, 73.85, 5), 600_000), 'with a 10 minute interval, a position after 5 minutes is not sent, even after a long move');
check(shouldSend(p(18.52, 73.85, 0), p(18.52, 73.85, 10), 600_000), 'with a 10 minute interval, a position after 10 minutes is sent, even standing still');
check(shouldSend(p(18.52, 73.85, 0), p(18.5205, 73.85, 0.5)) === true, 'without an interval (older database) a 55 m move is still sent');

// ---- how old a position can be before it reads Stale / Offline
const now = t0 + 60 * 60_000;
const base = { trackingStatus: 'ACTIVE' as const, visitStatus: 'IN_PROGRESS' as const, issue: null, issueAt: null };
const ago = (m: number) => p(18.52, 73.85, 60 - m);
check(freshness({ ...base, lastLocation: ago(9) }, now) === 'STALE', 'without an interval, 9 minutes old is Stale (as before)');
check(freshness({ ...base, lastLocation: ago(9), pingIntervalSeconds: 600 }, now) === 'LIVE', 'with a 10 minute interval, 9 minutes old is still Live');
check(freshness({ ...base, lastLocation: ago(16), pingIntervalSeconds: 600 }, now) === 'STALE', 'with a 10 minute interval, 16 minutes old is Stale');
check(freshness({ ...base, lastLocation: ago(31), pingIntervalSeconds: 600 }, now) === 'OFFLINE', 'with a 10 minute interval, 31 minutes old is Offline');
check(freshness({ ...base, lastLocation: ago(7), pingIntervalSeconds: 300 }, now) === 'LIVE', 'with the default 5 minute interval, 7 minutes old is still Live');
check(freshness({ ...base, lastLocation: ago(8), pingIntervalSeconds: 300 }, now) === 'STALE', 'with a 5 minute interval, 8 minutes old is Stale');
check(freshness({ ...base, lastLocation: ago(16), pingIntervalSeconds: 300 }, now) === 'OFFLINE', 'with a 5 minute interval, 16 minutes old is Offline');
check(!shouldSend(p(18.52, 73.85, 0), p(18.53, 73.85, 4), 300_000) && shouldSend(p(18.52, 73.85, 0), p(18.52, 73.85, 5), 300_000), 'with a 5 minute interval, a position is sent after 5 minutes and not before');
check(freshness({ ...base, lastLocation: ago(1), pingIntervalSeconds: 600, issue: 'TIMEOUT', issueAt: min(59.5) }, now) === 'STALE', 'a reported GPS problem still makes it Stale');

// ---- the timeline
const empty = buildTimeline([]);
check(empty.points.length === 0 && empty.distanceMeters === 0 && empty.durationMinutes === 0 && empty.stops.length === 0, 'no positions: an empty timeline');
const one = buildTimeline([p(18.52, 73.85, 0)]);
check(one.points.length === 1 && one.durationMinutes === 0 && one.legs.length === 0, 'one position: no distance, no duration');

// start (0), 12 minutes at a shop (10, 20 min), a 1.1 km move (30), 20 minutes at another place (40, 50)
const route = [
  p(18.5200, 73.8500, 0), p(18.5201, 73.8501, 10), p(18.5202, 73.8500, 20),
  p(18.5300, 73.8500, 30), p(18.5301, 73.8501, 40), p(18.5300, 73.8502, 50)
];
const tl = buildTimeline([...route].reverse()); // the CRM returns newest first
check(tl.points[0].recordedAt === min(0) && tl.points[5].recordedAt === min(50), 'the route is put in time order');
check(tl.durationMinutes === 50, 'the visit lasted 50 minutes from first to last position');
check(tl.distanceMeters > 1050 && tl.distanceMeters < 1200, 'about 1.1 km between the two places (GPS drift inside a place is not counted): ' + tl.distanceMeters);
check(tl.stops.length === 2, 'two stays are found');
check(tl.stops[0].minutes === 20 && tl.stops[1].minutes === 20, 'each stay lasted 20 minutes');
check(tl.stops[0].firstIndex === 0 && tl.stops[1].firstIndex === 3, 'the stays start at the right positions');
check(tl.legs.length === 5 && tl.legs[2].meters > 1000, 'five legs; the third is the 1.1 km move');
const noDup = buildTimeline([route[0], route[0], route[1]]);
check(noDup.points.length === 2, 'the same position twice is one');
const shortStay = buildTimeline([p(18.5200, 73.8500, 0), p(18.5200, 73.8500, 5), p(18.5300, 73.8500, 15)]);
check(shortStay.stops.length === 0, 'a 5 minute pause is not a stay');
const jitter = buildTimeline([p(18.52, 73.85, 0, 80), p(18.5203, 73.8502, 10, 80)]);
check(jitter.distanceMeters === 0, 'a move smaller than the phone\'s own accuracy counts as zero');

// ---- text, links, drawing
check(distanceText(640) === '640 m' && distanceText(1234) === '1.23 km' && distanceText(15_400) === '15.4 km', 'distance is written in m or km');
check(durationText(45) === '45 min' && durationText(60) === '1 h' && durationText(135) === '2 h 15 min', 'duration is written in min or h');
check(googleRouteUrl([]) === null, 'no link without positions');
check(googleRouteUrl([p(18.52, 73.85, 0)]) === 'https://www.google.com/maps?q=18.520000,73.850000', 'one position: a place link');
const link = googleRouteUrl(route)!;
check(link.startsWith('https://www.google.com/maps/dir/?') && link.includes('origin=18.520000%2C73.850000') && link.includes('destination=18.530000%2C73.850200') && link.includes('waypoints='), 'a route link has the first, the last and waypoints');
const many = Array.from({ length: 100 }, (_, i) => p(18.5 + i * 0.001, 73.85, i));
check((decodeURIComponent(googleRouteUrl(many)!).match(/\|/g) ?? []).length <= 7, 'a long route is cut to at most 8 waypoints');
const xy = projectRoute(route, 300, 200, 18);
check(xy.length === 6 && xy.every(q => q.x >= 18 - 1e-6 && q.x <= 282 + 1e-6 && q.y >= 18 - 1e-6 && q.y <= 182 + 1e-6), 'every position is drawn inside the picture');
check(xy[0].y > xy[3].y, 'north (a larger latitude) is drawn higher up');
const single = projectRoute([p(18.52, 73.85, 0)], 300, 200);
check(single.length === 1 && Math.abs(single[0].x - 150) < 1 && Math.abs(single[0].y - 100) < 1, 'a single position is drawn in the middle');

console.log(`${passed} FIELD VISIT TIMELINE CHECKS PASSED`);

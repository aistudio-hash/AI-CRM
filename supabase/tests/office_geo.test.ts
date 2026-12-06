// Unit test of the office geofence arithmetic shown on Attendance → Offices (src/lib/officeGeo.ts). The database decides (migration
// 20270411000100, supabase/tests/attendance_office_locations_test.sql); the screen's copies must give the same answers for the same cases.
import { combineReadings, distanceM, geofenceVerdict, PIN_READING_MAX_M } from '../../src/lib/officeGeo';

let passed = 0;
const check = (ok: boolean, name: string, extra?: unknown) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exit(1); } passed++; console.log('ok -', name); };

// distance: the same cases as the database test
check(distanceM(18.975002, 73.028838, 18.975002, 73.028838) === 0, 'the same point is 0 m away');
const deg = distanceM(18.975, 73.0288, 18.976, 73.0288);
check(deg > 111.0 && deg < 111.4, '0.001 degree of latitude is about 111 m', deg);
check(Math.round(distanceM(18.9750022, 73.0288381, 18.9747738, 73.0286948)) === 30, 'the two Ulwe listings are 30 m apart');
check(Math.round(distanceM(18.703407, 73.686188, 18.703521, 73.686108)) === 15, 'the two Pune listings are 15 m apart');
check(Math.round(distanceM(18.9500012, 73.0300014, 18.9505012, 73.0300014)) === 56, '0.0005 degree north is 56 m');
check(Math.abs(distanceM(18.975002, 73.028838, 18.703407, 73.686188) - distanceM(18.703407, 73.686188, 18.975002, 73.028838)) < 1e-6, 'distance is symmetric');

// the rule: distance + accuracy inside the radius, accuracy within the largest accepted uncertainty
check(geofenceVerdict(20, 15, 100, 50) === 'WITHIN', '20 m, accuracy 15 m: within');
check(geofenceVerdict(60, 40, 100, 50) === 'WITHIN', 'the exact boundary (60 + 40 = 100) is within');
check(geofenceVerdict(60, 45, 100, 50) === 'UNCERTAIN', '60 m, accuracy 45 m: uncertain');
check(geofenceVerdict(160, 30, 100, 50) === 'OUTSIDE', '160 m, accuracy 30 m: outside');
check(geofenceVerdict(10, 65, 100, 50) === 'LOW_ACCURACY', 'accuracy 65 m: not precise enough');
check(geofenceVerdict(400, 80, 100, 50) === 'OUTSIDE', 'clearly outside even with a poor reading');
check(geofenceVerdict(101, 0, 100, 50) === 'OUTSIDE', '101 m with a perfect reading is outside');
check(geofenceVerdict(0, 50, 100, 50) === 'WITHIN', 'at the pin with exactly the largest accepted uncertainty: within');

// one pin from several on-site readings
const at = (lat: number, lng: number, accuracy: number) => ({ latitude: lat, longitude: lng, accuracy });
check(combineReadings([at(18.95, 73.03, 5), at(18.95, 73.03, 30), at(18.95, 73.03, 40)]) === null, 'fewer than 3 readings within 20 m: no pin');
const pin = combineReadings([at(18.9500, 73.0300, 5), at(18.9502, 73.0300, 10), at(18.9504, 73.0300, 20), at(18.9600, 73.0300, 80)]);
check(!!pin && pin.used === 3 && pin.accuracy === 20, 'the 80 m reading is left out; the pin keeps the worst used accuracy', pin);
// weights 1/25, 1/100, 1/400: the 5 m reading dominates
check(!!pin && Math.abs(pin.latitude - 18.950057) < 0.000002, 'a precise reading counts more', pin);
check(!!pin && pin.longitude === 73.03, 'the longitude is the same when all readings share it', pin);
check(combineReadings([at(18.95, 73.03, PIN_READING_MAX_M), at(18.95, 73.03, PIN_READING_MAX_M), at(18.95, 73.03, PIN_READING_MAX_M)])?.used === 3,
  'readings of exactly 20 m are used');

console.log(`=== ${passed} OFFICE GEOFENCE CHECKS PASSED ===`);

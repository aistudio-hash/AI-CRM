/**
 * Office geofence arithmetic for the screen (no imports, so unit tests run it in Node). The database computes every distance and decides
 * every verdict (private.geo_distance_m, private.geofence_verdict, migration 20270411000100); these copies only explain a reading.
 */
export type GeofenceVerdict = 'WITHIN' | 'OUTSIDE' | 'UNCERTAIN' | 'LOW_ACCURACY';
export interface Reading { latitude: number; longitude: number; accuracy: number }

/** An on-site pin keeps only readings this precise (the database refuses an on-site pin less precise than this). */
export const PIN_READING_MAX_M = 20;

/** Great-circle distance in metres (haversine, the same formula and Earth radius as private.geo_distance_m). */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The geofence rule, as private.geofence_verdict (plan §6.2): distance + accuracy must fit inside the radius. Display only. */
export function geofenceVerdict(distance: number, accuracy: number, radius: number, maxUncertainty: number): GeofenceVerdict {
  if (distance - accuracy > radius) return 'OUTSIDE';
  if (accuracy > maxUncertainty) return 'LOW_ACCURACY';
  if (distance + accuracy <= radius) return 'WITHIN';
  return 'UNCERTAIN';
}

export const VERDICT_TEXT: Record<GeofenceVerdict, string> = {
  WITHIN: 'Within the office radius',
  OUTSIDE: 'Outside the office radius',
  UNCERTAIN: 'Too close to the edge to be sure (the uncertainty crosses the boundary)',
  LOW_ACCURACY: 'Location not precise enough to decide'
};

/**
 * One pin from several on-site readings: only readings within PIN_READING_MAX_M are kept, and their positions are averaged with weights
 * 1/accuracy² (a precise reading counts more). The pin's accuracy is the worst kept reading (conservative). Null when fewer than
 * `minReadings` readings qualify.
 */
export function combineReadings(readings: Reading[], minReadings = 3): (Reading & { used: number }) | null {
  const good = readings.filter(r => r.accuracy <= PIN_READING_MAX_M);
  if (good.length < minReadings) return null;
  let w = 0, lat = 0, lng = 0;
  for (const r of good) {
    const k = 1 / Math.max(1, r.accuracy) ** 2;
    w += k; lat += r.latitude * k; lng += r.longitude * k;
  }
  return {
    latitude: Math.round((lat / w) * 1e6) / 1e6,
    longitude: Math.round((lng / w) * 1e6) / 1e6,
    accuracy: Math.max(...good.map(r => Math.round(r.accuracy))),
    used: good.length
  };
}


import { getSupabase } from '../services/supabaseClient';
import type { GeofenceVerdict, Reading } from './officeGeo';

export { combineReadings, distanceM, geofenceVerdict, PIN_READING_MAX_M, VERDICT_TEXT } from './officeGeo';
export type { GeofenceVerdict, Reading } from './officeGeo';

/**
 * Company office locations (migration 20270411000100; docs/architecture/ATTENDANCE_GEOFENCE_AND_REMOTE_WORK_PLAN.md phase 2).
 * HR staff and the Super Admin read them; the HR Department Head and the Super Admin change them. The database checks every call again,
 * computes every distance and decides every verdict: the helpers below only explain a reading on screen.
 * Offices are not used by Punch In / Punch Out yet.
 */
export type PinStatus = 'UNSET' | 'PENDING_VERIFICATION' | 'VERIFIED';
export type PinMethod = 'ON_SITE_CAPTURE' | 'MAP_ADJUSTED' | 'PUBLIC_LISTING';
export type VerificationMethod = 'ON_SITE' | 'MAP_REVIEW';
export interface PersonRef { id: string; name: string | null }
export interface Office {
  id: string; code: string; name: string; address: string; kind: 'OFFICE' | 'TEMPORARY';
  latitude: number | null; longitude: number | null; radiusM: number; maxUncertaintyM: number; preferredAccuracyM: number;
  pinStatus: PinStatus; pinMethod: PinMethod | null; pinSource: string | null; pinAccuracyM: number | null;
  pinSetBy: PersonRef | null; pinSetAt: string | null;
  verifiedBy: PersonRef | null; verifiedAt: string | null; verificationMethod: VerificationMethod | null; verificationNote: string | null;
  verificationDistanceM: number | null; verificationAccuracyM: number | null;
  active: boolean; effectiveFrom: string | null; effectiveTo: string | null; createdAt: string; updatedAt: string;
}
export interface OfficeList { canManage: boolean; me: string; geofenceMode: 'OFF' | 'SHADOW' | 'ENFORCE'; offices: Office[] }
export interface OfficeHistoryEntry {
  id: number; action: string; at: string; note: string | null; by: PersonRef | null;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null;
}
export interface OfficeTestResult { officeId: string; distanceM: number; accuracyM: number; radiusM: number; maxUncertaintyM: number; verdict: GeofenceVerdict }
export interface OfficeDetails {
  code: string; name: string; address: string; kind: 'OFFICE' | 'TEMPORARY'; radiusM: number; maxUncertaintyM: number; preferredAccuracyM: number;
  effectiveFrom: string | null; effectiveTo: string | null;
}

/** Thrown when the database update that adds offices has not been run yet (the screen says so instead of an error). */
export class OfficesNotInstalled extends Error {}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const db = getSupabase();
  if (!db) throw new Error('The CRM is not connected to its database.');
  const { data, error } = await db.rpc(fn, args);
  if (error) {
    if (/PGRST202|schema cache|Could not find the function/i.test(`${error.code ?? ''} ${error.message}`)) throw new OfficesNotInstalled(fn);
    throw new Error(error.message.replace(/^[A-Z_]+:\s*/, ''));
  }
  return data as T;
}

export const officeApi = {
  list: () => rpc<OfficeList>('office_locations_list'),
  history: (office: string) => rpc<OfficeHistoryEntry[]>('office_location_history', { p_office: office }),
  test: (office: string, r: Reading) => rpc<OfficeTestResult>('office_location_test', { p_office: office, p_lat: r.latitude, p_lng: r.longitude, p_accuracy: r.accuracy }),
  save: (office: string | null, d: OfficeDetails) => rpc<Office>('office_location_save', {
    p_office: office, p_code: d.code, p_name: d.name, p_address: d.address, p_kind: d.kind, p_radius_m: d.radiusM,
    p_max_uncertainty_m: d.maxUncertaintyM, p_preferred_accuracy_m: d.preferredAccuracyM, p_effective_from: d.effectiveFrom || null,
    p_effective_to: d.effectiveTo || null
  }),
  setPin: (office: string, lat: number, lng: number, accuracy: number | null, method: PinMethod, source: string | null) =>
    rpc<Office>('office_location_set_pin', { p_office: office, p_lat: lat, p_lng: lng, p_accuracy: accuracy, p_method: method, p_source: source }),
  verify: (office: string, method: VerificationMethod, reading: Reading | null, note: string | null) =>
    rpc<Office>('office_location_verify', {
      p_office: office, p_method: method, p_lat: reading?.latitude ?? null, p_lng: reading?.longitude ?? null,
      p_accuracy: reading?.accuracy ?? null, p_note: note
    }),
  setActive: (office: string, active: boolean, reason: string) => rpc<Office>('office_location_set_active', { p_office: office, p_active: active, p_reason: reason })
};

// ---------------------------------------------------------------------------------------------------------------------------------------
// Readings. Location is read only when an authorised person presses a button on this page; nothing runs in the background.
// ---------------------------------------------------------------------------------------------------------------------------------------
export type CaptureProblem = 'DENIED' | 'UNAVAILABLE' | 'TIMEOUT' | 'UNSUPPORTED';
export interface CaptureResult { readings: Reading[]; problem: CaptureProblem | null }

/**
 * Takes up to `count` fresh, high-accuracy readings (at least `gapMs` apart) within `windowMs`, then stops listening. Used for setting
 * a pin on site (count 5) and for one reading to confirm or test a pin (count 1: the best reading in the window, or the first one that
 * reaches `goodEnoughM`).
 */
export function captureReadings(opts: { count?: number; windowMs?: number; gapMs?: number; goodEnoughM?: number } = {}): Promise<CaptureResult> {
  const count = opts.count ?? 5;
  const windowMs = opts.windowMs ?? 30000;
  const gapMs = opts.gapMs ?? 2000;
  const goodEnough = opts.goodEnoughM ?? 0;
  return new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve({ readings: [], problem: 'UNSUPPORTED' });
    const readings: Reading[] = [];
    let last = 0;
    let watch: number | null = null;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // a passing "unavailable" or "timeout" between fixes is normal while the watch runs: keep listening until the window ends
    let lastProblem: CaptureProblem | null = null;
    const finish = (problem: CaptureProblem | null) => {
      if (done) return;
      done = true;
      if (watch !== null) navigator.geolocation.clearWatch(watch);
      if (timer) clearTimeout(timer);
      // a single reading: return the best one seen
      const out = count === 1 && readings.length > 1 ? [readings.reduce((a, b) => (b.accuracy < a.accuracy ? b : a))] : readings;
      resolve({ readings: out, problem: out.length ? null : problem ?? 'TIMEOUT' });
    };
    try {
      watch = navigator.geolocation.watchPosition(
        p => {
          const now = Date.now();
          const r = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: Math.max(0, Math.round(p.coords.accuracy)) };
          if (count === 1) {
            readings.push(r);
            if (goodEnough && r.accuracy <= goodEnough) finish(null);
            return;
          }
          if (now - last < gapMs) return;
          last = now;
          readings.push(r);
          if (readings.length >= count) finish(null);
        },
        e => {
          if (e.code === 1) finish('DENIED');
          else lastProblem = e.code === 3 ? 'TIMEOUT' : 'UNAVAILABLE';
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: windowMs }
      );
    } catch {
      return finish('UNAVAILABLE');
    }
    timer = setTimeout(() => finish(lastProblem ?? 'TIMEOUT'), windowMs);
  });
}

export function captureHelp(problem: CaptureProblem): string {
  switch (problem) {
    case 'DENIED': return 'Location permission is blocked. Click the lock icon next to the address bar, set Location to "Allow" for this site, and try again.';
    case 'UNAVAILABLE': return 'The device could not find its location. Turn on location services (GPS on a phone, Wi-Fi on a laptop) and try again.';
    case 'TIMEOUT': return 'No location came in time. Make sure location services are on, step near a window or outside, and try again.';
    default: return 'This browser cannot share its location. Use an up-to-date Chrome, Edge, Safari or Firefox.';
  }
}

export const PIN_STATUS_LABEL: Record<PinStatus, string> = { UNSET: 'No pin', PENDING_VERIFICATION: 'Pin waiting for confirmation', VERIFIED: 'Pin confirmed' };
export const PIN_METHOD_LABEL: Record<PinMethod, string> = { ON_SITE_CAPTURE: 'captured on site', MAP_ADJUSTED: 'placed on the map', PUBLIC_LISTING: 'from a public listing' };

/** An OpenStreetMap embed centred on a point (the same tiles the attendance register uses). */
export function osmEmbed(lat: number, lng: number, span = 0.003): string {
  return `https://www.openstreetmap.org/export/embed.html?bbox=${lng - span},${lat - span},${lng + span},${lat + span}&layer=mapnik&marker=${lat},${lng}`;
}
export const googleMapsLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

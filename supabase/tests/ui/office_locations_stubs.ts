// A stand-in Supabase client for the Offices browser test: the office functions of migration 20270411000100 over an in-page list, with the
// same rules the database applies to the screen's calls (who may change, second-person confirmation, switch on only when confirmed).
import { distanceM, geofenceVerdict } from '../../../src/lib/officeGeo';

const calls: { fn: string; args: any }[] = [];
(window as any).__calls = calls;
// set by the test before mounting: who is signed in and whether the database update has been run
const cfg = () => (window as any).__office ?? { me: 'hra', canManage: false, installed: true };
const people: Record<string, string> = { hra: 'Hema Assistant', hrh: 'Harish HR Head', sa: 'Sunita MD' };
const base = (code: string, name: string, address: string, lat: number, lng: number) => ({
  id: `id-${code}`, code, name, address, kind: 'OFFICE', latitude: lat, longitude: lng, radiusM: 100, maxUncertaintyM: 50, preferredAccuracyM: 30,
  pinStatus: 'PENDING_VERIFICATION', pinMethod: 'PUBLIC_LISTING', pinSource: 'Public listings (December 2026). Confirm on site.', pinAccuracyM: null,
  pinSetBy: null, pinSetAt: '2026-12-06T05:00:00Z', verifiedBy: null, verifiedAt: null, verificationMethod: null, verificationNote: null,
  verificationDistanceM: null, verificationAccuracyM: null, active: false, effectiveFrom: null, effectiveTo: null,
  createdAt: '2026-12-06T05:00:00Z', updatedAt: '2026-12-06T05:00:00Z'
});
const offices: any[] = [
  base('PUNE', 'Digitree Pune Office', 'Office No. 202, NV Business Centre, Somatane Phata, Pune, Maharashtra', 18.703407, 73.686188),
  base('ULWE', 'Amuwa Ulwe Head Office', 'Office No. 1107, Shagun Insignia, Plot 195, Sector 19, Ulwe, Navi Mumbai, Maharashtra 410206', 18.975002, 73.028838)
];
const history: Record<string, any[]> = {};
const log = (o: any, action: string, note: string | null) => {
  (history[o.id] ??= []).unshift({ id: Date.now() + Math.random(), action, at: new Date().toISOString(), note, by: { id: cfg().me, name: people[cfg().me] }, before: null, after: { latitude: o.latitude, longitude: o.longitude } });
  o.updatedAt = new Date().toISOString();
};
const fail = (message: string) => ({ data: null, error: { message, code: 'P0001' } });
const ok = (data: any) => ({ data: JSON.parse(JSON.stringify(data)), error: null });
const find = (id: string) => offices.find(o => o.id === id);

async function rpc(fn: string, args: any = {}) {
  calls.push({ fn, args });
  await new Promise(r => setTimeout(r, 30));
  const c = cfg();
  if (!c.installed) return { data: null, error: { message: `Could not find the function public.${fn} in the schema cache`, code: 'PGRST202' } };
  if (c.forbidden) return fail('FORBIDDEN: Only HR and the Managing Director can see office locations.');
  const manage = () => (c.canManage ? null : fail('FORBIDDEN: Only the HR Department Head or the Managing Director can change office locations.'));
  switch (fn) {
    case 'office_locations_list': return ok({ canManage: c.canManage, me: c.me, geofenceMode: 'OFF', offices });
    case 'office_location_history': return ok(history[args.p_office] ?? []);
    case 'office_location_test': {
      const o = find(args.p_office);
      const d = Math.round(distanceM(o.latitude, o.longitude, args.p_lat, args.p_lng));
      return ok({ officeId: o.id, distanceM: d, accuracyM: args.p_accuracy, radiusM: o.radiusM, maxUncertaintyM: o.maxUncertaintyM, verdict: geofenceVerdict(d, args.p_accuracy, o.radiusM, o.maxUncertaintyM) });
    }
    case 'office_location_set_pin': {
      const refused = manage(); if (refused) return refused;
      const o = find(args.p_office);
      if (args.p_method === 'ON_SITE_CAPTURE' && !(args.p_accuracy <= 20)) return fail('VALIDATION_ERROR: An on-site pin needs readings within 20 m.');
      Object.assign(o, { latitude: args.p_lat, longitude: args.p_lng, pinAccuracyM: args.p_accuracy, pinMethod: args.p_method, pinSource: args.p_source,
        pinSetBy: { id: c.me, name: people[c.me] }, pinSetAt: new Date().toISOString(), pinStatus: 'PENDING_VERIFICATION', verifiedBy: null, verifiedAt: null, active: false });
      log(o, 'PIN_SET', args.p_source);
      return ok(o);
    }
    case 'office_location_verify': {
      const refused = manage(); if (refused) return refused;
      const o = find(args.p_office);
      if (o.pinSetBy?.id === c.me) return fail('FORBIDDEN: The person who set the pin cannot confirm it. Ask another authorised person.');
      if (args.p_method === 'MAP_REVIEW' && (args.p_note ?? '').trim().length < 10) return fail('VALIDATION_ERROR: Say how you checked the pin on the map (at least 10 characters).');
      let d = null;
      if (args.p_method === 'ON_SITE') {
        d = Math.round(distanceM(o.latitude, o.longitude, args.p_lat, args.p_lng));
        if (geofenceVerdict(d, args.p_accuracy, o.radiusM, o.maxUncertaintyM) !== 'WITHIN') return fail(`VALIDATION_ERROR: Your reading is not inside the office radius (about ${d} m from the pin).`);
      }
      Object.assign(o, { pinStatus: 'VERIFIED', verifiedBy: { id: c.me, name: people[c.me] }, verifiedAt: new Date().toISOString(), verificationMethod: args.p_method,
        verificationNote: args.p_note, verificationDistanceM: d, verificationAccuracyM: args.p_accuracy });
      log(o, 'VERIFIED', args.p_note);
      return ok(o);
    }
    case 'office_location_set_active': {
      const refused = manage(); if (refused) return refused;
      const o = find(args.p_office);
      if (args.p_active && o.pinStatus !== 'VERIFIED') return fail('CONFLICT: Confirm the map pin before switching the office on.');
      o.active = args.p_active;
      log(o, args.p_active ? 'ACTIVATED' : 'DEACTIVATED', args.p_reason);
      return ok(o);
    }
    case 'office_location_save': {
      const refused = manage(); if (refused) return refused;
      if (args.p_office) { const o = find(args.p_office); Object.assign(o, { name: args.p_name, address: args.p_address }); log(o, 'UPDATED', null); return ok(o); }
      const o = { ...base(args.p_code, args.p_name, args.p_address, 0, 0), id: `id-${args.p_code}`, latitude: null, longitude: null, pinStatus: 'UNSET', pinMethod: null, pinSource: null, pinSetAt: null };
      offices.push(o); log(o, 'CREATED', null);
      return ok(o);
    }
  }
  return fail(`unexpected ${fn}`);
}

export const getSupabase = () => ({ rpc });
export const isSupabaseConfigured = () => true;
export default { getSupabase };

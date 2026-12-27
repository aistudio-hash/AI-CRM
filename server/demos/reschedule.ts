import type { PublicDemoSlots, PublicDemoView } from '../../shared/contracts.js';
import { publicDemoRescheduleSchema, publicDemoSlotsQuerySchema } from '../../shared/validation.js';
import { automationSettings } from '../automations/config.js';
import { getServiceClient } from '../db/supabase.js';
import { AppError, fromDatabaseError } from '../http/errors.js';
import { parse } from '../http/validate.js';
import { linkSecret, manageToken, verifyManageToken } from '../meetings/mail.js';
import { freshCalendars } from '../meetings/calendarCheck.js';
import { googleBusy, meetingsQuietly } from '../meetings/worker.js';

/**
 * The client moves their own demo (no login) from the private link in the WhatsApp confirmation: /book/demo/<demo id>.<signature>
 * (docs/DEMO_WHATSAPP.md). The signature proves the link; the database (20270607000100, service role only) decides whether the demo may still
 * move and checks the chosen time again inside the Business Associate's locks. It moves the same demo, never makes a second one.
 */
const DAY = 86_400_000;
type Busy = { start: string; end: string };

// its own key, so a meeting's private link can never open a demo and the other way round
const demoSecret = (env: NodeJS.ProcessEnv): string | null => {
  const s = linkSecret(env);
  return s ? `demo-reschedule:${s}` : null;
};

/** The client's private link for one demo, or null when the server has no MEETING_LINK_SECRET / GOOGLE_TOKEN_KEY to sign it with. */
export function demoRescheduleUrl(demoId: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const secret = demoSecret(env);
  return secret ? `${automationSettings().appUrl ?? 'https://crm.amuwacorporation.com'}/book/demo/${manageToken(demoId, secret)}` : null;
}

export function demoOfToken(token: string, env: NodeJS.ProcessEnv = process.env): string {
  const secret = demoSecret(env);
  const id = secret ? verifyManageToken(token, secret) : null;
  if (!id) throw new AppError('NOT_FOUND', 'This link is not valid.');
  return id;
}

/** Google shows the demo's own event as busy: cut that time out, so the client can also move the demo by less than its length. */
export function withoutOwnTime(busy: Busy[], own: { startsAt: string; endsAt: string }): Busy[] {
  const from = Date.parse(own.startsAt), to = Date.parse(own.endsAt);
  return busy.flatMap(b => {
    const s = Date.parse(b.start), e = Date.parse(b.end);
    if (e <= from || s >= to) return [b];
    return [
      ...(s < from ? [{ start: b.start, end: new Date(from).toISOString() }] : []),
      ...(e > to ? [{ start: new Date(to).toISOString(), end: b.end }] : [])
    ];
  });
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getServiceClient().rpc(fn, args);
  if (error) throw fromDatabaseError(error);
  return data as T;
}

type Row = PublicDemoView & { baId: string };
async function demoRow(id: string): Promise<Row> {
  const d = await rpc<Row | null>('demo_public_get', { p_demo: id });
  if (!d) throw new AppError('NOT_FOUND', 'This link is not valid.');
  return d;
}
const publicView = ({ baId: _baId, ...view }: Row): PublicDemoView => view;

/** The Business Associate's Google busy times; a connected calendar that cannot be read counts as busy, as in a booking. */
async function busyOf(d: Row, from: Date, to: Date): Promise<Busy[]> {
  const [busy] = await Promise.all([googleBusy([d.baId], from, to, undefined, { onError: 'busy' }), freshCalendars([d.baId], meetingsQuietly)]);
  return withoutOwnTime(busy[d.baId] ?? [], d);
}

export async function viewDemo(token: string): Promise<PublicDemoView> {
  return publicView(await demoRow(demoOfToken(token)));
}

export async function demoSlots(token: string, query: unknown): Promise<PublicDemoSlots> {
  const id = demoOfToken(token);
  const { day } = parse(publicDemoSlotsQuerySchema, query);
  const d = await demoRow(id);
  // a day either side covers every time zone
  const from = day ? new Date(Date.parse(`${day}T00:00:00Z`) - DAY) : new Date();
  const to = day ? new Date(from.getTime() + 3 * DAY) : new Date(Date.parse(`${d.lastDay}T00:00:00Z`) + 2 * DAY);
  return rpc<PublicDemoSlots>('demo_public_slots', { p_demo: id, p_day: day ?? null, p_busy: await busyOf(d, from, to) });
}

export async function rescheduleDemo(token: string, body: unknown): Promise<PublicDemoView> {
  const id = demoOfToken(token);
  const start = new Date(parse(publicDemoRescheduleSchema, body).startsAt);
  const d = await demoRow(id);
  const busy = await busyOf(d, new Date(start.getTime() - DAY / 4), new Date(start.getTime() + DAY / 4));
  return publicView(await rpc<Row>('demo_public_reschedule', { p_demo: id, p_start: start.toISOString(), p_busy: busy }));
}

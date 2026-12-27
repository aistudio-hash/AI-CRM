import type { DemoBaOptions, DemoBookingContext, DemoConfig, DemoSlots, PipelineDemo, StaffLocale } from '../../shared/contracts.js';
import {
  baAssignedCallsQuerySchema, baAvailabilityBlockSchema, baAvailabilityQuerySchema, baDemoBoardQuerySchema, baWeeklyHoursSchema, leadDuplicateQuerySchema,
  baDemoProfileSchema, customerLocaleSchema, demoBaOptionsQuerySchema, demoBookSchema, demoBusinessDetailsSchema, demoDayQuerySchema, demoEndSchema, demoHandBackSchema, demoLanguageGapQuerySchema, demoOverrunSchema, demoPerformanceQuerySchema, demoPageQuerySchema, demoProductSettingSchema, demoSettingsSchema, demoSlotsQuerySchema, staffLocaleSchema, uuidSchema
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { DemoPipelineRepository } from '../repositories/DemoPipelineRepository.js';
import { freshCalendars } from '../meetings/calendarCheck.js';
import { googleBusy, meetingsQuietly, runMeetingsDispatch } from '../meetings/worker.js';
import { runDemoNotes } from '../meetings/smartNotes.js';

/** Send the meeting e-mails and calendar changes a re-match or a late notice created, now (never fails the request). */
type Deliver = () => Promise<unknown>;
/** Switch Gemini's automatic notes on for this demo's Meet, if they are not on yet (20270622000100). */
type NotesOn = (demoId: string) => Promise<unknown>;
const NOTES_ON_MS = 4_000;
type Busy = (ids: string[], from: Date, to: Date) => Promise<Record<string, { start: string; end: string }[]>>;
const DAY = 86_400_000;
const serviceCode = (v: unknown) => parse(demoSlotsQuerySchema.shape.serviceCode, v);

/**
 * The demo pipeline: a telecaller books a Business Associate's demo during the call. The database matches the BA (products, language,
 * hours, leave, holidays, demos, daily limit, least loaded) and books inside the BA's lock; this layer adds the BAs' Google Calendar busy
 * times, which only the server can read.
 */
export class DemoPipelineService {
  constructor(
    private readonly repo: DemoPipelineRepository,
    // a connected calendar that cannot be read counts as busy: the demo is never booked on unverified time (Appointo V1)
    private readonly busy: Busy = (ids, from, to) => googleBusy(ids, from, to, undefined, { onError: 'busy' }),
    private readonly deliver: Deliver = () => runMeetingsDispatch({ budgetMs: 6_000 }),
    private readonly notesOn: NotesOn = demoId => runDemoNotes({ demoId, limit: 1, budgetMs: NOTES_ON_MS }),
    // an event deleted in Google a moment ago frees its slot before the times are worked out (20270627000100)
    private readonly fresh: (ids: string[]) => Promise<unknown> = ids => freshCalendars(ids, meetingsQuietly)
  ) {}

  // ---- performance and the language gap (heads, the CEO, the MD, HR; a person sees their own figures)
  performance(query: unknown) {
    const q = parse(demoPerformanceQuerySchema, query ?? {});
    return this.repo.performance(q.role, q.week ?? null, q.departmentId ?? null, (q.page - 1) * q.pageSize, q.pageSize);
  }
  languageGap(query: unknown) {
    const q = parse(demoLanguageGapQuerySchema, query ?? {});
    return this.repo.languageGap(q.from ?? null, q.to ?? null, (q.page - 1) * q.pageSize, q.pageSize);
  }
  /** The whole gap report as CSV (every row of the period, for a spreadsheet). */
  async languageGapCsv(query: unknown): Promise<{ fileName: string; csv: string }> {
    const q = parse(demoLanguageGapQuerySchema, query ?? {});
    const r = await this.repo.languageGap(q.from ?? null, q.to ?? null, 0, 1000);
    const cell = (v: unknown) => { const t = String(v ?? ''); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? `"${t.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : t; };
    const head = ['Language', 'Country', 'Demos with an interpreter', 'Previous period', 'Searches nobody could serve', 'Previous period', 'Leads waiting for a demo', 'BAs who speak it'];
    const lines = [head, ...r.rows.map(x => [x.language, x.country ?? '', x.interpretedDemos, x.interpretedBefore, x.unmetRequests, x.unmetBefore, x.leadsWaiting, x.baSpeakers])];
    return { fileName: `language-gap-${r.from}-to-${r.to}.csv`, csv: lines.map(l => l.map(cell).join(',')).join('\r\n') + '\r\n' };
  }

  // ---- during the demo (the Business Associate)
  day(query: unknown) { return this.repo.day(parse(demoDayQuerySchema, query ?? {}).day ?? null); }
  /**
   * The demo is started first; then Gemini's notes are switched on before the answer opens the Meet, because Google takes the setting when a
   * meeting begins. Never longer than a few seconds, and never a reason for the start to fail.
   */
  async start(id: unknown) {
    const d = await this.repo.start(parse(uuidSchema, id));
    if (d.mode !== 'IN_PERSON') {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>(done => { timer = setTimeout(done, NOTES_ON_MS); });
      await Promise.race([this.notesOn(d.id).catch(() => undefined), late]);
      clearTimeout(timer);
    }
    return d;
  }
  end(id: unknown, body: unknown) {
    const b = parse(demoEndSchema, body);
    return this.repo.end(parse(uuidSchema, id), b.completed, b.authorisedPersonAttended ?? false, b.feedback ?? null);
  }
  clientNoShow(id: unknown) { return this.repo.clientNoShow(parse(uuidSchema, id)); }
  async handBack(id: unknown, body: unknown) {
    const d = await this.repo.handBack(parse(uuidSchema, id), parse(demoHandBackSchema, body ?? {}).reason ?? null);
    await this.deliver().catch(() => undefined);
    return d;
  }
  async overrun(id: unknown, body: unknown) {
    const r = await this.repo.overrun(parse(uuidSchema, id), parse(demoOverrunSchema, body).answer);
    if (r.nextHandedTo || r.lateNotice) await this.deliver().catch(() => undefined);
    return r;
  }

  /** Google busy times of the candidate BAs over the window (a connected calendar that fails is busy for the whole window; see googleBusy). */
  private async busyFor(lead: string, service: string, language: string | null, from: Date, to: Date): Promise<Record<string, unknown>> {
    const ids = await this.repo.candidates(lead, service, language);
    if (!ids.length) return {};
    const [busy] = await Promise.all([this.busy(ids, from, to).catch(() => ({})), this.fresh(ids).catch(() => undefined)]);
    return busy;
  }

  async context(lead: unknown): Promise<DemoBookingContext> {
    const id = parse(uuidSchema, lead);
    // the pincode (20270520000100) is read alongside; before that migration it is simply absent
    const [ctx, pincode] = await Promise.all([this.repo.context(id), this.repo.pincode(id).catch(() => undefined)]);
    return ctx.business && pincode !== undefined ? { ...ctx, business: { ...ctx.business, pincode } } : ctx;
  }
  /** The booking form's business details (20270502000200): the database fills only what the lead has empty and requires the category and city. */
  async saveBusinessDetails(lead: unknown, body: unknown) {
    const id = parse(uuidSchema, lead);
    const { pincode, ...details } = parse(demoBusinessDetailsSchema, body);
    const r = await this.repo.saveBusinessDetails(id, details);
    if (!pincode) return r;
    const stored = await this.repo.pincode(id, pincode);
    return stored === pincode ? { ...r, saved: [...r.saved, 'pincode'] } : { ...r, kept: [...r.kept, 'pincode'] };
  }

  baOptions(lead: unknown, query: unknown): Promise<DemoBaOptions> {
    const q = parse(demoBaOptionsQuerySchema, query ?? {});
    return this.repo.baOptions(parse(uuidSchema, lead), q.serviceCode, q.language ?? null);
  }

  async slots(lead: unknown, query: unknown): Promise<DemoSlots> {
    const id = parse(uuidSchema, lead);
    const q = parse(demoSlotsQuerySchema, query ?? {});
    // the Business Associate is never the booker's choice (20270627000100): an older screen's baId is accepted and not used
    const search = async (first: string | null, last: string | null, limit?: number) => {
      const from = first ? new Date(`${first}T00:00:00Z`) : new Date();
      // without a last day: as far as anyone can book (at most 60 days ahead)
      const to = last ? new Date(new Date(`${last}T00:00:00Z`).getTime() + 2 * DAY) : new Date(Math.max(Date.now(), from.getTime()) + 61 * DAY);
      const busy = await this.busyFor(id, q.serviceCode, q.language ?? null, new Date(from.getTime() - DAY), to);
      return this.repo.slots(id, { service: q.serviceCode, language: q.language ?? null, tz: q.clientTimezone, from: first, to: last, busy, limit });
    };
    // a language nobody speaks is the hiring signal of the language gap report (recorded once a day per lead; never fails the search)
    if (q.language) await this.repo.logLanguageRequest(id, q.serviceCode, q.language).catch(() => undefined);
    const r = await search(q.from ?? null, q.to ?? null);
    if (r.slots.length || !q.to) return r;
    // nobody is free in the days asked for: the next free times, whatever the day
    const other = await search(null, null, 8).catch(() => null);
    return other?.slots.length ? { ...r, alternatives: other.slots } : r;
  }

  async book(lead: unknown, body: unknown): Promise<PipelineDemo> {
    const id = parse(uuidSchema, lead);
    const b = parse(demoBookSchema, body);
    const start = new Date(b.startsAt);
    const busy = await this.busyFor(id, b.serviceCode, b.language ?? null, new Date(start.getTime() - DAY / 4), new Date(start.getTime() + DAY / 4));
    return this.repo.book(id, { service: b.serviceCode, language: b.language ?? null, tz: b.clientTimezone, start: start.toISOString(), key: b.idempotencyKey, busy, note: b.note ?? null,
      interpreterConfirmed: b.interpreterConfirmed === true });
  }

  schedulingRequests() { return this.repo.schedulingRequests(); }
  mine(query: unknown) {
    const { page, pageSize } = parse(demoPageQuerySchema, query ?? {});
    return this.repo.mine((page - 1) * pageSize, pageSize);
  }
  config(): Promise<DemoConfig> { return this.repo.config(); }
  saveProduct(code: unknown, body: unknown) {
    const b = parse(demoProductSettingSchema, body);
    return this.repo.saveProduct(serviceCode(code), b.durationMinutes, b.bufferMinutes);
  }
  saveSettings(body: unknown) { return this.repo.saveSettings(parse(demoSettingsSchema, body)); }
  profiles(query: unknown) {
    const { page, pageSize } = parse(demoPageQuerySchema, query ?? {});
    return this.repo.profiles((page - 1) * pageSize, pageSize);
  }
  setProfile(ba: unknown, body: unknown): Promise<StaffLocale> {
    const b = parse(baDemoProfileSchema, body);
    return this.repo.setProfile(parse(uuidSchema, ba), b.skills, b.maxDemosPerDay ?? null, b.minGapMinutes ?? null);
  }
  locale(profile?: unknown) { return this.repo.locale(profile ? parse(uuidSchema, profile) : null); }
  setLocale(profile: unknown, body: unknown) { return this.repo.setLocale(profile ? parse(uuidSchema, profile) : null, parse(staffLocaleSchema, body)); }
  setCustomerLocale(customer: unknown, body: unknown) {
    const b = parse(customerLocaleSchema, body);
    return this.repo.setCustomerLocale(parse(uuidSchema, customer), { language: b.language ?? null, country: b.country ?? null, timezone: b.timezone ?? null });
  }

  // ---- allocation history, My Availability, the BA's demo board, duplicates (20270419000100). The database decides who may see or change it.
  allocation(demo: unknown) { return this.repo.allocation(parse(uuidSchema, demo)); }
  leadDemo(lead: unknown) { return this.repo.leadDemo(parse(uuidSchema, lead)); }
  availability(query: unknown) {
    const q = parse(baAvailabilityQuerySchema, query ?? {});
    return this.repo.availability(q.from, q.to, q.baId ?? null);
  }
  saveWeeklyHours(body: unknown) { return this.repo.saveWeeklyHours(parse(baWeeklyHoursSchema, body).hours); }
  addBlock(body: unknown) { return this.repo.saveBlock(null, parse(baAvailabilityBlockSchema, body)); }
  updateBlock(id: unknown, body: unknown) { return this.repo.saveBlock(parse(uuidSchema, id), parse(baAvailabilityBlockSchema, body)); }
  deleteBlock(id: unknown) { return this.repo.deleteBlock(parse(uuidSchema, id)); }
  board(query: unknown) {
    const q = parse(baDemoBoardQuerySchema, query ?? {});
    return this.repo.board(q.filter, q.search || null, q.page, q.pageSize);
  }
  contactCrocodial(contact: unknown) { return this.repo.contactCrocodial(parse(uuidSchema, contact)); }
  assignedCalls(query: unknown) {
    const q = parse(baAssignedCallsQuerySchema, query ?? {});
    return this.repo.assignedCalls(q.from, q.to, q.page, q.pageSize);
  }
  duplicate(query: unknown) { return this.repo.duplicate(parse(leadDuplicateQuerySchema, query ?? {}).phone); }
}

import type { DemoBaOptions, DemoBookingContext, DemoConfig, DemoSlots, PipelineDemo, StaffLocale } from '../../shared/contracts.js';
import {
  baAssignedCallsQuerySchema, baAvailabilityBlockSchema, baAvailabilityQuerySchema, baDemoBoardQuerySchema, baWeeklyHoursSchema, leadDuplicateQuerySchema,
  baDemoProfileSchema, customerLocaleSchema, demoBaOptionsQuerySchema, demoBookSchema, demoBusinessDetailsSchema, demoDayQuerySchema, demoEndSchema, demoHandBackSchema, demoLanguageGapQuerySchema, demoOverrunSchema, demoPerformanceQuerySchema, demoPageQuerySchema, demoProductSettingSchema, demoSettingsSchema, demoSlotsQuerySchema, staffLocaleSchema, uuidSchema,
  seAppointoListQuerySchema, seAppointoStatusQuerySchema, seSendToAppointoSchema
} from '../../shared/validation.js';
import { parse } from '../http/validate.js';
import type { DemoPipelineRepository } from '../repositories/DemoPipelineRepository.js';
import { googleBusy, runMeetingsDispatch } from '../meetings/worker.js';

/** Send the meeting e-mails and calendar changes a re-match or a late notice created, now (never fails the request). */
type Deliver = () => Promise<unknown>;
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
    private readonly deliver: Deliver = () => runMeetingsDispatch({ budgetMs: 6_000 })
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
  start(id: unknown) { return this.repo.start(parse(uuidSchema, id)); }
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
  private async busyFor(lead: string, service: string, language: string | null, from: Date, to: Date, ba?: string): Promise<Record<string, unknown>> {
    // a chosen Business Associate: only their calendar (the database still checks they are a candidate)
    const ids = ba ? [ba] : await this.repo.candidates(lead, service, language);
    if (!ids.length) return {};
    try { return await this.busy(ids, from, to); } catch { return {}; }
  }

  context(lead: unknown): Promise<DemoBookingContext> { return this.repo.context(parse(uuidSchema, lead)); }
  /** The booking form's business details (20270502000200): the database fills only what the lead has empty and requires the category and city. */
  saveBusinessDetails(lead: unknown, body: unknown) { return this.repo.saveBusinessDetails(parse(uuidSchema, lead), parse(demoBusinessDetailsSchema, body)); }

  baOptions(lead: unknown, query: unknown): Promise<DemoBaOptions> {
    const q = parse(demoBaOptionsQuerySchema, query ?? {});
    return this.repo.baOptions(parse(uuidSchema, lead), q.serviceCode, q.language ?? null);
  }

  async slots(lead: unknown, query: unknown): Promise<DemoSlots> {
    const id = parse(uuidSchema, lead);
    const q = parse(demoSlotsQuerySchema, query ?? {});
    const from = q.from ? new Date(`${q.from}T00:00:00Z`) : new Date();
    const to = q.to ? new Date(new Date(`${q.to}T00:00:00Z`).getTime() + 2 * DAY) : new Date(Date.now() + 15 * DAY);
    const busy = await this.busyFor(id, q.serviceCode, q.language ?? null, new Date(from.getTime() - DAY), to, q.baId);
    // a language nobody speaks is the hiring signal of the language gap report (recorded once a day per lead; never fails the search)
    if (q.language) await this.repo.logLanguageRequest(id, q.serviceCode, q.language).catch(() => undefined);
    return this.repo.slots(id, { service: q.serviceCode, language: q.language ?? null, tz: q.clientTimezone, from: q.from ?? null, to: q.to ?? null, busy, ba: q.baId ?? null });
  }

  async book(lead: unknown, body: unknown): Promise<PipelineDemo> {
    const id = parse(uuidSchema, lead);
    const b = parse(demoBookSchema, body);
    const start = new Date(b.startsAt);
    const busy = await this.busyFor(id, b.serviceCode, b.language ?? null, new Date(start.getTime() - DAY / 4), new Date(start.getTime() + DAY / 4), b.baId);
    return this.repo.book(id, { service: b.serviceCode, language: b.language ?? null, tz: b.clientTimezone, start: start.toISOString(), key: b.idempotencyKey, busy, note: b.note ?? null,
      interpreterConfirmed: b.interpreterConfirmed === true, ba: b.baId ?? null });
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
    return this.repo.board(q.filter, q.search || null, q.page, q.pageSize, q.source ?? null);
  }
  contactCrocodial(contact: unknown) { return this.repo.contactCrocodial(parse(uuidSchema, contact)); }
  assignedCalls(query: unknown) {
    const q = parse(baAssignedCallsQuerySchema, query ?? {});
    return this.repo.assignedCalls(q.from, q.to, q.page, q.pageSize);
  }
  duplicate(query: unknown) { return this.repo.duplicate(parse(leadDuplicateQuerySchema, query ?? {}).phone); }

  // ---- Appointo: Sales Executive → Appointo → Business Associate (20270505000100). The database checks the caller, the lead and the department.
  sendToAppointo(lead: unknown, body: unknown) { return this.repo.sendToAppointo(parse(uuidSchema, lead), parse(seSendToAppointoSchema, body ?? {}).note ?? null); }
  appointoStatus(query: unknown) { return this.repo.appointoStatus(parse(seAppointoStatusQuerySchema, query ?? {}).ids); }
  appointoMine(query: unknown) {
    const q = parse(seAppointoListQuerySchema, query ?? {});
    return this.repo.appointoMine({ status: q.status ?? null, search: q.search || null, page: q.page, pageSize: q.pageSize });
  }
}

import type { SupabaseClient } from '@supabase/supabase-js';
import type { BaAssignedCalls, BaAvailability, BaAvailabilityBlock, BaContactCrocodial, BaDemoBoard, DemoAllocation, LeadDemoStatus, LeadDuplicate } from '../../shared/contracts.js';
import type { SeAppointoList, SeAppointoSendResult, SeAppointoStatus } from '../../shared/contracts.js';
import type { CrocodialSchedulingRequest, DemoBaOptions, DemoBookingContext, DemoBusinessDetailsResult, DemoConfig, DemoDay, DemoDayItem, DemoLanguageGap, DemoPerformance, DemoSlots, PipelineDemo, StaffLocale } from '../../shared/contracts.js';
import { unwrap } from './base.js';

/** PostgREST's answer for a function the database does not have yet (a migration not run). */
const missingFunction = (e: { code?: string; message?: string }) => e.code === 'PGRST202' || /Could not find the function/i.test(e.message || '');

/** The demo pipeline's database functions. Who may book, see or change anything is decided inside them. */
export class DemoPipelineRepository {
  constructor(private readonly db: SupabaseClient) {}

  private async rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
    return unwrap(await this.db.rpc(name, args)) as T;
  }

  context(lead: string) { return this.rpc<DemoBookingContext>('demo_booking_context', { p_lead: lead }); }
  saveBusinessDetails(lead: string, details: Record<string, unknown>) { return this.rpc<DemoBusinessDetailsResult>('demo_business_details_save', { p_lead: lead, p: details }); }
  candidates(lead: string, service: string, language: string | null) { return this.rpc<string[]>('demo_candidate_ids', { p_lead: lead, p_service: service, p_language: language }); }
  slots(lead: string, i: { service: string; language: string | null; tz: string; from: string | null; to: string | null; busy: Record<string, unknown>; ba?: string | null }) {
    // a chosen Business Associate (20270426000100) uses its own function, so a search without one keeps working before that migration is run
    const args = { p_lead: lead, p_service: i.service, p_language: i.language, p_client_tz: i.tz, p_from: i.from, p_to: i.to, p_busy: i.busy, p_limit: 12 };
    return i.ba ? this.rpc<DemoSlots>('demo_slots_for_ba', { ...args, p_ba: i.ba }) : this.rpc<DemoSlots>('demo_slots', args);
  }
  book(lead: string, i: { service: string; language: string | null; tz: string; start: string; key: string; busy: Record<string, unknown>; note: string | null; interpreterConfirmed?: boolean; ba?: string | null }) {
    // p_interpreter_confirmed (migration 20270423000100) is sent only when true, so a booking keeps working before that migration is run
    const args = { p_lead: lead, p_service: i.service, p_language: i.language, p_client_tz: i.tz, p_start: i.start, p_key: i.key, p_busy: i.busy, p_note: i.note,
      ...(i.interpreterConfirmed ? { p_interpreter_confirmed: true } : {}) };
    return i.ba ? this.rpc<PipelineDemo>('demo_book_for_ba', { ...args, p_ba: i.ba }) : this.rpc<PipelineDemo>('demo_book', args);
  }
  /** Who could present this lead's demo (20270426000100); before that migration is run the answer says so and the system chooses. */
  async baOptions(lead: string, service: string, language: string | null): Promise<DemoBaOptions> {
    const { data, error } = await this.db.rpc('demo_ba_options', { p_lead: lead, p_service: service, p_language: language });
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return { items: [], reason: null, unavailable: true };
    return unwrap({ data, error }) as DemoBaOptions;
  }
  /** The caller's leads marked Scheduled in Crocodial that still need a booking (20270423000200); empty before that migration is run. */
  async schedulingRequests(): Promise<CrocodialSchedulingRequest[]> {
    const { data, error } = await this.db.rpc('croc_schedule_requests_mine');
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) return [];
    return (unwrap({ data, error }) as CrocodialSchedulingRequest[] | null) ?? [];
  }
  mine(offset: number, limit: number) { return this.rpc<{ total: number; items: PipelineDemo[] }>('demo_bookings_mine', { p_offset: offset, p_limit: limit }); }
  config() { return this.rpc<DemoConfig>('demo_config'); }
  saveProduct(service: string, duration: number, buffer: number) { return this.rpc<DemoConfig>('demo_product_setting_save', { p_service: service, p_duration: duration, p_buffer: buffer }); }
  saveSettings(data: Record<string, unknown>) { return this.rpc<DemoConfig>('demo_settings_save', { p_data: data }); }
  profiles(offset: number, limit: number) { return this.rpc<{ total: number; items: StaffLocale[] }>('ba_demo_profiles', { p_offset: offset, p_limit: limit }); }
  setProfile(ba: string, skills: string[], max: number | null, gap: number | null) {
    return this.rpc<StaffLocale>('ba_demo_profile_set', { p_ba: ba, p_skills: skills, p_max_per_day: max, p_min_gap: gap });
  }
  locale(profile: string | null) { return this.rpc<StaffLocale>('staff_locale_get', { p_profile: profile }); }
  setLocale(profile: string | null, data: Record<string, unknown>) { return this.rpc<StaffLocale>('staff_locale_set', { p_profile: profile, p_data: data }); }
  performance(role: string, week: string | null, department: string | null, offset: number, limit: number) {
    return this.rpc<DemoPerformance>('demo_performance', { p_role: role, p_week: week, p_department: department, p_offset: offset, p_limit: limit });
  }
  languageGap(from: string | null, to: string | null, offset: number, limit: number) {
    return this.rpc<DemoLanguageGap>('demo_language_gap', { p_from: from, p_to: to, p_offset: offset, p_limit: limit });
  }
  logLanguageRequest(lead: string, service: string, language: string) { return this.rpc<boolean>('demo_language_request_log', { p_lead: lead, p_service: service, p_language: language }); }
  day(day: string | null) { return this.rpc<DemoDay>('demo_day', { p_day: day }); }
  start(id: string) { return this.rpc<DemoDayItem>('demo_start', { p_id: id }); }
  end(id: string, completed: boolean, authorised: boolean, feedback: string | null) {
    return this.rpc<DemoDayItem>('demo_end', { p_id: id, p_completed: completed, p_authorised: authorised, p_feedback: feedback });
  }
  clientNoShow(id: string) { return this.rpc<DemoDayItem>('demo_client_no_show', { p_id: id }); }
  handBack(id: string, reason: string | null) { return this.rpc<PipelineDemo>('demo_hand_back', { p_id: id, p_reason: reason }); }
  overrun(id: string, answer: string) { return this.rpc<DemoDayItem & { nextHandedTo: string | null; lateNotice: boolean }>('demo_overrun_answer', { p_id: id, p_answer: answer }); }
  setCustomerLocale(customer: string, l: { language: string | null; country: string | null; timezone: string | null }) {
    return this.rpc<{ customerId: string }>('customer_locale_set', { p_customer: customer, p_language: l.language, p_country: l.country, p_timezone: l.timezone });
  }

  // ---- allocation history, My Availability, the BA's demo board, duplicates (20270419000100)
  allocation(demo: string) { return this.rpc<DemoAllocation>('demo_allocation_get', { p_demo: demo }); }
  leadDemo(lead: string) { return this.rpc<LeadDemoStatus>('lead_demo_status', { p_lead: lead }); }
  availability(from: string, to: string, ba: string | null) { return this.rpc<BaAvailability>('ba_availability_get', { p_from: from, p_to: to, p_ba: ba }); }
  saveWeeklyHours(hours: { weekday: number; start: string; end: string }[]) { return this.rpc<BaAvailability>('ba_availability_weekly_save', { p_hours: hours }); }
  saveBlock(id: string | null, data: Record<string, unknown>) { return this.rpc<BaAvailabilityBlock>('ba_availability_block_save', { p_id: id, p_data: data }); }
  deleteBlock(id: string) { return this.rpc<{ id: string; removed: boolean }>('ba_availability_block_delete', { p_id: id }); }
  board(filter: string, search: string | null, page: number, pageSize: number, source?: string | null) {
    const args = { p_filter: filter, p_search: search, p_page: page, p_page_size: pageSize };
    // the request source filter (20270505000100) uses its own function, so the board keeps working before that migration is run
    if (source && source !== 'ALL') return this.rpc<BaDemoBoard>('ba_demo_board_by_source', { ...args, p_source: source });
    return this.rpc<BaDemoBoard>('ba_demo_board', args);
  }

  // ---- Appointo: Sales Executive → Appointo → Business Associate (20270505000100)
  sendToAppointo(lead: string, note: string | null) { return this.rpc<SeAppointoSendResult>('se_lead_send_to_appointo', { p_lead: lead, p_note: note }); }
  /** My Leads: the caller's own leads' Appointo state; before that migration is run nobody gets the trigger (enabled = false). */
  async appointoStatus(leads: string[]): Promise<SeAppointoStatus> {
    const { data, error } = await this.db.rpc('se_appointo_status', { p_leads: leads });
    if (error && missingFunction(error)) return { enabled: false, items: [] };
    return unwrap({ data, error }) as SeAppointoStatus;
  }
  /** The Sales Executive's Appointo; before that migration is run the answer says so and the page shows the older list. */
  async appointoMine(i: { status: string | null; search: string | null; page: number; pageSize: number }): Promise<SeAppointoList> {
    const { data, error } = await this.db.rpc('se_appointo_list', { p_status: i.status, p_search: i.search, p_page: i.page, p_page_size: i.pageSize });
    if (error && missingFunction(error)) return { total: 0, page: i.page, pageSize: i.pageSize, counts: { all: 0, demoReady: 0, demoScheduled: 0, demoDone: 0 }, items: [], unavailable: true };
    return unwrap({ data, error }) as SeAppointoList;
  }
  contactCrocodial(contact: string) { return this.rpc<BaContactCrocodial>('ba_contact_crocodial', { p_contact: contact }); }
  assignedCalls(from: string, to: string, page: number, pageSize: number) {
    return this.rpc<BaAssignedCalls>('ba_assigned_calls', { p_from: from, p_to: to, p_page: page, p_page_size: pageSize });
  }
  duplicate(phone: string) { return this.rpc<LeadDuplicate>('lead_duplicate_check', { p_phone: phone }); }
}

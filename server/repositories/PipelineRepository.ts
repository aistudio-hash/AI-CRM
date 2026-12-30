import type { SupabaseClient } from '@supabase/supabase-js';
import type { StorageProviderName } from './StorageRepository.js';
import type {
  AiWebsiteOnboarding,
  ProvisioningQueue,
  CustomerJourneyInfo,
  CustomerJourneyStatus,
  ExistingBlueTick,
  MetaOutcomeResult,
  DeliveryQueueItem,
  ServiceJourneySetting,
  AccountsConfirmation,
  AccountsPaymentCounts,
  DivisionLeadsOverview,
  DivisionSupportOverview,
  ChecklistItem,
  ConsultantNote,
  Conversation,
  LeadPitch,
  LeadServiceInterest,
  LeadStageInfo,
  SalesPipelineLead,
  SalesPipelineOverview,
  SalesPipelineReport,
  ServicePackage,
  PartPaymentsPage,
  PaymentOverview,
  PaymentRequestItem,
  ReviewCounts,
  CustomerActivity,
  CustomerDocument,
  DocumentType,
  HandoverInfo,
  InboundLead,
  Paginated,
  OnboardingHandoffInfo,
  PipelineCounts,
  PipelineCustomer,
  ServiceCatalogItem,
  ServiceRequirement,
  SubscriptionInfo,
  SubscriptionList,
  SubscriptionOverview
} from '../../shared/contracts.js';
import type { AiWebsiteOnboardingInput, LeadCreateInput, LeadUpdateInput, PartPaymentsQuery, PipelineListQuery } from '../../shared/validation.js';
import { likePattern, pageRange, unwrap, unwrapOne } from './base.js';
import { fromDatabaseError } from '../http/errors.js';

const BASE_COLUMNS = `id, lifecycle_stage, lead_status, lead_tag_id, name, company, phone, whatsapp, email, city, address, business_category,
  lead_source, notes, next_follow_up_at, expected_budget, deal_amount, amount_received, amount_verified, payment_status, payment_workflow, payment_due_date,
  owner_id, team_id, department_id, stage_changed_at, created_at, updated_at,
  owner:profiles!customers_owner_id_fkey(id, full_name),
  creator:profiles!customers_created_by_fkey(id, full_name),
  services:customer_services(service_code),
  onboarding:customer_onboarding(stage, consultant_started_at, contract_signed, addons, addons_required, addons_submitted_at, addons_submitted_by, addons_by:profiles!addons_submitted_by(full_name), addon_items_total, addon_items_saved, addon_items_verified, addon_items_rejected, addon_request_status, sent_to_accounts_at, accounts_confirmed_at, payment_method, payment_verified, get_started, started_at, target_handover_date, forwarded_to_support_at, first_handed_over_at, returned_at, returned_by_name, return_note, mandatory_saved,
    items_total, items_saved, items_verified, items_rejected, consultant_items_total, consultant_items_done,
    handover_stage, verification_route, team_lead_id, team_member_id, to_department_head_at, passed_to_team_lead_at, assigned_to_member_at)`;

const SORTS: Record<PipelineListQuery['sort'], { column: string; ascending: boolean }> = {
  newest: { column: 'stage_changed_at', ascending: false },
  oldest: { column: 'stage_changed_at', ascending: true },
  followUp: { column: 'next_follow_up_at', ascending: true },
  dueDate: { column: 'payment_due_date', ascending: true },
  amount: { column: 'deal_amount', ascending: false },
  name: { column: 'company', ascending: true },
  // (20270322000100) computed columns of customers, read as the caller
  updated: { column: 'updated_at', ascending: false },
  tagOrder: { column: 'lead_tag_order', ascending: true },
  tagName: { column: 'lead_tag_name', ascending: true },
  owner: { column: 'owner_name', ascending: true },
  lastCall: { column: 'last_call_at', ascending: false }
};

/** The start of the India day after `day` (YYYY-MM-DD): the exclusive end of a date range. */
const nextDayIst = (day: string) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return `${d.toISOString().slice(0, 10)}T00:00:00+05:30`; };
const startOfDayIst = (day: string) => `${day}T00:00:00+05:30`;
/** The day the payment filters compare due dates with (the list has always used the UTC date). */
const paymentToday = () => new Date().toISOString().slice(0, 10);
// Statuses are stored as Crocodial sends them ("Follow-Up") and the screen offers those stored values, so each is matched as given; the
// lower-case form is kept as well, so a caller that sends "interested" for a stored "interested" still matches as before. (Lower-casing
// only made every status with a capital letter match nothing.)
const crocStatusValues = (statuses: string[]) => [...new Set(statuses.flatMap(s => [s, s.toLowerCase()]))];
/** The queue filters (onboarding, consultant, hand-over) read customer_onboarding: public.lead_tag_counts does not handle them. */
const QUEUE_FILTERS = ['onboarding', 'review', 'forwarded', 'intake', 'addons', 'handover', 'handoverMine'] as const;
export type TagCountFilterQuery = Omit<PipelineListQuery, 'page' | 'pageSize' | 'leadTagId' | 'leadTagIds'>;

/**
 * (20270410000100) The list's filters as public.lead_tag_counts takes them: the same values the list query below uses (search pattern,
 * India-day timestamps, the payment day, the division's teams). null when a queue filter is set: those are counted tag by tag.
 */
export function tagCountFilters(q: TagCountFilterQuery, actorId: string, teamIds?: string[], today = paymentToday()): Record<string, unknown> | null {
  if (QUEUE_FILTERS.some(k => q[k])) return null;
  const p: Record<string, unknown> = { stage: q.stage };
  if (q.mine) p.mineId = actorId;
  if (q.ownerId) p.ownerId = q.ownerId;
  if (q.departmentId && q.division) {
    if (!teamIds) return null;
    p.teamIds = teamIds;
  } else if (q.departmentId) p.departmentId = q.departmentId;
  if (q.search) p.searchPattern = likePattern(q.search);
  if (q.service) p.service = q.service;
  if (q.source) p.source = q.source;
  if (q.leadStatus) p.leadStatus = q.leadStatus;
  if (q.leadStatuses?.length) p.leadStatuses = q.leadStatuses;
  if (q.crocStatuses?.length) p.crocStatuses = crocStatusValues(q.crocStatuses);
  if (q.crocConnectionId) p.crocConnectionId = q.crocConnectionId;
  if (q.crocBranchId) p.crocBranchId = q.crocBranchId;
  if (q.createdFrom) p.createdFrom = startOfDayIst(q.createdFrom);
  if (q.createdTo) p.createdTo = nextDayIst(q.createdTo);
  if (q.teamId) p.teamId = q.teamId;
  if (q.noFollowUp) p.noFollowUp = true;
  if (q.followUpFrom) p.followUpFrom = q.followUpFrom;
  if (q.followUpTo) p.followUpTo = q.followUpTo;
  if (q.payment) { p.payment = q.payment; p.today = today; }
  if (q.accounts) p.accounts = q.accounts;
  return p;
}
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const one = <T>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null);

export function mapPipelineCustomer(r: any): PipelineCustomer {
  const o = one(r.onboarding) as any;
  return {
    id: r.id,
    lifecycleStage: r.lifecycle_stage,
    leadStatus: r.lead_status,
    leadTagId: r.lead_tag_id ?? null,
    name: r.name,
    company: r.company,
    phone: r.phone,
    whatsapp: r.whatsapp,
    email: r.email,
    city: r.city,
    address: r.address ?? null,
    businessCategory: r.business_category,
    leadSource: r.lead_source,
    notes: r.notes,
    nextFollowUpAt: r.next_follow_up_at,
    expectedBudget: num(r.expected_budget),
    dealAmount: num(r.deal_amount),
    amountReceived: Number(r.amount_received ?? 0),
    amountVerified: Number(r.amount_verified ?? 0),
    paymentStatus: r.payment_status ?? 'NO_PAYMENT',
    paymentWorkflow: r.payment_workflow ?? 'NONE',
    paymentDueDate: r.payment_due_date,
    services: (r.services || []).map((s: any) => s.service_code),
    owner: r.owner ? { id: r.owner.id, fullName: r.owner.full_name } : null,
    createdBy: r.creator ? { id: r.creator.id, fullName: r.creator.full_name } : null,
    ownerId: r.owner_id,
    teamId: r.team_id,
    departmentId: r.department_id,
    stageChangedAt: r.stage_changed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    onboarding: o
      ? {
          stage: o.stage,
          consultantStartedAt: o.consultant_started_at ?? null,
          contractSigned: !!o.contract_signed,
          addons: Array.isArray(o.addons) ? o.addons : [],
          addonsRequired: o.addons_required ?? null,
          addonsSubmittedAt: o.addons_submitted_at ?? null,
          addonsSubmittedBy: o.addons_submitted_by ?? null,
          addonsSubmittedByName: one(o.addons_by)?.full_name ?? null,
          addonItemsTotal: o.addon_items_total ?? 0,
          addonItemsSaved: o.addon_items_saved ?? 0,
          addonItemsVerified: o.addon_items_verified ?? 0,
          addonItemsRejected: o.addon_items_rejected ?? 0,
          addonRequestStatus: o.addon_request_status ?? null,
          sentToAccountsAt: o.sent_to_accounts_at ?? null,
          accountsConfirmedAt: o.accounts_confirmed_at ?? null,
          paymentMethod: o.payment_method,
          paymentVerified: !!o.payment_verified,
          getStarted: !!o.get_started,
          startedAt: o.started_at,
          targetHandoverDate: o.target_handover_date,
          forwardedToSupportAt: o.forwarded_to_support_at,
          firstHandedOverAt: o.first_handed_over_at ?? null,
          returnedAt: o.returned_at ?? null,
          returnNote: o.return_note ?? null,
          returnedByName: o.returned_by_name ?? null,
          mandatorySaved: o.mandatory_saved ?? 0,
          itemsTotal: o.items_total ?? 0,
          itemsSaved: o.items_saved ?? 0,
          itemsVerified: o.items_verified ?? 0,
          itemsRejected: o.items_rejected ?? 0,
          consultantItemsTotal: o.consultant_items_total ?? 0,
          consultantItemsDone: o.consultant_items_done ?? 0,
          handoverStage: o.handover_stage ?? 'CONSULTANT',
          verificationRoute: o.verification_route ?? null,
          teamLeadId: o.team_lead_id ?? null,
          teamMemberId: o.team_member_id ?? null,
          toDepartmentHeadAt: o.to_department_head_at ?? null,
          passedToTeamLeadAt: o.passed_to_team_lead_at ?? null,
          assignedToMemberAt: o.assigned_to_member_at ?? null
        }
      : null
  };
}

export function mapDocument(r: any): CustomerDocument {
  return {
    id: r.id,
    customerId: r.customer_id,
    documentType: r.document_type,
    version: r.version,
    status: r.status,
    originalFileName: r.original_file_name,
    mimeType: r.mime_type,
    sizeBytes: num(r.size_bytes),
    uploadedBy: r.uploader ? { id: r.uploader.id, fullName: r.uploader.full_name } : null,
    uploadedAt: r.uploaded_at,
    createdAt: r.created_at,
    invoiceId: r.invoice_id ?? null
  };
}

/** Lead fields (camelCase) → JSON payload consumed by create_lead / update_lead. */
function leadPayload(input: Partial<LeadCreateInput> & { activityNote?: string | null }) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined && k !== 'services' && k !== 'subscriptions' && k !== 'aiWebsiteOnboarding') out[k] = v;
  }
  return out;
}

const DOCUMENT_COLUMNS = `id, customer_id, document_type, version, status, original_file_name, mime_type, size_bytes,
  invoice_id, uploaded_at, created_at, uploader:profiles!customer_documents_uploaded_by_fkey(id, full_name)`;

/** Data access for the sales pipeline. All queries run as the caller (RLS). */
export class PipelineRepository {
  async accountsCustomerDetails(id: string, patch: unknown) {
    return unwrap(await this.db.rpc('accounts_customer_details', { p_customer: id, p_patch: patch }));
  }
  constructor(private readonly db: SupabaseClient) {}

  async services(): Promise<ServiceCatalogItem[]> {
    const [rows, links] = await Promise.all([
      this.db.from('crm_services').select('code, name, category').eq('is_active', true).order('sort_order'),
      this.db.from('onboarding_item_services')
        .select('service_code, item:onboarding_items!inner(label, kind, is_optional, sort_order, shown_when_item)')
        .eq('item.is_active', true).eq('item.filled_by', 'SALES')
    ]);
    const byService = new Map<string, (ServiceRequirement & { sort: number })[]>();
    for (const l of unwrap(links) as unknown as { service_code: string; item: { label: string; kind: ServiceRequirement['kind']; is_optional: boolean; sort_order: number; shown_when_item: string | null } }[]) {
      const list = byService.get(l.service_code) ?? [];
      list.push({ label: l.item.label, kind: l.item.kind, optional: l.item.is_optional, conditional: !!l.item.shown_when_item, sort: l.item.sort_order });
      byService.set(l.service_code, list);
    }
    return (unwrap(rows) as ServiceCatalogItem[]).map(s => ({
      ...s,
      requirements: (byService.get(s.code) ?? []).sort((a, b) => a.sort - b.sort).map(({ sort: _sort, ...r }) => r)
    }));
  }

  async checklist(customerId: string): Promise<ChecklistItem[]> {
    return unwrap(await this.db.rpc('customer_onboarding_checklist', { p_customer: customerId })) as ChecklistItem[];
  }

  async reviewCounts(): Promise<ReviewCounts> {
    return unwrap(await this.db.rpc('onboarding_review_counts')) as ReviewCounts;
  }

  async verifyAll(customerId: string): Promise<number> {
    return unwrap(await this.db.rpc('verify_all_onboarding_entries', { p_customer: customerId })) as number;
  }

  /** Latest run per automation for one customer. */
  async automationRuns(customerId: string) {
    const rows = unwrap(
      await this.db
        .from('onboarding_automation_runs')
        .select('automation, status, detail, triggered_at, triggerer:profiles!onboarding_automation_runs_triggered_by_fkey(full_name)')
        .eq('customer_id', customerId)
        .order('triggered_at', { ascending: false })
        .limit(30)
    ) as any[];
    const latest = new Map<string, any>();
    for (const r of rows) if (!latest.has(r.automation)) latest.set(r.automation, r);
    return latest;
  }

  async beginAutomation(customerId: string, automation: string): Promise<any> {
    return unwrap(await this.db.rpc('begin_onboarding_automation', { p_customer: customerId, p_automation: automation }));
  }

  async finishAutomation(runId: string, ok: boolean, detail: string): Promise<void> {
    unwrap(await this.db.rpc('finish_onboarding_automation', { p_run: runId, p_ok: ok, p_detail: detail }));
  }

  async ownerSummary(customerId: string): Promise<{ id: string; fullName: string } | null> {
    return (unwrap(await this.db.rpc('customer_owner_summary', { p_customer: customerId })) as any) ?? null;
  }

  async saveEntry(customerId: string, item: string, value: string): Promise<void> {
    unwrap(await this.db.rpc('save_onboarding_entry', { p_customer: customerId, p_item: item, p_value: value }));
  }

  async saveConsultantEntry(customerId: string, item: string, value: string): Promise<void> {
    unwrap(await this.db.rpc('save_consultant_entry', { p_customer: customerId, p_item: item, p_value: value }));
  }

  async reviewEntry(customerId: string, item: string, decision: 'VERIFIED' | 'REJECTED', note: string | null): Promise<void> {
    unwrap(await this.db.rpc('review_onboarding_entry', { p_customer: customerId, p_item: item, p_decision: decision, p_note: note }));
  }

  async documentTypes(): Promise<DocumentType[]> {
    const rows = unwrap(
      await this.db
        .from('document_types')
        .select('code, label, description, is_mandatory, allowed_mime_types, max_size_bytes')
        .order('sort_order')
    );
    return rows.map((r: any) => ({
      code: r.code,
      label: r.label,
      description: r.description,
      isMandatory: r.is_mandatory,
      allowedMimeTypes: r.allowed_mime_types,
      maxSizeBytes: Number(r.max_size_bytes)
    }));
  }

  async divisionOverview(departmentId: string, division: string): Promise<DivisionLeadsOverview> {
    return unwrap(await this.db.rpc('division_leads_overview', { p_department_id: departmentId, p_division: division })) as DivisionLeadsOverview;
  }

  async divisionSupportOverview(departmentId: string, division: string): Promise<DivisionSupportOverview> {
    return unwrap(await this.db.rpc('division_support_overview', { p_department_id: departmentId, p_division: division })) as DivisionSupportOverview;
  }

  async counts(): Promise<PipelineCounts> {
    return unwrap(await this.db.rpc('customer_pipeline_counts')) as PipelineCounts;
  }

  /** (20270322000100) The original Crocodial statuses of the caller's leads (read as the caller). */
  async crocodialStatuses(): Promise<{ status: string; leads: number }[]> {
    return (unwrap(await this.db.rpc('lead_crocodial_statuses')) ?? []) as { status: string; leads: number }[];
  }

  /**
   * (20270410000100) Per tag, how many leads match the list's filters, from one query (public.lead_tag_counts, read as the caller: row
   * security decides what is counted, as for the list). null when a queue filter is set, or before the migration: count tag by tag then.
   */
  async tagCountsGrouped(q: TagCountFilterQuery, actorId: string, tagIds: string[], teamIds?: string[]): Promise<Record<string, number> | null> {
    const p = tagCountFilters(q, actorId, teamIds);
    if (!p) return null;
    const { data, error } = await this.db.rpc('lead_tag_counts', { p_tags: tagIds, p });
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883' || /Could not find the function/i.test(error.message || '')) return null;
      return unwrap({ data: null, error }) as never;
    }
    const counts = (data ?? {}) as Record<string, number | string>;
    return Object.fromEntries(tagIds.map(id => [id, Number(counts[id] ?? 0)]));
  }

  /** The teams of one division of a department (the sub-department scope of the list). */
  async divisionTeamIds(departmentId: string, division: string): Promise<string[]> {
    return (unwrap(await this.db.from('teams').select('id').eq('department_id', departmentId).eq('division', division)) as { id: string }[]).map(t => t.id);
  }

  /**
   * `only`: the caller wants just the number of rows that match (the per-tag counts): no row and no joined detail is fetched, only the
   * exact count, with exactly the same filters as the list. `teamIds`: the division's teams when the caller already looked them up.
   */
  async list(q: PipelineListQuery, actorId: string, only?: { count: true; teamIds?: string[] }): Promise<Paginated<PipelineCustomer>> {
    // The page is chosen first, by id only (filters, order, range, exact total), and the details are then read for the rows of that page.
    // Asked for in one request, the database fetched the owner, the creator, the services and the onboarding row of EVERY matching
    // customer before it could sort and keep 25 of them: about 2 seconds for a list of 32,000 leads, against about 0.1 seconds this way.
    let columns = 'id';
    if (q.service) columns += ', service_filter:customer_services!inner(service_code)';
    const needsOnboarding = q.onboarding || q.review || q.forwarded || q.intake || q.addons || q.handover || q.handoverMine;
    if (needsOnboarding) {
      columns += ', onboarding_filter:customer_onboarding!inner(onboarding_state, review_state, get_started, with_consultant, consultant_started_at, addon_request_status, handover_stage, team_lead_id, team_member_id)';
    }

    let query = this.db.from('customers').select(columns, { count: 'exact', head: !!only }).eq('lifecycle_stage', q.stage);
    if (q.mine) query = query.eq('owner_id', actorId);
    if (q.ownerId) query = query.eq('owner_id', q.ownerId);
    // Sub-department scope (e.g. Wabastore Sales): the teams of that division in the department. Never matched by name.
    if (q.departmentId && q.division) {
      const teamIds = only?.teamIds ?? (await this.divisionTeamIds(q.departmentId, q.division));
      if (!teamIds.length) return { items: [], page: q.page, pageSize: q.pageSize, total: 0 };
      query = query.in('team_id', teamIds);
    } else if (q.departmentId) {
      query = query.eq('department_id', q.departmentId);
    }
    if (q.search) query = query.ilike('search_text', likePattern(q.search));
    if (q.service) query = query.eq('service_filter.service_code', q.service);
    if (q.source) query = query.eq('lead_source', q.source);
    if (q.leadStatus) query = query.eq('lead_status', q.leadStatus);
    if (q.leadTagId) query = query.eq('lead_tag_id', q.leadTagId);
    // (20270322000100) several tags (OR), several "Counts as" stages, the original Crocodial status, created dates, one team
    if (q.leadTagIds?.length) query = query.in('lead_tag_id', q.leadTagIds);
    if (q.leadStatuses?.length) query = query.in('lead_status', q.leadStatuses);
    // matched as stored and in lower case (crocStatusValues)
    if (q.crocStatuses?.length) query = query.in('crocodial_status', crocStatusValues(q.crocStatuses));
    // (20270402000100) the Crocodial Admin account / branch of the lead (computed columns that answer only for a lead the caller can read)
    if (q.crocConnectionId) query = query.eq('crocodial_connection', q.crocConnectionId);
    if (q.crocBranchId) query = query.eq('crocodial_branch', q.crocBranchId);
    if (q.createdFrom) query = query.gte('created_at', startOfDayIst(q.createdFrom));
    if (q.createdTo) query = query.lt('created_at', nextDayIst(q.createdTo));
    if (q.teamId) query = query.eq('team_id', q.teamId);
    if (q.noFollowUp) query = query.is('next_follow_up_at', null);
    if (q.followUpFrom) query = query.gte('next_follow_up_at', q.followUpFrom);
    if (q.followUpTo) query = query.lt('next_follow_up_at', q.followUpTo);

    const today = paymentToday();
    // Same predicates as customer_pipeline_counts() and public.lead_tag_counts; fully paid is never part paid or overdue.
    if (q.payment === 'AWAITING') query = query.eq('fully_paid', false).eq('amount_received', 0).gte('payment_due_date', today);
    if (q.payment === 'PART_PAID') query = query.eq('fully_paid', false).gt('amount_received', 0).gte('payment_due_date', today);
    if (q.payment === 'OVERDUE') query = query.eq('fully_paid', false).lt('payment_due_date', today);
    if (q.payment === 'PAID') query = query.eq('fully_paid', true);

    // Leads with Accounts for payment confirmation are not worked on in Leads; Accounts may also have returned some.
    if (q.stage === 'LEAD') {
      if (q.accounts === 'WITH_ACCOUNTS') query = query.eq('payment_workflow', 'PENDING_PAYMENT_CONFIRMATION');
      else {
        query = query.neq('payment_workflow', 'PENDING_PAYMENT_CONFIRMATION');
        if (q.accounts === 'RETURNED') query = query.eq('payment_workflow', 'RETURNED_FROM_ACCOUNTS');
      }
    }

    // Derived states are generated columns on customer_onboarding.
    // GET_STARTED: documents verified + a verified part/full payment + through Accounts (calculated by the database).
    if (q.onboarding === 'GET_STARTED') query = query.eq('onboarding_filter.get_started', true);
    else if (q.onboarding) query = query.eq('onboarding_filter.onboarding_state', q.onboarding);
    // Consultant queue: sent to them, or sent back and waiting for sales.
    if (q.forwarded || q.review) query = query.eq('onboarding_filter.with_consultant', true);
    // Onboarding Customers = the consultant pressed "Send for onboarding"; Customers panel (intake) = not yet.
    if (q.intake) query = query.eq('onboarding_filter.with_consultant', true).is('onboarding_filter.consultant_started_at', null);
    // Add-ons Services section: customers with an add-on request in any state (they may also be in onboarding).
    if (q.addons) query = query.eq('onboarding_filter.with_consultant', true).not('onboarding_filter.addon_request_status', 'is', null);
    else if (!q.addons && (q.forwarded || q.review)) query = query.not('onboarding_filter.consultant_started_at', 'is', null);
    if (q.review) query = query.eq('onboarding_filter.review_state', q.review);
    if (q.handover) query = query.eq('onboarding_filter.handover_stage', q.handover);
    if (q.handoverMine) query = query.eq(q.handoverMine === 'TEAM_LEAD' ? 'onboarding_filter.team_lead_id' : 'onboarding_filter.team_member_id', actorId);

    if (only) {
      const { error, count } = await query;
      unwrap({ data: null, error });
      return { items: [], page: q.page, pageSize: q.pageSize, total: count ?? 0 };
    }
    const sort = SORTS[q.sort];
    const { data, error, count } = await query
      .order(sort.column, { ascending: sort.ascending, nullsFirst: false })
      .order('id')
      .range(...pageRange(q));
    const ids = (unwrap({ data, error }) as unknown as { id: string }[]).map(r => r.id);
    if (!ids.length) return { items: [], page: q.page, pageSize: q.pageSize, total: count ?? 0 };
    // the details of the page's rows, read as the caller (row security applies again), put back in the page's order
    const detail = unwrap(await this.db.from('customers').select(BASE_COLUMNS).in('id', ids)) as any[];
    const byId = new Map(detail.map(r => [r.id as string, r]));
    const rows = ids.map(id => byId.get(id)).filter(Boolean);
    return { items: rows.map(mapPipelineCustomer), page: q.page, pageSize: q.pageSize, total: count ?? rows.length };
  }

  /** The AI Website onboarding details of a lead, read as the caller (visible wherever the customer is); null when none, or before the migration. */
  async aiWebsiteOnboarding(customerId: string): Promise<AiWebsiteOnboarding | null> {
    const { data, error } = await this.db
      .from('ai_website_onboarding')
      .select('customer_id, client_name, mobile, email, business_name, on_google_maps, google_maps_link, city, business_type, business_type_other, created_at, updated_at')
      .eq('customer_id', customerId)
      .maybeSingle();
    if (error) {
      if (['42P01', 'PGRST205', 'PGRST200'].includes(error.code ?? '')) return null;
      return unwrap({ data: null, error }) as never;
    }
    if (!data) return null;
    const r = data as Record<string, any>;
    return {
      customerId: r.customer_id, clientName: r.client_name, mobile: r.mobile, email: r.email, businessName: r.business_name,
      onGoogleMaps: r.on_google_maps, googleMapsLink: r.google_maps_link, city: r.city, businessType: r.business_type,
      businessTypeOther: r.business_type_other, createdAt: r.created_at, updatedAt: r.updated_at, updatedBy: null
    };
  }

  /** Add or update the one AI Website onboarding record of a lead (validated and permission-checked by the database). */
  async saveAiWebsiteOnboarding(customerId: string, input: AiWebsiteOnboardingInput): Promise<AiWebsiteOnboarding> {
    return unwrap(await this.db.rpc('ai_website_onboarding_save', { p_customer: customerId, p: input })) as AiWebsiteOnboarding;
  }

  /** One customer, with the name of its department (the lists do not need the name, so only this read asks for it). */
  async get(id: string): Promise<PipelineCustomer> {
    const more = this.moreDetails(id);
    more.catch(() => undefined); // (looked at below: a failed first query must not leave it unhandled)
    const row = unwrapOne(await this.db.from('customers').select(`${BASE_COLUMNS}, department:departments!customers_department_id_fkey(name)`).eq('id', id).maybeSingle(), 'Customer') as any;
    return { ...mapPipelineCustomer(row), departmentName: row.department?.name ?? null, ...(await more) };
  }

  /** Alternate phone, website and state (20270711000100). Nothing on a database without the columns: the screens then leave the fields out. */
  private async moreDetails(id: string): Promise<Pick<PipelineCustomer, 'alternatePhone' | 'website' | 'state'>> {
    const { data, error } = await this.db.from('customers').select('alternate_phone, website, state').eq('id', id).maybeSingle();
    if (error?.code === '42703') return {};
    if (error) throw fromDatabaseError(error);
    const r = data as { alternate_phone: string | null; website: string | null; state: string | null } | null;
    return r ? { alternatePhone: r.alternate_phone, website: r.website, state: r.state } : {};
  }

  async documents(customerId: string): Promise<CustomerDocument[]> {
    const rows = unwrap(
      await this.db
        .from('customer_documents')
        .select(DOCUMENT_COLUMNS)
        .eq('customer_id', customerId)
        .in('status', ['UPLOADED', 'SUPERSEDED'])
        .order('document_type')
        .order('version', { ascending: false })
    );
    return rows.map(mapDocument);
  }

  async document(id: string): Promise<CustomerDocument> {
    return mapDocument(unwrapOne(await this.db.from('customer_documents').select(DOCUMENT_COLUMNS).eq('id', id).maybeSingle(), 'Document'));
  }

  async activities(customerId: string): Promise<CustomerActivity[]> {
    const rows = unwrap(
      await this.db
        .from('customer_activities')
        .select('id, customer_id, actor_id, type, note, occurred_at, actor:profiles!customer_activities_actor_id_fkey(full_name)')
        .eq('customer_id', customerId)
        .order('occurred_at', { ascending: false })
        .limit(50)
    );
    return rows.map((r: any) => ({ id: r.id, customerId: r.customer_id, actorId: r.actor_id, actorName: r.actor?.full_name ?? null, type: r.type, note: r.note, occurredAt: r.occurred_at }));
  }

  async createLead(input: LeadCreateInput): Promise<string> {
    return unwrap(await this.db.rpc('create_lead', { p_fields: leadPayload(input), p_services: input.services })) as string;
  }

  /** The same create, once per (person, request id): a retry gets the first lead back (`existing`). */
  async createLeadOnce(input: LeadCreateInput, requestId: string): Promise<{ id: string; existing: boolean }> {
    return unwrap(await this.db.rpc('create_lead_once', { p_fields: leadPayload(input), p_services: input.services, p_request: requestId })) as { id: string; existing: boolean };
  }

  // ---- subscriptions: terms (Sales), activation / correction / renewal (the team) ----
  async subscriptionsList(q: { search?: string; status?: string; page: number; pageSize: number }): Promise<SubscriptionList> {
    return unwrap(await this.db.rpc('subscriptions_list', { p_search: q.search ?? null, p_status: q.status ?? null, p_page: q.page, p_page_size: q.pageSize })) as SubscriptionList;
  }

  async subscriptionOverview(customerId: string): Promise<SubscriptionOverview> {
    return unwrap(await this.db.rpc('subscription_overview', { p_customer: customerId })) as SubscriptionOverview;
  }

  async setSubscriptionTerms(customerId: string, service: string, terms: Record<string, unknown>): Promise<SubscriptionInfo> {
    return unwrap(await this.db.rpc('set_subscription_terms', { p_customer: customerId, p_service: service, p_terms: terms })) as SubscriptionInfo;
  }

  async confirmSubscriptionActivation(customerId: string, service: string, activationDate: string, panelCreatedOn: string | null, note: string | null) {
    return unwrap(await this.db.rpc('confirm_subscription_activation', {
      p_customer: customerId, p_service: service, p_activation_date: activationDate, p_panel_created_on: panelCreatedOn, p_note: note
    })) as { alreadyActive: boolean; subscription: SubscriptionInfo };
  }

  async correctSubscriptionDates(customerId: string, service: string, activationDate: string, panelCreatedOn: string | null, reason: string) {
    return unwrap(await this.db.rpc('correct_subscription_dates', {
      p_customer: customerId, p_service: service, p_activation_date: activationDate, p_panel_created_on: panelCreatedOn, p_reason: reason
    })) as SubscriptionInfo;
  }

  async confirmSubscriptionRenewal(customerId: string, service: string, paymentId: string, startDate: string | null, terms: Record<string, unknown> | null, note: string | null) {
    return unwrap(await this.db.rpc('confirm_subscription_renewal', {
      p_customer: customerId, p_service: service, p_payment: paymentId, p_start: startDate, p_terms: terms, p_note: note
    })) as { alreadyRenewed: boolean; subscription: SubscriptionInfo };
  }

  async resendActivationEmail(customerId: string, service: string): Promise<void> {
    unwrap(await this.db.rpc('resend_activation_email', { p_customer: customerId, p_service: service }));
  }

  async updateLead(id: string, input: LeadUpdateInput): Promise<void> {
    unwrap(await this.db.rpc('update_lead', { p_id: id, p_fields: leadPayload(input), p_services: input.services ?? null }));
  }

  async moveToPotential(id: string, dealAmount: number, dueDate: string): Promise<void> {
    unwrap(await this.db.rpc('move_customer_to_potential', { p_id: id, p_deal_amount: dealAmount, p_due_date: dueDate }));
  }

  async recordPayment(id: string, amount: number, method?: string): Promise<void> {
    unwrap(await this.db.rpc('record_customer_payment', { p_id: id, p_amount: amount, p_method: method ?? null }));
  }

  /** `secret` is the ENCRYPTED temporary password (access method TEMPORARY) - queued on the one e-mail job and erased by the database after it. */
  async recordClientAccount(customerId: string, userId: string, email: string, secret: string | null = null): Promise<void> {
    unwrap(await this.db.rpc('record_client_account_with_access', { p_customer: customerId, p_user_id: userId, p_email: email, p_secret: secret }));
  }

  async resendClientMessages(customerId: string): Promise<{ stage: string; queued: number }> {
    return unwrap(await this.db.rpc('consultant_resend_client_messages', { p_customer: customerId })) as any;
  }

  async consultantSetWebsite(customerId: string, url: string): Promise<string> {
    return unwrap(await this.db.rpc('consultant_set_website', { p_customer: customerId, p_url: url })) as string;
  }

  /** The customer's onboarding stage and the messages queued / sent for it (RLS: who may see the customer). */
  async clientMessages(customerId: string): Promise<{ info: any; rows: any[] }> {
    const info = unwrap(await this.db.rpc('customer_client_stage', { p_customer: customerId })) as any;
    const rows = unwrap(
      await this.db
        .from('automation_jobs')
        .select('id, channel, stage, status, detail, attempts, recipient, created_at, sent_at, next_attempt_at')
        .eq('customer_id', customerId)
        .order('created_at', { ascending: true })
        .limit(50)
    ) as any[];
    return { info, rows };
  }

  async handoverInfo(customerId: string): Promise<HandoverInfo | null> {
    return (unwrap(await this.db.rpc('customer_handover_info', { p_customer: customerId })) as HandoverInfo | null) ?? null;
  }

  async sendToDepartmentHead(customerId: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('send_to_department_head', { p_customer: customerId, p_note: note }));
  }

  async passToTeamLead(customerId: string, teamLeadId: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('pass_to_team_lead', { p_customer: customerId, p_team_lead: teamLeadId, p_note: note }));
  }

  async assignToTeamMember(customerId: string, memberId: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('assign_to_team_member', { p_customer: customerId, p_member: memberId, p_note: note }));
  }

  async backOut(id: string, reason: string | null): Promise<void> {
    unwrap(await this.db.rpc('back_out_customer', { p_id: id, p_reason: reason }));
  }

  async returnToSales(id: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('return_onboarding_to_sales', { p_customer: id, p_note: note }));
  }

  async accountsConfirmations(q: { status: string; search?: string; page: number; pageSize: number }): Promise<Paginated<AccountsConfirmation>> {
    return unwrap(
      await this.db.rpc('accounts_confirmations', { p_status: q.status, p_search: q.search ?? null, p_page: q.page, p_page_size: q.pageSize })
    ) as Paginated<AccountsConfirmation>;
  }

  async confirmAccountsPayment(id: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('confirm_accounts_payment', { p_customer: id, p_note: note }));
  }

  async consultantSetContract(id: string, signed: boolean): Promise<void> {
    unwrap(await this.db.rpc('consultant_set_contract', { p_customer: id, p_signed: signed }));
  }

  async consultantUpdateCustomer(id: string, d: { name: string; company?: string | null; phone?: string | null; email?: string | null; expectedUpdatedAt?: string | null }): Promise<void> {
    unwrap(
      await this.db.rpc('consultant_update_customer', {
        p_customer: id,
        p_name: d.name,
        p_company: d.company ?? null,
        p_phone: d.phone ?? null,
        p_email: d.email ?? null,
        p_expected: d.expectedUpdatedAt ?? null
      })
    );
  }

  async consultantSetAddonsRequired(id: string, required: boolean): Promise<void> {
    unwrap(await this.db.rpc('consultant_set_addons_required', { p_customer: id, p_required: required }));
  }

  async addonChecklist(id: string): Promise<ChecklistItem[]> {
    return unwrap(await this.db.rpc('customer_addon_checklist', { p_customer: id })) as ChecklistItem[];
  }

  async notesList(id: string): Promise<ConsultantNote[]> {
    return unwrap(await this.db.rpc('consultant_notes_list', { p_customer: id })) as ConsultantNote[];
  }

  async noteAdd(id: string, body: string, serviceCode: string | null): Promise<string> {
    return unwrap(await this.db.rpc('consultant_add_note', { p_customer: id, p_body: body, p_service: serviceCode })) as string;
  }

  async noteUpdate(noteId: string, body: string): Promise<void> {
    unwrap(await this.db.rpc('consultant_update_note', { p_note: noteId, p_body: body }));
  }

  async consultantStartOnboarding(id: string): Promise<void> {
    unwrap(await this.db.rpc('consultant_start_onboarding', { p_customer: id }));
  }

  async handoffInfo(id: string): Promise<OnboardingHandoffInfo> {
    return unwrap(await this.db.rpc('onboarding_handoff_info', { p_id: id })) as OnboardingHandoffInfo;
  }

  async forwardToSupport(id: string): Promise<void> {
    unwrap(await this.db.rpc('forward_onboarding_to_support', { p_id: id }));
  }

  async updateOnboarding(id: string, targetHandoverDate: string | null): Promise<void> {
    const rows = unwrap(
      await this.db.from('customer_onboarding').update({ target_handover_date: targetHandoverDate }).eq('customer_id', id).select('customer_id')
    );
    if (!rows.length) unwrapOne({ data: null, error: null }, 'Onboarding');
  }

  async inbound(departmentSlug: string, actorId: string): Promise<InboundLead[]> {
    const rows = unwrap(
      await this.db
        .from('crm_leads')
        .select('id, name, phone, email, company, channel, created_at')
        .eq('department', departmentSlug)
        .or(`assigned_to.is.null,assigned_to.eq.${actorId}`)
        .is('converted_customer_id', null)
        .order('created_at', { ascending: false })
        .limit(50)
    );
    return rows.map((r: any) => ({
      id: r.id,
      name: r.name,
      phone: r.phone,
      email: r.email,
      company: r.company,
      channel: r.channel,
      receivedAt: r.created_at
    }));
  }

  async departmentSlug(departmentId: string): Promise<string | null> {
    const row = unwrap(await this.db.from('departments').select('slug').eq('id', departmentId).maybeSingle()) as any;
    return row?.slug ?? null;
  }

  async claimInbound(leadId: string): Promise<string> {
    return unwrap(await this.db.rpc('claim_inbound_lead', { p_lead_id: leadId })) as string;
  }

  // ---- documents (state changes are database functions) ----
  async beginUpload(customerId: string, type: string, fileName: string, mime: string, size: number) {
    return unwrap(
      await this.db.rpc('begin_document_upload', {
        p_customer: customerId,
        p_type: type,
        p_file_name: fileName,
        p_mime: mime,
        p_size: size
      })
    ) as any;
  }

  async beginInvoiceUpload(b: {
    customerId: string; invoiceNumber?: string | null; issueDate?: string | null; dueDate?: string | null; amount?: number | null;
    reference?: string | null; note?: string | null; fileName: string; mimeType: string; sizeBytes: number;
  }) {
    return unwrap(
      await this.db.rpc('begin_invoice_upload', {
        p_customer: b.customerId,
        p_invoice_number: b.invoiceNumber ?? null,
        p_issue_date: b.issueDate ?? null,
        p_due_date: b.dueDate ?? null,
        p_amount: b.amount ?? null,
        p_reference: b.reference ?? null,
        p_note: b.note ?? null,
        p_file_name: b.fileName,
        p_mime: b.mimeType,
        p_size: b.sizeBytes
      })
    ) as any;
  }

  async beginAddonInvoiceUpload(requestId: string, b: {
    invoiceNumber?: string | null; issueDate?: string | null; dueDate?: string | null; reference?: string | null; note?: string | null;
    fileName: string; mimeType: string; sizeBytes: number;
  }) {
    return unwrap(
      await this.db.rpc('begin_addon_invoice_upload', {
        p_request: requestId,
        p_invoice_number: b.invoiceNumber ?? null,
        p_issue_date: b.issueDate ?? null,
        p_due_date: b.dueDate ?? null,
        p_reference: b.reference ?? null,
        p_note: b.note ?? null,
        p_file_name: b.fileName,
        p_mime: b.mimeType,
        p_size: b.sizeBytes
      })
    ) as any;
  }

  async beginInvoiceReplacement(invoiceId: string, fileName: string, mime: string, size: number) {
    return unwrap(await this.db.rpc('begin_invoice_replacement', { p_invoice: invoiceId, p_file_name: fileName, p_mime: mime, p_size: size })) as any;
  }

  async invoiceDetail(invoiceId: string) {
    return unwrap(await this.db.rpc('invoice_detail', { p_invoice: invoiceId }));
  }

  async completeUpload(documentId: string, size: number) {
    return unwrap(await this.db.rpc('complete_document_upload', { p_document: documentId, p_size: size })) as any;
  }

  async failUpload(documentId: string): Promise<string> {
    return unwrap(await this.db.rpc('fail_document_upload', { p_document: documentId })) as string;
  }

  async pendingDocument(
    documentId: string
  ): Promise<{ id: string; storage_bucket: string; storage_path: string; storage_provider: 'R2' | 'SUPABASE'; document_type: string; status: string; mime_type: string; invoice_id: string | null } | null> {
    const row = unwrap(
      await this.db
        .from('customer_documents')
        .select('id, storage_bucket, storage_path, storage_provider, document_type, status, mime_type, invoice_id')
        .eq('id', documentId)
        .maybeSingle()
    ) as any;
    return row ?? null;
  }

  /** Where this document's file lives (documents from before R2 are in Supabase Storage). */
  async providerOf(documentId: string): Promise<'R2' | 'SUPABASE'> {
    const row = unwrap(await this.db.from('customer_documents').select('storage_provider').eq('id', documentId).maybeSingle()) as { storage_provider?: string } | null;
    return row?.storage_provider === 'R2' ? 'R2' : 'SUPABASE';
  }

  async authorizeAccess(documentId: string, action: 'VIEW' | 'DOWNLOAD') {
    const rows = unwrap(await this.db.rpc('authorize_document_access', { p_document: documentId, p_action: action })) as any[];
    return rows[0] as { storage_bucket: string; storage_path: string; original_file_name: string; mime_type: string };
  }

  async deleteDocument(documentId: string): Promise<string> {
    return unwrap(await this.db.rpc('delete_customer_document', { p_document: documentId })) as string;
  }
  // -------------------------------------------------------------------------
  // Conversations
  // -------------------------------------------------------------------------
  async conversations(customerId: string): Promise<Conversation[]> {
    return (unwrap(await this.db.rpc('customer_conversations', { p_customer: customerId })) as Conversation[] | null) ?? [];
  }

  /** Super Admin / the department's Department Head: removes the customer (refused while it has invoices or verified payments). */
  async deleteCustomer(customerId: string): Promise<{ name: string; code: string | null; documents: { bucket: string; path: string; provider: StorageProviderName | null }[]; clientUserId: string | null }> {
    return unwrap(await this.db.rpc('delete_customer', { p_customer: customerId })) as Awaited<ReturnType<PipelineRepository['deleteCustomer']>>;
  }

  async addConversation(customerId: string, note: string): Promise<void> {
    unwrap(await this.db.rpc('add_lead_conversation', { p_customer: customerId, p_note: note }));
  }

  async updateConversation(id: string, note: string): Promise<void> {
    unwrap(await this.db.rpc('update_lead_conversation', { p_id: id, p_note: note }));
  }

  // -------------------------------------------------------------------------
  // Service packages, what a lead is interested in, the pitch history (20270528000100)
  // -------------------------------------------------------------------------
  async servicePackages(includeInactive: boolean): Promise<ServicePackage[]> {
    return (unwrap(await this.db.rpc('service_packages_list', { p_include_inactive: includeInactive })) as ServicePackage[] | null) ?? [];
  }

  async saveServicePackage(id: string | null, fields: Record<string, unknown>): Promise<string> {
    return unwrap(await this.db.rpc('service_package_save', { p_id: id, p_fields: fields })) as string;
  }

  async leadInterests(customerId: string): Promise<LeadServiceInterest[]> {
    return (unwrap(await this.db.rpc('lead_interests', { p_customer: customerId })) as LeadServiceInterest[] | null) ?? [];
  }

  async saveLeadInterest(customerId: string, serviceCode: string, fields: Record<string, unknown>): Promise<void> {
    unwrap(await this.db.rpc('lead_interest_save', { p_customer: customerId, p_service: serviceCode, p_fields: fields }));
  }

  async leadStage(customerId: string): Promise<LeadStageInfo> {
    return unwrap(await this.db.rpc('lead_stage', { p_customer: customerId })) as LeadStageInfo;
  }

  async setLeadStage(customerId: string, stage: string, reasonCode: string | null, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('lead_stage_set', { p_customer: customerId, p_stage: stage, p_reason_code: reasonCode, p_note: note }));
  }

  async boardOverview(filters: Record<string, unknown>): Promise<SalesPipelineOverview> {
    return unwrap(await this.db.rpc('sales_pipeline_overview', { p_filters: filters })) as SalesPipelineOverview;
  }

  async boardLeads(filters: Record<string, unknown>, page: number, pageSize: number): Promise<Paginated<SalesPipelineLead>> {
    return unwrap(await this.db.rpc('sales_pipeline_leads', { p_filters: filters, p_page: page, p_page_size: pageSize })) as Paginated<SalesPipelineLead>;
  }

  async salesReport(report: string, filters: Record<string, unknown>): Promise<SalesPipelineReport> {
    return unwrap(await this.db.rpc('sales_pipeline_report', { p_report: report, p_filters: filters })) as SalesPipelineReport;
  }

  async leadPitches(customerId: string): Promise<LeadPitch[]> {
    return (unwrap(await this.db.rpc('lead_pitches', { p_customer: customerId })) as LeadPitch[] | null) ?? [];
  }

  async addLeadPitch(customerId: string, fields: Record<string, unknown>): Promise<string> {
    return unwrap(await this.db.rpc('lead_pitch_add', { p_customer: customerId, p_fields: fields })) as string;
  }

  // -------------------------------------------------------------------------
  // Sales → Accounts payment workflow
  // -------------------------------------------------------------------------
  async sendToAccounts(customerId: string, amount: number, note: string | null, taxBasis: 'INCLUSIVE' | 'EXCLUSIVE' = 'INCLUSIVE'): Promise<void> {
    unwrap(await this.db.rpc('send_lead_to_accounts', { p_customer: customerId, p_amount: amount, p_note: note, p_tax_basis: taxBasis }));
  }

  async paymentOverview(customerId: string): Promise<PaymentOverview> {
    return unwrap(await this.db.rpc('customer_payment_overview', { p_customer: customerId })) as PaymentOverview;
  }

  async paymentRequests(q: { status: string; search?: string; page: number; pageSize: number }): Promise<Paginated<PaymentRequestItem>> {
    return unwrap(
      await this.db.rpc('accounts_payment_requests', { p_status: q.status, p_search: q.search ?? null, p_page: q.page, p_page_size: q.pageSize })
    ) as Paginated<PaymentRequestItem>;
  }

  // ---- service journeys, client-login provisioning and delivery departments ----
  async customerJourney(customerId: string): Promise<CustomerJourneyInfo> {
    return unwrap(await this.db.rpc('customer_journey_info', { p_customer: customerId })) as CustomerJourneyInfo;
  }

  // ---- onboarding journey: Meta verification, the Meta Verifier, service setup ----
  async journeyStatus(customerId: string): Promise<CustomerJourneyStatus> {
    return unwrap(await this.db.rpc('customer_journey_status', { p_customer: customerId })) as CustomerJourneyStatus;
  }

  async setMetaVerification(customerId: string, status: string, feedback: string | null): Promise<void> {
    unwrap(await this.db.rpc('set_meta_verification', { p_customer: customerId, p_status: status, p_feedback: feedback }));
  }

  async existingBlueTick(customerId: string): Promise<ExistingBlueTick> {
    return unwrap(await this.db.rpc('customer_existing_blue_tick', { p_customer: customerId })) as ExistingBlueTick;
  }

  async setExistingBlueTick(customerId: string, status: string, reference: string | null, note: string | null): Promise<ExistingBlueTick> {
    return unwrap(await this.db.rpc('set_existing_blue_tick', { p_customer: customerId, p_status: status, p_reference: reference, p_note: note })) as ExistingBlueTick;
  }

  async recordMetaOutcome(customerId: string, outcome: string, eventKey: string, reference: string | null, note: string | null): Promise<MetaOutcomeResult> {
    return unwrap(await this.db.rpc('record_meta_outcome', {
      p_customer: customerId, p_outcome: outcome, p_event_key: eventKey, p_reference: reference, p_note: note })) as MetaOutcomeResult;
  }

  async assignMetaVerifier(customerId: string, verifierId: string | null): Promise<void> {
    unwrap(await this.db.rpc('assign_meta_verifier', { p_customer: customerId, p_verifier: verifierId }));
  }

  async metaVerifierCandidates(customerId: string): Promise<{ id: string; fullName: string }[]> {
    return (unwrap(await this.db.rpc('meta_verifier_candidates', { p_customer: customerId })) as { id: string; fullName: string }[] | null) ?? [];
  }

  async setServiceSetup(customerId: string, service: string, status: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('set_service_setup', { p_customer: customerId, p_service: service, p_status: status, p_note: note }));
  }

  /** Marks the attempt and returns the e-mail ON THE CUSTOMER RECORD (the request never carries one). */
  async accountsClientLoginBegin(customerId: string, method: 'LINK' | 'TEMPORARY' = 'LINK'): Promise<{ email: string; name: string; businessName: string; method: 'LINK' | 'TEMPORARY' }> {
    return unwrap(await this.db.rpc('accounts_client_login_begin_method', { p_customer: customerId, p_method: method })) as { email: string; name: string; businessName: string; method: 'LINK' | 'TEMPORARY' };
  }

  /** What the customer's login is now (id, method, whether the temporary password is still in force). Accounts only. */
  async accountsClientAccountState(customerId: string): Promise<{ exists: boolean; authUserId?: string; email?: string; accessMethod?: 'LINK' | 'TEMPORARY'; mustChangePassword?: boolean }> {
    return unwrap(await this.db.rpc('accounts_client_account_state', { p_customer: customerId })) as any;
  }

  async accountsSetCustomerEmail(customerId: string, email: string, reason: string): Promise<void> {
    unwrap(await this.db.rpc('accounts_set_customer_email', { p_customer: customerId, p_email: email, p_reason: reason }));
  }

  async accountsResendAccountEmail(customerId: string, secret: string | null = null): Promise<void> {
    unwrap(await this.db.rpc('accounts_resend_account_email_with', { p_customer: customerId, p_secret: secret }));
  }

  async accountsProvisioningQueue(q: { status: string; search?: string; page: number; pageSize: number }): Promise<ProvisioningQueue> {
    return unwrap(await this.db.rpc('accounts_provisioning_queue', { p_status: q.status, p_search: q.search ?? null, p_page: q.page, p_page_size: q.pageSize })) as ProvisioningQueue;
  }

  async markMetaVerificationCompleted(customerId: string): Promise<void> {
    unwrap(await this.db.rpc('mark_meta_verification_completed', { p_customer: customerId }));
  }

  async accountsClientLoginFailed(customerId: string, message: string): Promise<void> {
    unwrap(await this.db.rpc('accounts_client_login_failed', { p_customer: customerId, p_message: message }));
  }

  async sendToDelivery(customerId: string, note: string | null): Promise<{ sent: number; remaining: number; departments: string | null }> {
    return unwrap(await this.db.rpc('send_to_delivery_departments', { p_customer: customerId, p_note: note })) as { sent: number; remaining: number; departments: string | null };
  }

  async deliveryQueue(q: { search?: string; page: number; pageSize: number }): Promise<Paginated<DeliveryQueueItem>> {
    return unwrap(await this.db.rpc('delivery_queue', { p_search: q.search ?? null, p_page: q.page, p_page_size: q.pageSize })) as Paginated<DeliveryQueueItem>;
  }

  async serviceJourneys(): Promise<ServiceJourneySetting[]> {
    return (unwrap(await this.db.rpc('service_journeys')) as ServiceJourneySetting[] | null) ?? [];
  }

  async setServiceJourney(code: string, requiresTechnicalConsultant: boolean, departmentId: string | null): Promise<void> {
    unwrap(await this.db.rpc('set_service_journey', { p_service: code, p_requires_technical_consultant: requiresTechnicalConsultant, p_delivery_department: departmentId }));
  }

  async accountsCounts(): Promise<AccountsPaymentCounts> {
    return unwrap(await this.db.rpc('accounts_payment_counts')) as AccountsPaymentCounts;
  }

  async accountsTeam(): Promise<{ id: string; fullName: string; role: string }[]> {
    return (unwrap(await this.db.rpc('accounts_team_members')) as { id: string; fullName: string; role: string }[] | null) ?? [];
  }

  /** A payment is the money received (whole rupees): it never carries GST. The GST is the order's (setOrderGst). */
  async recordAccountsPayment(
    customerId: string,
    p: { type: string; amount: number; method: string; reference?: string | null; paidAt?: string | null; note?: string | null; verify: boolean }
  ): Promise<string> {
    return unwrap(
      await this.db.rpc('accounts_record_payment', {
        p_customer: customerId,
        p_type: p.type,
        p_amount: p.amount,
        p_method: p.method,
        p_reference: p.reference ?? null,
        p_paid_at: p.paidAt ?? null,
        p_note: p.note ?? null,
        p_verify: p.verify
      })
    ) as string;
  }

  async updateAccountsPayment(
    paymentId: string,
    p: { type: string; amount: number; method: string; reference?: string | null; paidAt?: string | null; note?: string | null }
  ): Promise<void> {
    unwrap(
      await this.db.rpc('accounts_update_payment', {
        p_payment: paymentId,
        p_type: p.type,
        p_amount: p.amount,
        p_method: p.method,
        p_reference: p.reference ?? null,
        p_paid_at: p.paidAt ?? null,
        p_note: p.note ?? null
      })
    );
  }

  /** Accounts chooses the GST rate of the order (once; the total payable follows). */
  async setOrderGst(customerId: string, rate: number): Promise<void> {
    unwrap(await this.db.rpc('accounts_set_order_gst', { p_customer: customerId, p_rate: rate }));
  }

  async gstReconciliation(): Promise<{ customerId: string; customer: string; agreed: number; payable: number; received: number; reasons: string[] }[]> {
    return (unwrap(await this.db.rpc('accounts_gst_reconciliation')) as never) ?? [];
  }

  async verifyAccountsPayment(paymentId: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('accounts_verify_payment', { p_payment: paymentId, p_note: note }));
  }

  async rejectAccountsPayment(paymentId: string, reason: string): Promise<void> {
    unwrap(await this.db.rpc('accounts_reject_payment', { p_payment: paymentId, p_reason: reason }));
  }

  async reverseAccountsPayment(paymentId: string, reason: string): Promise<void> {
    unwrap(await this.db.rpc('accounts_reverse_payment', { p_payment: paymentId, p_reason: reason }));
  }

  async confirmAndReturn(customerId: string, note: string | null): Promise<void> {
    unwrap(await this.db.rpc('accounts_confirm_and_return', { p_customer: customerId, p_note: note }));
  }

  async returnToLeads(customerId: string, reason: string | null): Promise<void> {
    unwrap(await this.db.rpc('accounts_return_to_leads', { p_customer: customerId, p_reason: reason }));
  }

  async assignPaymentOwner(customerId: string, ownerId: string | null): Promise<void> {
    unwrap(await this.db.rpc('assign_payment_owner', { p_customer: customerId, p_owner: ownerId }));
  }

  async addPaymentFollowUp(customerId: string, outcome: string, note: string, nextFollowUpAt: string | null): Promise<string> {
    return unwrap(
      await this.db.rpc('add_payment_followup', { p_customer: customerId, p_outcome: outcome, p_note: note, p_next_follow_up_at: nextFollowUpAt })
    ) as string;
  }

  async partPayments(q: PartPaymentsQuery): Promise<PartPaymentsPage> {
    return unwrap(
      await this.db.rpc('part_payments_list', {
        p_status: q.status,
        p_search: q.search ?? null,
        p_salesperson: q.salesperson ?? null,
        p_accounts_owner: q.accountsOwner ?? null,
        p_from: q.from ?? null,
        p_to: q.to ?? null,
        p_followup: q.followUp ?? null,
        p_sort: q.sort,
        p_page: q.page,
        p_page_size: q.pageSize,
        // Only sent for a sub-department view, so databases without the latest migration keep working.
        ...(q.departmentId && q.division ? { p_department: q.departmentId, p_division: q.division } : {})
      })
    ) as PartPaymentsPage;
  }
}

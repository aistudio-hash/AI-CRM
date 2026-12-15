import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarPlus, Eye, Inbox, Pencil, Plus, Search } from 'lucide-react';
import { BookDemoDialog } from '../../demo-pipeline/BookDemo';
import type { InboundLead, LeadAccountsFilter, LeadScope, LeadScopeRow, LeadStatus, Paginated, PipelineCounts, PipelineCustomer, TeamDivision } from '../../../../shared/contracts';
import { LEAD_STATUSES } from '../../../../shared/contracts';
import { WorkflowBadge } from '../../payments/PaymentBits';
import { errorMessage } from '../../../lib/api/client';
import { rowOpen } from '../../../lib/rowClick';
import { leadScopeApi, pipelineApi, type PipelineQuery } from '../../../lib/api/endpoints';
import { UploadLeadsButton } from '../../leads/LeadUpload';
import { TagChip } from '../../leadTags/TagChip';
import { useLeadTags } from '../../leadTags/useLeadTags';
import { FilterChips, FilterDrawer, MultiSelect, tagOptions, useSessionState, type FilterChip } from '../../leadTags/TagFilters';
import { CrocodialSourceFilters, NO_CROC_SOURCE, crocSourceChips, useCrocodialFilterOptions, type CrocSource } from '../../crocodial/CrocodialSourceFilters';
import { AccountsDetails, LEAD_SCOPE_EMPTY, LeadOwner, LeadScopeTabs, ReadOnlyLeadDialog, useLeadScopeCounts } from '../../leads/LeadScope';
import { chipRow, PhoneFold } from '../../common/PhoneFold';
import {
  Avatar,
  btn,
  Card,
  ErrorBanner,
  formatFollowUp,
  LEAD_SOURCES,
  LEAD_STATUS_LABEL,
  LEAD_STATUS_TONE,
  notifyPipelineChanged,
  Pager,
  Pill,
  selectCls,
  ServiceChips,
  Spinner,
  useDebounced,
  usePipelineRealtime,
  useServiceCatalog
} from './shared';

type FollowUpFilter = '' | 'TODAY' | 'OVERDUE' | 'THIS_WEEK' | 'NONE';

/** Follow-up windows are computed in the user's own timezone. */
function followUpRange(f: FollowUpFilter): Pick<PipelineQuery, 'followUpFrom' | 'followUpTo' | 'noFollowUp'> {
  if (!f) return {};
  if (f === 'NONE') return { noFollowUp: true };
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = new Date(today.getTime() + 86400000);
  if (f === 'TODAY') return { followUpFrom: today.toISOString(), followUpTo: tomorrow.toISOString() };
  if (f === 'OVERDUE') return { followUpTo: now.toISOString() };
  return { followUpFrom: today.toISOString(), followUpTo: new Date(today.getTime() + 7 * 86400000).toISOString() };
}

type Tab = '' | LeadStatus | LeadAccountsFilter;
const TABS: Tab[] = ['', 'NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY', 'RETURNED', 'WITH_ACCOUNTS'];
// with the five lead filters, Returned and With Accounts are filters of their own (Returned by Accounts, To Accounts)
const STATUS_TABS: Tab[] = ['', 'NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY'];

/** A row of the filtered list: the lead as the database returns it for the filter, shaped like a pipeline lead for the table. */
type LeadRow = PipelineCustomer & { scopeRow?: LeadScopeRow };
const fromScopeRow = (r: LeadScopeRow): LeadRow =>
  ({
    id: r.id, name: r.name, company: r.company, phone: r.phone, email: r.email, services: r.services, leadSource: r.leadSource, nextFollowUpAt: r.nextFollowUpAt,
    leadStatus: r.leadStatus, paymentWorkflow: r.paymentWorkflow, owner: r.owner, createdBy: r.owner, scopeRow: r
  }) as unknown as LeadRow;
/** (20270322000100) Server-side sorts of the leads list. */
const LEAD_SORTS: { id: NonNullable<PipelineQuery['sort']>; label: string }[] = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'updated', label: 'Recently updated' },
  { id: 'tagName', label: 'Tag name (A-Z)' },
  { id: 'tagOrder', label: 'Tag order' },
  { id: 'lastCall', label: 'Last call' },
  { id: 'owner', label: 'Employee name' }
];
interface AdvancedFilters { tagIds: string[]; crocStatuses: string[]; createdFrom: string; createdTo: string; sort: NonNullable<PipelineQuery['sort']>; source?: CrocSource }
const NO_ADVANCED: AdvancedFilters = { tagIds: [], crocStatuses: [], createdFrom: '', createdTo: '', sort: 'newest', source: NO_CROC_SOURCE };
const TAB_LABEL = (t: Tab) => (t === 'WITH_ACCOUNTS' ? 'With Accounts' : t === 'RETURNED' ? 'Returned from Accounts' : t ? LEAD_STATUS_LABEL[t] : 'All');

/**
 * Optional Super Admin / Department Head mode (all props default to the Sales
 * Team Member behaviour): lists the leads of one sub-department, shows who
 * added each lead and cannot add leads.
 */
export interface LeadsViewScope {
  departmentId: string;
  division: TeamDivision;
  /** Start with one team member's leads. */
  initialOwnerId?: string;
  /** Team members offered in the "added by" filter. */
  members?: { id: string; fullName: string }[];
  title?: string;
  subtitle?: string;
  /** Label of the row button (the details are read-only), default "View". */
  actionLabel?: string;
}

export const LeadsView: React.FC<{
  counts: Pick<PipelineCounts, 'leads'> | null;
  showInbound?: boolean;
  onAdd: () => void;
  onEdit: (id: string) => void;
  scope?: LeadsViewScope;
  /** Only the signed-in person's own leads (a Team Lead's or Department Head's "My Leads"). */
  mine?: boolean;
  /** Business Associate: the five filters (All Leads, My Leads, Department Leads, To Accounts, Returned by Accounts) above the list. */
  leadFilters?: boolean;
  /** Sales Executive: "Send to Appointo" next to Edit opens the same demo booking form as the Telecaller's (20270502000200); the lead stays here. */
  appointo?: boolean;
}> = ({ counts, showInbound = true, onAdd, onEdit, scope, leadFilters = false, mine = false, appointo = false }) => {
  const [appointoLead, setAppointoLead] = useState<string | null>(null);
  const [lscope, setLscope] = useState<LeadScope>('ALL');
  const { counts: scopeCounts, error: scopeCountsError, refresh: refreshScopeCounts } = useLeadScopeCounts();
  const [statusCounts, setStatusCounts] = useState<Partial<Record<LeadStatus, number>>>({});
  const [viewRow, setViewRow] = useState<LeadScopeRow | null>(null);
  const [owner, setOwner] = useState(scope?.initialOwnerId || '');
  const { items: services, byCode } = useServiceCatalog();
  // the filters are kept for this browser tab (per view), so opening a lead and coming back keeps them
  const keyBase = `crm:leads-filters:${scope ? `${scope.departmentId}:${scope.division}` : mine ? 'mine' : leadFilters ? 'ba' : 'own'}`;
  const [search, setSearch] = useSessionState(`${keyBase}:search`, '');
  const [service, setService] = useSessionState(`${keyBase}:service`, '');
  const [source, setSource] = useSessionState(`${keyBase}:source`, '');
  const [followUp, setFollowUp] = useSessionState<FollowUpFilter>(`${keyBase}:followUp`, '');
  const [status, setStatus] = useSessionState<Tab>(`${keyBase}:status`, '');
  // Lead tags: a chip on each lead, and (20270322000100) the advanced filters: tags (any of), original Crocodial status, created
  // dates and a server-side sort. The five lead filters of a Business Associate are answered by another query that has none of these yet.
  const { tags, byId: tagById } = useLeadTags(scope?.departmentId);
  const advancedOn = !(leadFilters && !scope);
  const [adv, setAdv] = useSessionState<AdvancedFilters>(`${keyBase}:advanced`, NO_ADVANCED);
  const setA = (patch: Partial<AdvancedFilters>) => setAdv(a => ({ ...a, ...patch }));
  const [tagCounts, setTagCounts] = useState<Record<string, number> | null>(null);
  const [crocStatuses, setCrocStatuses] = useState<{ status: string; leads: number }[]>([]);
  useEffect(() => {
    if (!advancedOn) return;
    pipelineApi.crocodialStatuses().then(setCrocStatuses, err => console.warn('[leads] Crocodial statuses failed', errorMessage(err)));
  }, [advancedOn]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<LeadRow> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const debounced = useDebounced(search.trim());
  const searchRef = useRef<HTMLInputElement>(null);
  const requestSeq = useRef(0);

  // (20270402000100) Crocodial Admin account / branch (options: the real combinations the caller may see; filtered in the database)
  const source2: CrocSource = adv.source ?? NO_CROC_SOURCE;
  const crocSourceOptions = useCrocodialFilterOptions(advancedOn);
  const advancedQuery: Partial<PipelineQuery> = advancedOn
    ? {
        leadTagIds: adv.tagIds.length ? adv.tagIds.join(',') : undefined,
        crocStatuses: adv.crocStatuses.length ? adv.crocStatuses.join(',') : undefined,
        crocConnectionId: source2.connectionId || undefined,
        crocBranchId: source2.branchId ? Number(source2.branchId) : undefined,
        createdFrom: adv.createdFrom || undefined,
        createdTo: adv.createdTo || undefined
      }
    : {};
  const advKey = JSON.stringify(advancedOn ? adv : null);
  /** The list's filters other than the advanced ones (for the tag counts). */
  const baseQuery = (): PipelineQuery => ({
    stage: 'LEAD',
    ...(scope ? { departmentId: scope.departmentId, division: scope.division, ownerId: owner || undefined } : {}),
    mine: mine || undefined,
    search: debounced || undefined,
    service: service || undefined,
    source: source || undefined,
    leadStatus: (LEAD_STATUSES as readonly string[]).includes(status) ? (status as LeadStatus) : undefined,
    accounts: status === 'WITH_ACCOUNTS' || status === 'RETURNED' ? status : undefined,
    ...followUpRange(followUp)
  });
  const clearAll = () => {
    setSearch(''); setService(''); setSource(''); setFollowUp(''); setStatus(''); setAdv(NO_ADVANCED);
    if (scope?.members) setOwner('');
  };
  const memberName = (id: string) => scope?.members?.find(m => m.id === id)?.fullName || 'Team member';
  const chips: FilterChip[] = [
    ...(debounced ? [{ key: 'q', label: `Search: ${debounced}`, onRemove: () => setSearch('') }] : []),
    ...(service ? [{ key: 'svc', label: `Service: ${services.find(x => x.code === service)?.name || service}`, onRemove: () => setService('') }] : []),
    ...(source ? [{ key: 'src', label: `Source: ${source}`, onRemove: () => setSource('') }] : []),
    ...(owner && scope?.members ? [{ key: 'own', label: `Employee: ${memberName(owner)}`, onRemove: () => setOwner('') }] : []),
    ...(followUp ? [{ key: 'fu', label: `Follow-up: ${({ TODAY: 'Due today', OVERDUE: 'Overdue', THIS_WEEK: 'Next 7 days', NONE: 'None set' } as const)[followUp]}`, onRemove: () => setFollowUp('') }] : []),
    ...(status ? [{ key: 'st', label: (LEAD_STATUSES as readonly string[]).includes(status) ? `Counts as: ${TAB_LABEL(status)}` : TAB_LABEL(status), onRemove: () => setStatus('') }] : []),
    ...(advancedOn
      ? [
          ...adv.tagIds.map(id => ({ key: `tag:${id}`, label: `Tag: ${tagById.get(id)?.label || 'Unknown tag'}`, onRemove: () => setA({ tagIds: adv.tagIds.filter(x => x !== id) }) })),
          ...crocSourceChips({ ...source2, division: '' }, crocSourceOptions, p => setA({ source: { ...source2, ...p } })),
          ...adv.crocStatuses.map(c => ({ key: `cs:${c}`, label: `Crocodial: ${c}`, onRemove: () => setA({ crocStatuses: adv.crocStatuses.filter(x => x !== c) }) })),
          ...(adv.createdFrom || adv.createdTo
            ? [{ key: 'created', label: `Created ${adv.createdFrom || '…'} to ${adv.createdTo || '…'}`, onRemove: () => setA({ createdFrom: '', createdTo: '' }) }]
            : [])
        ]
      : [])
  ];
  const activeCount = chips.length;

  const load = useCallback(() => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    if (leadFilters && !scope) {
      // the five filters: the database decides which leads each one holds and counts them the same way
      leadScopeApi
        .list({
          scope: lscope,
          page,
          pageSize: 10,
          search: debounced || undefined,
          service: service || undefined,
          source: source || undefined,
          status: (LEAD_STATUSES as readonly string[]).includes(status) ? status : undefined,
          sort: followUp ? 'followUp' : 'newest',
          ...followUpRange(followUp)
        })
        .then(
          res => {
            if (seq !== requestSeq.current) return;
            setData({ items: res.items.map(fromScopeRow), page: res.page, pageSize: res.pageSize, total: res.total });
            setStatusCounts(res.statusCounts);
            refreshScopeCounts();
          },
          err => seq === requestSeq.current && setError(errorMessage(err))
        )
        .finally(() => seq === requestSeq.current && setLoading(false));
      return;
    }
    pipelineApi
      .list({
        stage: 'LEAD',
        ...(scope ? { departmentId: scope.departmentId, division: scope.division, ownerId: owner || undefined } : {}),
        mine: mine || undefined,
        page,
        pageSize: 10,
        search: debounced || undefined,
        service: service || undefined,
        source: source || undefined,
        leadStatus: (LEAD_STATUSES as readonly string[]).includes(status) ? (status as LeadStatus) : undefined,
        accounts: status === 'WITH_ACCOUNTS' || status === 'RETURNED' ? status : undefined,
        ...advancedQuery,
        sort: followUp ? 'followUp' : adv.sort,
        ...followUpRange(followUp)
      })
      .then(
        res => seq === requestSeq.current && setData(res),
        err => seq === requestSeq.current && setError(errorMessage(err))
      )
      .finally(() => seq === requestSeq.current && setLoading(false));
  }, [page, debounced, service, source, status, followUp, advKey, scope?.departmentId, scope?.division, owner, lscope, leadFilters, mine]);

  useEffect(load, [load]);
  // a changed filter starts again at page 1
  useEffect(() => setPage(1), [debounced, service, source, status, followUp, advKey, owner, lscope]);
  /** The tag counts follow the other filters; they are read again the next time the tag list is opened. */
  useEffect(() => setTagCounts(null), [debounced, service, source, status, followUp, owner, adv.crocStatuses, adv.createdFrom, adv.createdTo, source2.connectionId, source2.branchId]);
  const countTags = () => {
    if (tagCounts || !tags.length) return;
    pipelineApi
      .tagCounts({ ...baseQuery(), ...advancedQuery, leadTagIds: undefined }, tags.map(t => t.id).slice(0, 60))
      .then(setTagCounts, err => console.warn('[leads] tag counts failed', errorMessage(err)));
  };
  // a lead that is not mine is for reading only; mine opens as before
  const openRow = (l: LeadRow) => (l.scopeRow && !l.scopeRow.isMine ? setViewRow(l.scopeRow) : onEdit(l.id));
  const rowWithAccounts = (l: LeadRow) => leadFilters && !!l.scopeRow?.accounts && (lscope === 'TO_ACCOUNTS' || lscope === 'RETURNED');
  const tabs = leadFilters && !scope ? STATUS_TABS : TABS;
  usePipelineRealtime(load);

  // Ctrl/Cmd+K focuses search, as shown in the design.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const rowActions = (l: LeadRow) => (
    <>
        <button type="button" className={btn.secondary} onClick={() => openRow(l)} aria-label={`${scope || (l.scopeRow && !l.scopeRow.isMine) ? 'View' : l.paymentWorkflow === 'PENDING_PAYMENT_CONFIRMATION' ? 'Open' : 'Edit'} lead ${l.name}`}>
          {scope || (l.scopeRow && !l.scopeRow.isMine) ? <Eye className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}{' '}
          {scope ? scope.actionLabel || 'View' : l.scopeRow && !l.scopeRow.isMine ? 'View' : l.paymentWorkflow === 'PENDING_PAYMENT_CONFIRMATION' ? 'Open' : 'Edit'}
        </button>
        {appointo && !scope && !(l.scopeRow && !l.scopeRow.isMine) && (
          <button type="button" className={`${btn.secondary} sm:ml-2`} onClick={() => setAppointoLead(l.id)} aria-label={`Send ${l.name} to Appointo`}>
            <CalendarPlus className="w-3.5 h-3.5" /> Send to Appointo
          </button>
        )}
    </>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">Pipeline / Leads</p>
          <h1 className="text-2xl font-bold text-slate-900 mt-1">{scope?.title || 'Leads'}</h1>
          <p className="text-sm text-slate-500 mt-0.5">{scope?.subtitle || (leadFilters && scopeCounts?.departmentView !== false ? 'Customers interested in our services: your own leads, and your department\'s leads to view.' : leadFilters ? 'Customers interested in our services. You see only your own leads.' :'Customers interested in our services. You see only the leads assigned to you.')}</p>
        </div>
        {!scope && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={`${btn.primary} py-2.5`} onClick={onAdd}>
              <Plus className="w-4 h-4" /> Add lead
            </button>
            <UploadLeadsButton onUploaded={() => { load(); notifyPipelineChanged(); }} />
          </div>
        )}
      </div>

      {showInbound && <InboundStrip onClaimed={id => onEdit(id)} />}
      {appointoLead && <BookDemoDialog leadId={appointoLead} assign={{}} onClose={() => setAppointoLead(null)} />}

      <Card className="overflow-hidden">
        <div className="p-4 space-y-3">
          {leadFilters && !scope && <LeadScopeTabs scope={lscope} onChange={setLscope} counts={scopeCounts} />}
          {leadFilters && !scope && scopeCountsError && <ErrorBanner message={scopeCountsError} onRetry={refreshScopeCounts} />}
          <div className="flex flex-col lg:flex-row gap-2">
            <label className="relative flex-1">
              <span className="sr-only">Search leads</span>
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search by customer, business, phone or service"
                className="w-full pl-9 pr-16 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
              />
              <kbd className="hidden sm:block absolute right-3 top-1/2 -translate-y-1/2 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">Ctrl K</kbd>
            </label>
            {/* on a phone the dropdowns fold behind "Show filters" so the leads start on the first screen */}
            <PhoneFold label="filters" testId="leads-filters">
            <div className="flex flex-col lg:flex-row gap-2">
            <select aria-label="Filter by service" className={selectCls} value={service} onChange={e => setService(e.target.value)}>
              <option value="">All services</option>
              {/* grouped by catalogue category: similar names belong to different teams (Meta Ads under Amuwa Design Studio vs Meta Ads Management) */}
              {[...new Set(services.map(s => s.category))].map(cat => (
                <optgroup key={cat} label={cat}>
                  {services.filter(s => s.category === cat).map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
                </optgroup>
              ))}
            </select>
            <select aria-label="Filter by source" className={selectCls} value={source} onChange={e => setSource(e.target.value)}>
              <option value="">All sources</option>
              {LEAD_SOURCES.map(s => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {scope?.members && (
              <select aria-label="Filter by team member" className={selectCls} value={owner} onChange={e => setOwner(e.target.value)}>
                <option value="">All team members</option>
                {scope.members.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.fullName}
                  </option>
                ))}
              </select>
            )}
            <select aria-label="Filter by follow-up" className={selectCls} value={followUp} onChange={e => setFollowUp(e.target.value as FollowUpFilter)}>
              <option value="">Any follow-up</option>
              <option value="TODAY">Due today</option>
              <option value="OVERDUE">Overdue</option>
              <option value="THIS_WEEK">Next 7 days</option>
              <option value="NONE">No follow-up set</option>
            </select>
            </div>
            </PhoneFold>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="tablist" aria-label="Lead status" className={`${chipRow} gap-1.5 max-w-full`}>
              {tabs.map(t => {
                const active = status === t;
                const filtered = leadFilters && !scope;
                const n = filtered
                  ? t ? statusCounts[t as LeadStatus] ?? 0 : scopeCounts ? scopeCounts[({ ALL: 'all', MINE: 'mine', DEPARTMENT: 'department', TO_ACCOUNTS: 'toAccounts', RETURNED: 'returned' } as const)[lscope]] : null
                  : counts ? (t ? counts.leads[t] : counts.leads.all) : null;
                return (
                  <button
                    key={t || 'ALL'}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setStatus(t)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      active ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {TAB_LABEL(t)} {n !== null && <span className={active ? 'text-slate-300' : 'text-slate-400'}>{n}</span>}
                  </button>
                );
              })}
            </div>
          </div>
          {advancedOn && (
            <FilterDrawer activeCount={adv.tagIds.length + adv.crocStatuses.length + (source2.connectionId ? 1 : 0) + (source2.branchId ? 1 : 0) + (adv.createdFrom || adv.createdTo ? 1 : 0)} label="More filters">
              {tags.length > 0 && (
                <MultiSelect
                  label="Tags"
                  testId="lead-tag-filter"
                  options={tagOptions(tags, tagCounts)}
                  value={adv.tagIds}
                  onChange={tagIds => setA({ tagIds })}
                  onOpen={countTags}
                  searchPlaceholder="Search tags"
                  emptyText="No tags yet."
                />
              )}
              <CrocodialSourceFilters options={crocSourceOptions} departmentId={scope?.departmentId} value={source2} onChange={source => setA({ source })} noDivision />
              {crocStatuses.length > 0 && (
                <MultiSelect
                  label="Crocodial status"
                  testId="lead-croc-filter"
                  options={crocStatuses.map(c => ({ id: c.status, label: c.status, count: c.leads }))}
                  value={adv.crocStatuses}
                  onChange={v => setA({ crocStatuses: v })}
                  searchPlaceholder="Search Crocodial statuses"
                />
              )}
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                Created from
                <input type="date" aria-label="Created from" className={selectCls} value={adv.createdFrom} max={adv.createdTo || undefined} onChange={e => setA({ createdFrom: e.target.value })} />
              </label>
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                to
                <input type="date" aria-label="Created to" className={selectCls} value={adv.createdTo} min={adv.createdFrom || undefined} onChange={e => setA({ createdTo: e.target.value })} />
              </label>
              <select aria-label="Sort leads" className={selectCls} value={followUp ? 'followUp' : adv.sort} disabled={!!followUp} title={followUp ? 'Sorted by follow-up while a follow-up filter is on' : undefined} onChange={e => setA({ sort: e.target.value as AdvancedFilters['sort'] })}>
                {followUp && <option value="followUp">Follow-up date</option>}
                {LEAD_SORTS.map(o => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </FilterDrawer>
          )}
          <FilterChips chips={chips} onClearAll={clearAll} />
          {data && (
            <p className="text-xs text-slate-500" aria-live="polite" data-testid="leads-match-count">
              {activeCount ? `Showing ${data.total} matching lead${data.total === 1 ? '' : 's'} · ${activeCount} active filter${activeCount === 1 ? '' : 's'}` : `${data.total} lead${data.total === 1 ? '' : 's'}`}
            </p>
          )}
        </div>

        {error && (
          <div className="px-4 pb-4">
            <ErrorBanner message={error} onRetry={load} />
          </div>
        )}

        {/* a phone gets one card per lead (status and actions visible without swiping); the table from 768 px up */}
        {data && data.items.length > 0 && (
          <ul className="md:hidden divide-y divide-slate-100 border-t border-slate-100" data-testid="leads-cards" aria-busy={loading}>
            {data.items.map(l => {
              const f = formatFollowUp(l.nextFollowUpAt);
              const t = l.leadTagId ? tagById.get(l.leadTagId) : undefined;
              return (
                <li key={l.id} className={`px-4 py-3 space-y-2 ${loading ? 'opacity-60' : ''}`}>
                  <div className="flex items-start gap-3">
                    <Avatar name={l.name} />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900 text-sm truncate">{l.name}</div>
                      {l.company && <div className="text-xs text-slate-500 truncate">{l.company}</div>}
                      {l.scopeRow && lscope !== 'MINE' && <LeadOwner row={l.scopeRow} />}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Pill tone={LEAD_STATUS_TONE[l.leadStatus]}>{LEAD_STATUS_LABEL[l.leadStatus]}</Pill>
                    <WorkflowBadge workflow={l.paymentWorkflow} />
                    {t && !t.seed && <TagChip tag={t} />}
                  </div>
                  <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                    {l.phone && <a href={`tel:${l.phone}`} className="font-semibold text-indigo-700">{l.phone}</a>}
                    {l.nextFollowUpAt && <span className={f.urgent ? 'text-rose-700 font-bold' : ''}>Follow-up: {f.text}</span>}
                    {l.leadSource && <span>{l.leadSource}</span>}
                  </div>
                  <div className="flex flex-wrap gap-2">{rowActions(l)}</div>
                  {rowWithAccounts(l) && <AccountsDetails row={l.scopeRow!} scope={lscope} />}
                </li>
              );
            })}
          </ul>
        )}
        <div className={data && data.items.length > 0 ? 'hidden md:block overflow-x-auto' : 'overflow-x-auto'}>
          <table className="w-full text-left text-sm min-w-[860px]">
            <thead className="text-[11px] text-slate-500 bg-slate-50/60">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">Customer</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Phone</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Services interested</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Source</th>
                {scope && <th scope="col" className="px-4 py-2.5 font-medium">Added by / Owner</th>}
                <th scope="col" className="px-4 py-2.5 font-medium">Follow-up</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Tag</th>
                <th scope="col" className="px-4 py-2.5 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100" aria-busy={loading}>
              {loading && !data ? (
                <tr>
                  <td colSpan={scope ? 9 : 8} className="p-4">
                    <span className="sr-only"><Spinner label="Loading leads…" /></span>
                    <div className="space-y-3" aria-hidden="true" data-testid="leads-skeleton">
                      {[0, 1, 2, 3].map(i => <div key={i} className="h-9 rounded-lg bg-slate-100 animate-pulse" />)}
                    </div>
                  </td>
                </tr>
              ) : data && data.items.length === 0 ? (
                <tr>
                  <td colSpan={scope ? 9 : 8} className="py-12 text-center text-sm text-slate-500">
                    {activeCount ? (
                      <>
                        No leads match these filters.{' '}
                        <button type="button" className="font-semibold text-indigo-700 underline" onClick={clearAll}>Clear all filters</button>
                      </>
                    ) : leadFilters && !scope ? `${LEAD_SCOPE_EMPTY[lscope].title}. ${LEAD_SCOPE_EMPTY[lscope].text}` : scope ? 'No leads have been added by this team yet.' : 'No leads yet. Add your first lead to get started.'}
                  </td>
                </tr>
              ) : (
                data?.items.map(l => {
                  const f = formatFollowUp(l.nextFollowUpAt);
                  return (
                    <React.Fragment key={l.id}>
                    <tr {...rowOpen(() => openRow(l))} className={`hover:bg-slate-50/60 focus-visible:bg-indigo-50/50 focus-visible:outline-none ${loading ? 'opacity-60' : ''}`}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={l.name} />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 text-[13px] truncate">{l.name}</div>
                            <div className="text-xs text-slate-500 truncate">{l.company}</div>
                            {l.scopeRow && lscope !== 'MINE' && <LeadOwner row={l.scopeRow} />}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">{l.phone}</td>
                      <td className="px-4 py-3">
                        <ServiceChips codes={l.services} catalog={byCode} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{l.leadSource || '-'}</td>
                      {scope && (
                        <td className="px-4 py-3 text-xs text-slate-700">
                          <div className="font-semibold">{l.createdBy?.fullName || '-'}</div>
                          {l.owner && l.owner.id !== l.createdBy?.id && <div className="text-slate-500">Owner: {l.owner.fullName}</div>}
                        </td>
                      )}
                      <td className={`px-4 py-3 text-xs whitespace-nowrap ${f.urgent ? 'text-rose-700 font-bold' : 'text-slate-700'}`}>{f.text}</td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1">
                          <Pill tone={LEAD_STATUS_TONE[l.leadStatus]}>{LEAD_STATUS_LABEL[l.leadStatus]}</Pill>
                          <WorkflowBadge workflow={l.paymentWorkflow} />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {(() => {
                          const t = l.leadTagId ? tagById.get(l.leadTagId) : undefined;
                          return t && !t.seed ? <TagChip tag={t} /> : <span className="text-xs text-slate-400">-</span>;
                        })()}
                      </td>
                      <td className="px-4 py-3">
                        {rowActions(l)}
                      </td>
                    </tr>
                    {rowWithAccounts(l) && (
                      <tr>
                        <td colSpan={scope ? 9 : 8} className="px-4 pb-3 pt-0">
                          <AccountsDetails row={l.scopeRow!} scope={lscope} />
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {data && <Pager page={page} pageSize={10} total={data.total} noun="leads" onPage={setPage} />}
      </Card>
      {viewRow && <ReadOnlyLeadDialog row={viewRow} scope={lscope} onClose={() => setViewRow(null)} serviceNames={viewRow.serviceNames} />}
    </div>
  );
};

/** Website/WhatsApp enquiries not yet taken by anyone in the team. */
const InboundStrip: React.FC<{ onClaimed: (customerId: string) => void }> = ({ onClaimed }) => {
  const [items, setItems] = useState<InboundLead[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    pipelineApi.inbound().then(setItems, err => console.warn('[pipeline] inbound failed', errorMessage(err)));
  }, []);
  useEffect(load, [load]);

  if (!items.length) return null;
  const claim = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      const c = await pipelineApi.claimInbound(id);
      notifyPipelineChanged();
      onClaimed(c.id);
    } catch (err) {
      setError(errorMessage(err));
      load();
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
        <Inbox className="w-4 h-4 text-indigo-600" /> New enquiries ({items.length})
        <span className="text-xs font-normal text-slate-500">From your website and WhatsApp - take one to add it to your leads.</span>
      </div>
      {error && (
        <div className="mt-2">
          <ErrorBanner message={error} />
        </div>
      )}
      <ul className="mt-3 flex gap-2 overflow-x-auto pb-1">
        {items.slice(0, 10).map(l => (
          <li key={l.id} className="shrink-0 w-60 p-3 rounded-xl border border-slate-200 bg-slate-50/50">
            <div className="text-[13px] font-semibold text-slate-900 truncate">{l.name}</div>
            <div className="text-xs text-slate-500 truncate">
              {l.company || 'No business name'} · {l.channel || 'Inbound'}
            </div>
            <button type="button" className={`${btn.secondary} mt-2 w-full`} disabled={busy !== null} onClick={() => claim(l.id)}>
              {busy === l.id ? 'Adding…' : 'Take this lead'}
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
};

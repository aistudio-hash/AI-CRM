import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  LEAD_STAGES,
  type LeadStage,
  type Paginated,
  type SalesPipelineLead,
  type SalesPipelineOverview,
  type ServicePackage
} from '../../../../shared/contracts';
import { ApiError, errorMessage } from '../../../lib/api/client';
import { pipelineApi } from '../../../lib/api/endpoints';
import { fmtDateTime } from '../../payments/PaymentBits';
import { PhoneFold } from '../../common/PhoneFold';
import { btn, Card, ErrorBanner, LEAD_SOURCES, LEAD_STATUS_LABEL, money, Pager, Pill, selectCls, Spinner, useServiceCatalog } from './shared';
import { STAGE_LABEL, STAGE_TONE } from './LeadStage';

type View = 'kanban' | 'table' | 'employee' | 'department';
const VIEWS: { id: View; label: string }[] = [
  { id: 'kanban', label: 'Kanban' },
  { id: 'table', label: 'Table' },
  { id: 'employee', label: 'Employee-wise' },
  { id: 'department', label: 'Department-wise' }
];

interface Filters {
  departmentId: string;
  ownerId: string;
  leadStatus: string;
  source: string;
  serviceCode: string;
  packageId: string;
  saleStatus: string;
  createdFrom: string;
  createdTo: string;
  followUpFrom: string;
  followUpTo: string;
}
const NO_FILTERS: Filters = { departmentId: '', ownerId: '', leadStatus: '', source: '', serviceCode: '', packageId: '', saleStatus: '', createdFrom: '', createdTo: '', followUpFrom: '', followUpTo: '' };
/** Only the filters that are set go to the server. */
const toParams = (f: Filters): Record<string, string> => Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ''));
const LEAD_STATUSES = ['NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY'] as const;
const KANBAN_PAGE = 10;

const count = (o: SalesPipelineOverview | null, s: LeadStage): number => o?.stages[s] ?? 0;

const SummaryCard: React.FC<{ label: string; value: number | string; testId: string }> = ({ label, value, testId }) => (
  <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5" data-testid={testId}>
    <p className="text-[11px] font-semibold text-slate-500">{label}</p>
    <p className="mt-0.5 text-xl font-bold text-slate-900">{value}</p>
  </div>
);

/** One lead as a card: the lead page opens from it only for a lead (a Potential, Onboarding or Lost one lives on its own page). */
const LeadCard: React.FC<{ lead: SalesPipelineLead; onOpen?: (id: string) => void }> = ({ lead, onOpen }) => {
  const canOpen = !!onOpen && lead.lifecycleStage === 'LEAD';
  const body = (
    <>
      <p className="text-sm font-semibold text-slate-900 break-words">{lead.name}</p>
      {lead.company && <p className="text-xs text-slate-500 break-words">{lead.company}</p>}
      <p className="mt-1 text-[11px] text-slate-500">{[lead.owner?.fullName, lead.source].filter(Boolean).join(' · ')}</p>
      {lead.nextFollowUpAt && <p className="mt-0.5 text-[11px] text-slate-600">Follow-up {fmtDateTime(lead.nextFollowUpAt)}</p>}
      {lead.dealAmount !== null && lead.dealAmount > 0 && <p className="mt-0.5 text-[11px] text-slate-600">Deal {money(lead.dealAmount)}</p>}
    </>
  );
  return (
    <li data-testid="board-card" className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
      {canOpen ? (
        <button type="button" className="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 rounded-lg" onClick={() => onOpen(lead.id)} aria-label={`Open ${lead.name}`}>
          {body}
        </button>
      ) : (
        body
      )}
    </li>
  );
};

/** A Kanban column: the first leads of the stage, "Load more" for the rest. It reads again when the filters change. */
const KanbanColumn: React.FC<{ stage: LeadStage; total: number; filters: Record<string, string>; onOpen?: (id: string) => void }> = ({ stage, total, filters, onOpen }) => {
  const [items, setItems] = useState<SalesPipelineLead[]>([]);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(filters);
  const load = useCallback(async (p: number, reset: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const r = await pipelineApi.boardLeads({ ...filters, stage, page: p, pageSize: KANBAN_PAGE });
      setItems(prev => (reset ? r.items : [...prev, ...r.items]));
      setPage(p);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, stage]);
  useEffect(() => {
    if (total > 0) void load(1, true);
    else setItems([]);
  }, [load, total]);
  return (
    <section className="w-64 shrink-0 snap-start rounded-2xl bg-slate-50 border border-slate-200/80 p-2.5" aria-label={`${STAGE_LABEL[stage]}, ${total} leads`} data-testid={`column-${stage}`}>
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <Pill tone={STAGE_TONE[stage]}>{STAGE_LABEL[stage]}</Pill>
        <span className="text-xs font-bold text-slate-600" data-testid={`column-count-${stage}`}>{total}</span>
      </div>
      {error && <p role="alert" className="text-[11px] text-rose-600 px-1 pb-2">{error}</p>}
      {total === 0 ? (
        <p className="px-1 py-3 text-[11px] text-slate-400">No leads.</p>
      ) : (
        <ul className="space-y-2">
          {items.map(l => (
            <LeadCard key={l.id} lead={l} onOpen={onOpen} />
          ))}
        </ul>
      )}
      {items.length < total && (
        <button type="button" className={`${btn.secondary} w-full mt-2`} disabled={busy} onClick={() => void load(page + 1, false)}>
          {busy ? 'Loading…' : `Load more (${total - items.length})`}
        </button>
      )}
    </section>
  );
};

const TableView: React.FC<{ filters: Record<string, string>; onOpen?: (id: string) => void }> = ({ filters, onOpen }) => {
  const [data, setData] = useState<Paginated<SalesPipelineLead> | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(filters);
  useEffect(() => setPage(1), [key]);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await pipelineApi.boardLeads({ ...filters, page, pageSize: 25 }));
    } catch (e) {
      setError(errorMessage(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page]);
  useEffect(() => {
    void load();
  }, [load]);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!data) return <Spinner label="Loading leads…" />;
  if (data.items.length === 0) return <p className="text-sm text-slate-500" data-testid="board-empty">No leads match these filters.</p>;
  return (
    <div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-xs" data-testid="board-table">
          <thead className="bg-slate-50 text-left text-slate-500">
            <tr>
              <th className="px-3 py-2 font-semibold">Lead</th>
              <th className="px-3 py-2 font-semibold">Stage</th>
              <th className="px-3 py-2 font-semibold">Employee</th>
              <th className="px-3 py-2 font-semibold">Source</th>
              <th className="px-3 py-2 font-semibold">Follow-up</th>
              <th className="px-3 py-2 font-semibold">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.items.map(l => (
              <tr key={l.id} data-testid="board-row">
                <td className="px-3 py-2">
                  {onOpen && l.lifecycleStage === 'LEAD' ? (
                    <button type="button" className="font-semibold text-indigo-700 hover:underline text-left" onClick={() => onOpen(l.id)}>{l.name}</button>
                  ) : (
                    <span className="font-semibold text-slate-900">{l.name}</span>
                  )}
                  {l.company && <span className="block text-slate-500">{l.company}</span>}
                </td>
                <td className="px-3 py-2"><Pill tone={STAGE_TONE[l.stage]}>{STAGE_LABEL[l.stage]}</Pill></td>
                <td className="px-3 py-2 text-slate-700">{l.owner?.fullName ?? '—'}</td>
                <td className="px-3 py-2 text-slate-700">{l.source ?? '—'}</td>
                <td className="px-3 py-2 text-slate-700">{l.nextFollowUpAt ? fmtDateTime(l.nextFollowUpAt) : '—'}</td>
                <td className="px-3 py-2 text-slate-700">{fmtDateTime(l.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} noun="leads" onPage={setPage} />
    </div>
  );
};

/** Employee-wise or department-wise: one row each with the count at every stage; a click narrows the board to it. */
const GroupTable: React.FC<{ rows: { key: string; label: string; total: number; won: number; lost: number; followUpsDue?: number; stages: SalesPipelineOverview['stages'] }[]; kind: string; onPick: (key: string) => void }> = ({ rows, kind, onPick }) => {
  if (rows.length === 0) return <p className="text-sm text-slate-500" data-testid="group-empty">No leads match these filters.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-xs" data-testid={`group-${kind}`}>
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>
            <th className="px-3 py-2 font-semibold sticky left-0 bg-slate-50">{kind === 'employee' ? 'Employee' : 'Department'}</th>
            <th className="px-3 py-2 font-semibold text-right">Total</th>
            {LEAD_STAGES.map(s => (
              <th key={s} className="px-2 py-2 font-semibold text-right whitespace-nowrap">{STAGE_LABEL[s]}</th>
            ))}
            {kind === 'employee' && <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Follow-ups due</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map(r => (
            <tr key={r.key} data-testid="group-row">
              <td className="px-3 py-2 sticky left-0 bg-white">
                <button type="button" className="font-semibold text-indigo-700 hover:underline text-left" onClick={() => onPick(r.key)}>{r.label}</button>
              </td>
              <td className="px-3 py-2 text-right font-bold text-slate-900">{r.total}</td>
              {LEAD_STAGES.map(s => (
                <td key={s} className="px-2 py-2 text-right text-slate-700">{r.stages[s] ?? 0}</td>
              ))}
              {kind === 'employee' && <td className="px-3 py-2 text-right text-slate-700">{r.followUpsDue ?? 0}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/**
 * "Pipeline board" (Sales pipeline, Phase 4a): the count of leads at every stage, the follow-ups that are due, and the leads as a Kanban board, a table,
 * per employee or per department, with the filters of the sales spec. The database applies the caller's scope; nothing here decides who sees what.
 * It loads on its own, so an older database (migration 20270530000100 not run yet) shows a note and the rest of the page works.
 */
export const StageBoard: React.FC<{ onOpen?: (id: string) => void; /** The board is about one department (the Managing Director's Wabastore Sales page): the department filter is fixed. */ departmentId?: string }> = ({ onOpen, departmentId }) => {
  const [view, setView] = useState<View>('kanban');
  const fixed: Filters = { ...NO_FILTERS, departmentId: departmentId ?? '' };
  const [f, setF] = useState<Filters>(fixed);
  const set = (patch: Partial<Filters>) => setF(x => ({ ...x, ...patch }));
  const params = useMemo(() => toParams(f), [f]);
  const key = JSON.stringify(params);
  const active = Object.keys(params).filter(k => !(k === 'departmentId' && departmentId)).length;
  const [base, setBase] = useState<SalesPipelineOverview | null>(null);
  const [overview, setOverview] = useState<SalesPipelineOverview | null>(null);
  const [packages, setPackages] = useState<ServicePackage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const [hidden, setHidden] = useState(false);
  const { items: services } = useServiceCatalog();

  const fail = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) setHidden(true);
    else if (e instanceof ApiError && e.status === 503) setNeedsUpdate(true);
    else setError(errorMessage(e));
  }, []);
  // everything the caller may see: the options of the employee and department filters (and the overview itself while no filter is set)
  useEffect(() => {
    pipelineApi.boardOverview(departmentId ? { departmentId } : {}).then(o => { setBase(o); }).catch(fail);
    pipelineApi.servicePackages().then(setPackages).catch(() => setPackages([]));
  }, [fail, departmentId]);
  const load = useCallback(async () => {
    setError(null);
    try {
      setOverview(await pipelineApi.boardOverview(params));
    } catch (e) {
      fail(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, fail]);
  useEffect(() => {
    void load();
  }, [load]);

  if (hidden) return null;
  if (needsUpdate) {
    return (
      <Card className="p-5">
        <h2 className="text-sm font-bold text-slate-900">Pipeline board</h2>
        <p className="mt-2 text-xs text-slate-500" data-testid="board-needs-update">This board needs a database update that has not been applied yet. Ask an administrator to run the latest migrations.</p>
      </Card>
    );
  }
  if (error && !overview) return <ErrorBanner message={error} onRetry={load} />;
  if (!overview) return <Spinner label="Loading the pipeline…" />;

  const employees = base?.byEmployee ?? [];
  const departments = base?.byDepartment ?? [];
  const pickEmployee = (id: string) => { set({ ownerId: id }); setView('kanban'); };
  const pickDepartment = (id: string) => { if (!departmentId) set({ departmentId: id }); setView('kanban'); };

  return (
    <div className="space-y-4" data-testid="stage-board">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Pipeline summary">
        <SummaryCard label="Total leads" value={overview.total} testId="card-total" />
        <SummaryCard label="New leads" value={count(overview, 'NEW_LEAD')} testId="card-new" />
        <SummaryCard label="Assigned leads" value={count(overview, 'ASSIGNED')} testId="card-assigned" />
        <SummaryCard label="Interested leads" value={count(overview, 'INTERESTED')} testId="card-interested" />
        <SummaryCard label="Follow-ups due" value={overview.followUpsDue} testId="card-due" />
        <SummaryCard label="Quotations sent" value={count(overview, 'QUOTATION_SENT')} testId="card-quotation" />
        <SummaryCard label="Won" value={count(overview, 'WON')} testId="card-won" />
        <SummaryCard label="Lost" value={count(overview, 'LOST')} testId="card-lost" />
      </div>

      <Card className="p-3">
        <PhoneFold label="filters" testId="board-filters">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {!departmentId && departments.length > 1 && (
              <select aria-label="Filter by department" className={selectCls} value={f.departmentId} onChange={e => set({ departmentId: e.target.value })}>
                <option value="">All departments</option>
                {departments.map(d => <option key={d.departmentId} value={d.departmentId}>{d.name}</option>)}
              </select>
            )}
            {employees.length > 1 && (
              <select aria-label="Filter by employee" className={selectCls} value={f.ownerId} onChange={e => set({ ownerId: e.target.value })}>
                <option value="">All employees</option>
                {employees.filter(e => e.ownerId).map(e => <option key={e.ownerId as string} value={e.ownerId as string}>{e.fullName ?? 'Unknown'}</option>)}
              </select>
            )}
            <select aria-label="Filter by lead status" className={selectCls} value={f.leadStatus} onChange={e => set({ leadStatus: e.target.value })}>
              <option value="">Any lead status</option>
              {LEAD_STATUSES.map(s => <option key={s} value={s}>{LEAD_STATUS_LABEL[s]}</option>)}
            </select>
            <select aria-label="Filter by source" className={selectCls} value={f.source} onChange={e => set({ source: e.target.value })}>
              <option value="">All sources</option>
              {LEAD_SOURCES.map(s => <option key={s}>{s}</option>)}
            </select>
            <select aria-label="Filter by service" className={selectCls} value={f.serviceCode} onChange={e => set({ serviceCode: e.target.value, packageId: '' })}>
              <option value="">All services</option>
              {[...new Set(services.map(s => s.category))].map(cat => (
                <optgroup key={cat} label={cat}>
                  {services.filter(s => s.category === cat).map(s => <option key={s.code} value={s.code}>{s.name}</option>)}
                </optgroup>
              ))}
            </select>
            <select aria-label="Filter by package" className={selectCls} value={f.packageId} onChange={e => set({ packageId: e.target.value })}>
              <option value="">All packages</option>
              {packages.filter(p => !f.serviceCode || p.serviceCode === f.serviceCode).map(p => <option key={p.id} value={p.id}>{p.serviceName} · {p.name}</option>)}
            </select>
            <select aria-label="Filter by sale status" className={selectCls} value={f.saleStatus} onChange={e => set({ saleStatus: e.target.value })}>
              <option value="">Open, won and lost</option>
              <option value="OPEN">Open</option>
              <option value="WON">Won</option>
              <option value="LOST">Lost</option>
            </select>
            <label className="text-[11px] font-semibold text-slate-500">Created from
              <input type="date" aria-label="Created from" className={`${selectCls} w-full mt-0.5`} value={f.createdFrom} onChange={e => set({ createdFrom: e.target.value })} />
            </label>
            <label className="text-[11px] font-semibold text-slate-500">Created to
              <input type="date" aria-label="Created to" className={`${selectCls} w-full mt-0.5`} value={f.createdTo} onChange={e => set({ createdTo: e.target.value })} />
            </label>
            <label className="text-[11px] font-semibold text-slate-500">Follow-up from
              <input type="date" aria-label="Follow-up from" className={`${selectCls} w-full mt-0.5`} value={f.followUpFrom} onChange={e => set({ followUpFrom: e.target.value })} />
            </label>
            <label className="text-[11px] font-semibold text-slate-500">Follow-up to
              <input type="date" aria-label="Follow-up to" className={`${selectCls} w-full mt-0.5`} value={f.followUpTo} onChange={e => set({ followUpTo: e.target.value })} />
            </label>
          </div>
        </PhoneFold>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <div role="tablist" aria-label="Pipeline view" className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5">
            {VIEWS.map(v => (
              <button key={v.id} type="button" role="tab" aria-selected={view === v.id}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${view === v.id ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
                onClick={() => setView(v.id)}>
                {v.label}
              </button>
            ))}
          </div>
          {active > 0 && <button type="button" className={btn.secondary} onClick={() => setF(fixed)}>Clear {active} filter{active === 1 ? '' : 's'}</button>}
        </div>
      </Card>

      {error && <ErrorBanner message={error} onRetry={load} />}

      {view === 'kanban' && (
        <div className="flex gap-3 overflow-x-auto snap-x pb-2" data-testid="kanban">
          {LEAD_STAGES.map(s => (
            <KanbanColumn key={s} stage={s} total={count(overview, s)} filters={params} onOpen={onOpen} />
          ))}
        </div>
      )}
      {view === 'table' && <TableView filters={params} onOpen={onOpen} />}
      {view === 'employee' && (
        <GroupTable kind="employee" onPick={pickEmployee}
          rows={overview.byEmployee.filter(e => e.ownerId).map(e => ({ key: e.ownerId as string, label: e.fullName ?? 'Unknown', total: e.total, won: e.won, lost: e.lost, followUpsDue: e.followUpsDue, stages: e.stages }))} />
      )}
      {view === 'department' && (
        <GroupTable kind="department" onPick={pickDepartment}
          rows={overview.byDepartment.map(d => ({ key: d.departmentId, label: d.name, total: d.total, won: d.won, lost: d.lost, stages: d.stages }))} />
      )}
    </div>
  );
};

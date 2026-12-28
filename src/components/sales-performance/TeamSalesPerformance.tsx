import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react';
import type {
  SalesMotivationRole, SalesPerformanceOverview, SalesPerformanceOverviewItem, SalesPerformanceShow, SalesPerformanceSort, SalesPerformanceTargetsInForce
} from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { salesPerformanceApi } from '../../lib/api/endpoints';
import { PageTitle } from '../layout/shell';
import { WorkspaceTabs } from '../layout/WorkspaceTabs';
import { todayIso } from '../performance/periods';
import { ROLE_LABEL } from '../sales-motivation/SalesMotivationBoard';
import { Empty, Pager } from '../support-member/SupportParts';
import { btn, Dialog, ErrorBanner, money, selectCls, Spinner } from '../team-member/pipeline/shared';
import { CATEGORY_LABEL, type Choice, count, type FixedKind, figureText, kindWord, periodOf, periodText, RATING_LABEL, stateText, step } from './myPerformance';
import { CATEGORIES } from './performanceTargets';
import { CARD, CustomDates, Meter, periodQuery, PersonReport, RatingBadge, Section } from './PersonReport';
import { ReportCorrection } from './ReportCorrection';
import { clearPendingSalesReport, OPEN_SALES_REPORT_EVENT, pendingSalesReport } from './salesReportEvents';
import { belowText, CATEGORY_KEYS, type GroupTable, groupTables, metRows, pair, place, SCOPE_TEXT, showChoices, SORTS, targetLines } from './teamPerformance';

/**
 * Stage 6 of the Sales performance evaluation: the screen of Team Leads, Department Heads, the CEO, HR and the Managing Director. The database decides whom one
 * sees; the filters only narrow it. A score cannot be changed here: the Managing Director can have a stored report calculated again, with a reason.
 */
const PAGE_SIZE = 25;
const KINDS: { kind: FixedKind; label: string }[] = [{ kind: 'DAY', label: 'Day' }, { kind: 'WEEK', label: 'Week' }, { kind: 'MONTH', label: 'Month' }];
type View = 'people' | 'compare' | 'targets';
interface Filters { departmentId: string; teamId: string; role: SalesMotivationRole | ''; show: SalesPerformanceShow; sort: SalesPerformanceSort; page: number }
const NO_FILTERS: Filters = { departmentId: '', teamId: '', role: '', show: 'ALL', sort: 'SCORE', page: 1 };

const Tile: React.FC<{ label: string; value: string; hint?: string; id: string }> = ({ label, value, hint, id }) => (
  <div className={`${CARD} min-w-0`} data-testid={id}>
    <p className="text-xs font-semibold text-slate-500">{label}</p>
    <p className="mt-1 text-xl sm:text-2xl font-extrabold tabular-nums text-slate-900 break-words">{value}</p>
    {hint && <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{hint}</p>}
  </div>
);
const Pick: React.FC<{ label: string; value: string; all: string; options: { id: string; name: string }[]; onPick: (v: string) => void }> = ({ label, value, all, options, onPick }) => (
  <label className="text-xs font-semibold text-slate-600">{label}
    <select className={`${selectCls} mt-1 block max-w-[14rem]`} value={value} onChange={e => onPick(e.target.value)}>
      {all && <option value="">{all}</option>}
      {options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  </label>
);

const TH: React.FC<{ children?: React.ReactNode; right?: boolean }> = ({ children, right }) => <th scope="col" className={`py-2 px-2 font-semibold whitespace-nowrap ${right ? 'text-right' : 'text-left'}`}>{children}</th>;
const People: React.FC<{ o: SalesPerformanceOverview; f: Filters; onOpen: (i: SalesPerformanceOverviewItem) => void; onPage: (n: number) => void }> = ({ o, f, onOpen, onPage }) => (
  <section className="rounded-2xl border border-slate-200 bg-white" aria-label="People">
    {!o.items.length ? <Empty title="Nobody to show" hint={o.totals.people ? 'Nobody matches this choice in these days.' : 'No Telecaller, Business Associate, Sales Executive or Business Partner matches these filters in these days.'} /> : (
      <div className="overflow-x-auto">
        <table className="w-full text-xs" data-testid="people">
          <thead className="border-b border-slate-200 text-slate-500"><tr>
            <TH><span className="sr-only">Place</span>#</TH><TH>Employee</TH><TH right>Score</TH><TH>Rating</TH><TH>Below target</TH><TH right>Activity</TH><TH right>Result</TH><TH right>Follow-ups done</TH><TH right>Overdue</TH>
            <TH right>Demos booked</TH><TH right>Demos completed</TH><TH right>Customers won</TH><TH right>Conversion rate</TH><TH right>Verified revenue</TH>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {o.items.map((i, n) => {
              const at = place(o, n, f.sort, f.show, i.rating);
              const num = 'py-2 px-2 text-right tabular-nums text-slate-700 whitespace-nowrap';
              return (
                <tr key={i.employee.id} className="align-top" data-testid={`person-${i.employee.name}`}>
                  <td className="py-2 px-2 font-bold tabular-nums text-slate-500">{at ?? ''}</td>
                  <th scope="row" className="py-2 px-2 text-left font-normal min-w-[10rem]">
                    <button type="button" className="text-left text-sm font-semibold text-blue-700 hover:underline" onClick={() => onOpen(i)}>{i.employee.name}</button>
                    <span className="block text-[11px] text-slate-500">{[ROLE_LABEL[i.employee.salesRole], i.employee.teamName, o.departments.length > 1 ? i.employee.departmentName : null].filter(Boolean).join(' · ')}</span>
                  </th>
                  <td className="py-2 px-2 text-right text-sm font-extrabold tabular-nums text-slate-900">{count(i.score)}</td>
                  <td className="py-2 px-2 whitespace-nowrap"><RatingBadge rating={i.rating} />{i.report && i.report.version > 1 && <span className="block pt-0.5 text-[11px] text-slate-500">corrected</span>}</td>
                  <td className="py-2 px-2 min-w-[9rem] text-slate-700">{i.below.length ? belowText(i) : <span className="text-slate-500">{i.categories.some(c => c.applicable) ? 'None' : '–'}</span>}</td>
                  <td className={num}>{i.activity.of ? pair(i.activity.points, i.activity.of) : '–'}</td>
                  <td className={num}>{i.result.of ? pair(i.result.points, i.result.of) : '–'}</td>
                  <td className={num}>{pair(i.figures.followUpsDone, i.figures.followUpsDue)}</td>
                  <td className={`${num} ${(i.figures.followUpsOverdue ?? 0) > 0 ? 'font-bold !text-rose-700' : ''}`}>{count(i.figures.followUpsOverdue)}</td>
                  <td className={num}>{count(i.figures.demosScheduled)}</td>
                  <td className={num}>{count(i.figures.demosCompleted)}</td>
                  <td className={num}>{count(i.figures.conversions)}</td>
                  <td className={num}>{figureText(i.figures.conversionRate, 'percent')}</td>
                  <td className={num}>{money(i.figures.verifiedRevenue)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    )}
    <Pager page={o.page} pageSize={o.pageSize} total={o.total} onPage={onPage} />
  </section>
);

const Groups: React.FC<{ t: GroupTable; onPick: (p: Partial<Filters>) => void }> = ({ t, onPick }) => {
  const keys = CATEGORY_KEYS.filter(k => t.lines.some(l => l.group.targets[k]));
  return (
    <Section title={t.title} hint={t.id === 'roles' ? 'A sale that two roles share counts for each of them.' : undefined}>
      <div className="overflow-x-auto -mx-4 px-4">
        <table className="w-full text-xs" data-testid={`compare-${t.id}`}>
          <thead className="border-b border-slate-200 text-slate-500">
            {keys.length > 0 && <tr><td colSpan={6} /><th scope="colgroup" colSpan={keys.length} className="border-b border-slate-200 px-2 pt-1 pb-1 text-center font-semibold text-slate-700">People who reach their target</th></tr>}
            <tr><TH>{t.column}</TH><TH>Average score</TH><TH right>People</TH><TH right>Below a target</TH><TH right>Customers won</TH><TH right>Verified revenue</TH>
            {keys.map(k => <TH key={k} right>{CATEGORY_LABEL[k]}</TH>)}
          </tr></thead>
          <tbody className="divide-y divide-slate-100 tabular-nums text-slate-700">
            {t.lines.map(l => (
              <tr key={l.key} data-testid={`line-${l.name}`}>
                <th scope="row" className="py-2 px-2 text-left font-normal min-w-[9rem]">
                  {l.pick ? <button type="button" className="text-left font-semibold text-blue-700 hover:underline" onClick={() => onPick(l.pick!)}>{l.name}</button> : <span className="font-semibold text-slate-800">{l.name}</span>}
                  {l.note && <span className="block text-[11px] text-slate-500">{l.note}</span>}
                </th>
                <td className="py-2 px-2 min-w-[9rem]"><span className="font-bold text-slate-900">{count(l.group.averageScore)}</span>{l.group.averageScore !== null && <div className="mt-1"><Meter percent={l.group.averageScore} label={`${l.name}: average score`} /></div>}</td>
                <td className="py-2 px-2 text-right">{count(l.group.people)}</td>
                <td className="py-2 px-2 text-right">{count(l.group.belowTarget)}</td>
                <td className="py-2 px-2 text-right">{count(l.group.conversions)}</td>
                <td className="py-2 px-2 text-right whitespace-nowrap">{money(l.group.verifiedRevenue)}</td>
                {keys.map(k => { const m = l.group.targets[k]; return <td key={k} className="py-2 px-2 text-right whitespace-nowrap">{m ? pair(m.met, m.of) : '–'}</td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
};

const Targets: React.FC = () => {
  const [t, setT] = useState<SalesPerformanceTargetsInForce | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => { setError(null); salesPerformanceApi.targets().then(setT, e => setError(errorMessage(e))); }, []);
  useEffect(load, [load]);
  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (!t) return <Spinner />;
  const n = (v: number | null, label: string) => (v === null ? '–' : label.includes('₹') ? money(v) : count(v));
  return (
    <div className="space-y-4" data-testid="targets">
      <p className="text-xs text-slate-600">The targets, points and rating limits in force today. {t.canEdit ? 'Change them under Automations, Sales performance settings.' : 'Only the Managing Director can change them.'} A Telecaller without a target for leads contacted is measured by calls against their call target, which stays under Telecaller performance.</p>
      <div className="grid gap-4 lg:grid-cols-2 items-start">
        {(Object.keys(ROLE_LABEL) as SalesMotivationRole[]).map(role => {
          const lines = targetLines(t, role);
          return (
            <Section key={role} title={ROLE_LABEL[role]}>
              {!lines.length ? <p className="text-xs text-slate-600">No target is set for this role.</p> : (
                <div className="overflow-x-auto"><table className="w-full text-xs" data-testid={`targets-${role}`}>
                  <thead className="text-slate-500"><tr><TH>Target</TH><TH right>Day</TH><TH right>Week</TH><TH right>Month</TH></tr></thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums text-slate-900">
                    {lines.map(l => (
                      <tr key={l.key}><th scope="row" className="py-1.5 px-2 text-left font-normal text-slate-700">{l.label.replace(' (₹)', '')}{l.department && <span className="block text-[11px] text-slate-500">{l.department} only</span>}</th>
                        {[l.daily, l.weekly, l.monthly].map((v, i) => <td key={i} className="py-1.5 px-2 text-right whitespace-nowrap">{n(v, l.label)}</td>)}</tr>
                    ))}
                  </tbody>
                </table></div>
              )}
            </Section>
          );
        })}
        <Section title="Points of each part" hint="Together 100. A part that does not apply to somebody is left out, and the rest is scaled to 100.">
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-xs" data-testid="weights">{CATEGORIES.map(c => <React.Fragment key={c.key}><dt className="text-slate-700">{c.label}</dt><dd className="text-right font-semibold tabular-nums text-slate-900">{count(t.policy.weights[c.key])}</dd></React.Fragment>)}</dl>
        </Section>
        <Section title="Ratings" hint={`Under ${count(t.policy.minCoverage)} applicable points there is no rating.`}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-xs">
            {([['OUTSTANDING', t.policy.ratings.outstanding], ['EXCELLENT', t.policy.ratings.excellent], ['GOOD', t.policy.ratings.good], ['NEEDS_IMPROVEMENT', t.policy.ratings.needsImprovement]] as const)
              .map(([k, v]) => <React.Fragment key={k}><dt className="text-slate-700">{RATING_LABEL[k]}</dt><dd className="text-right font-semibold tabular-nums text-slate-900">from {count(v)}</dd></React.Fragment>)}
            <dt className="text-slate-700">{RATING_LABEL.REQUIRES_ATTENTION}</dt><dd className="text-right font-semibold tabular-nums text-slate-900">below {count(t.policy.ratings.needsImprovement)}</dd>
          </dl>
        </Section>
      </div>
    </div>
  );
};

const Person: React.FC<{ i: SalesPerformanceOverviewItem; start: Choice; canCorrect: boolean; onChanged: () => void; onClose: () => void }> = ({ i, start, canCorrect, onChanged, onClose }) => {
  const id = i.employee.id;
  const source = useMemo(() => ({
    report: (q: ReturnType<typeof periodQuery>) => salesPerformanceApi.person(id, q),
    history: (kind: FixedKind) => salesPerformanceApi.personHistory(id, { kind, pageSize: 12 })
  }), [id]);
  return (
    <Dialog wide title={i.employee.name} description={[ROLE_LABEL[i.employee.salesRole], i.employee.departmentName, i.employee.teamName].filter(Boolean).join(' · ')} onClose={onClose}>
      <div className="flex justify-end !mt-0"><button type="button" className={btn.secondary} onClick={onClose}>Close</button></div>
      <PersonReport source={source} own={false} start={start} notEvaluated={`${i.employee.name} has no Sales performance score today. Choose an earlier period to see a stored report.`}
        after={(r, refresh) => (r.report ? <ReportCorrection reportId={r.report.id} canCorrect={canCorrect} onCorrected={() => { refresh(); onChanged(); }} /> : null)} />
    </Dialog>
  );
};

export const TeamSalesPerformance: React.FC = () => {
  const today = todayIso();
  // HR opened the notice of a weekly or monthly report: that week or month
  const [choice, setChoice] = useState<Choice>(() => { const r = pendingSalesReport(); return r ? { kind: r.kind, day: r.from } : { kind: 'MONTH', day: null }; });
  const [custom, setCustom] = useState(false);
  const [f, setF] = useState<Filters>(NO_FILTERS);
  const [view, setView] = useState<View>('people');
  const [data, setData] = useState<SalesPerformanceOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<SalesPerformanceOverviewItem | null>(null);
  const seq = useRef(0);

  const load = useCallback(() => {
    const n = ++seq.current;
    setBusy(true); setError(null);
    salesPerformanceApi.overview({
      ...periodQuery(choice), ...(f.departmentId ? { departmentId: f.departmentId } : {}), ...(f.teamId ? { teamId: f.teamId } : {}), ...(f.role ? { role: f.role } : {}),
      show: f.show, sort: f.sort, page: f.page, pageSize: PAGE_SIZE
    }).then(o => { if (n === seq.current) { setData(o); setBusy(false); } }, e => { if (n === seq.current) { setData(null); setError(errorMessage(e)); setBusy(false); } });
  }, [choice, f]);
  useEffect(load, [load]);
  useEffect(() => () => { seq.current++; }, []);

  useEffect(() => {
    clearPendingSalesReport();
    const on = () => {
      const r = pendingSalesReport();
      clearPendingSalesReport();
      if (r) { setCustom(false); setView('people'); setF(NO_FILTERS); setOpen(null); setChoice({ kind: r.kind, day: r.from }); }
    };
    window.addEventListener(OPEN_SALES_REPORT_EVENT, on);
    return () => window.removeEventListener(OPEN_SALES_REPORT_EVENT, on);
  }, []);

  const change = (p: Partial<Filters>) => setF(x => ({ ...x, page: 1, ...p }));
  const pick = (c: Choice) => { setCustom(false); setChoice(c); setF(x => ({ ...x, page: 1 })); };
  const fixed = choice.kind === 'CUSTOM' ? null : choice;
  const next = fixed && step(fixed, 1, today);
  const shown = fixed ? periodOf(fixed.kind, fixed.day ?? today) : choice.kind === 'CUSTOM' ? { from: choice.from, to: choice.to } : { from: today, to: today };
  const o = data;
  const teams = (o?.options.teams ?? []).filter(t => !f.departmentId || t.departmentId === f.departmentId);
  const met = o ? metRows(o.totals) : [];
  const filtered = !!(f.departmentId || f.teamId || f.role || f.show !== 'ALL');

  return (
    <div className="space-y-4" data-testid="team-sales-performance">
      <PageTitle title="Sales performance" subtitle={o ? `${SCOPE_TEXT[o.scope]}. Scores out of 100, worked out from what is recorded in the CRM.` : 'Scores out of 100, worked out from what is recorded in the CRM.'}
        actions={<button type="button" className={btn.secondary} onClick={load}><RefreshCw className="w-4 h-4" aria-hidden="true" /> Refresh</button>} />

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
        {KINDS.map(k => <button key={k.kind} type="button" aria-pressed={!custom && choice.kind === k.kind} onClick={() => pick({ kind: k.kind, day: null })} className={!custom && choice.kind === k.kind ? btn.primary : btn.secondary}>{k.label}</button>)}
        <button type="button" aria-pressed={custom} onClick={() => setCustom(true)} className={custom ? btn.primary : btn.secondary}>Other dates</button>
        <div className="flex items-center gap-2">
          {fixed && <button type="button" className={btn.secondary} aria-label={`The ${kindWord[fixed.kind]} before`} onClick={() => { const c = step(fixed, -1, today); if (c) pick(c); }}><ChevronLeft className="w-4 h-4" aria-hidden="true" /></button>}
          <p className="text-sm font-bold text-slate-900" data-testid="period" aria-live="polite">{periodText(choice.kind, shown.from, shown.to)}</p>
          {fixed && <button type="button" className={btn.secondary} aria-label={`The ${kindWord[fixed.kind]} after`} disabled={!next} onClick={() => next && pick(next)}><ChevronRight className="w-4 h-4" aria-hidden="true" /></button>}
        </div>
        {o && <span className="text-xs text-slate-600" data-testid="state">{o.stored ? 'Final reports' : stateText(o.period)}</span>}
      </div>
      {custom && <CustomDates today={today} onShow={(from, to) => { setChoice({ kind: 'CUSTOM', from, to }); setF(x => ({ ...x, page: 1 })); }} />}

      <WorkspaceTabs label="Sales performance" active={view} onSelect={id => setView(id as View)} tabs={[{ id: 'people', label: 'People' }, { id: 'compare', label: 'Compare' }, { id: 'targets', label: 'Targets' }]} />

      {view === 'targets' ? <Targets /> : <>
        <div className="flex flex-wrap items-end gap-3" role="group" aria-label="Filters">
          {(o?.options.departments.length ?? 0) > 1 && <Pick label="Department" value={f.departmentId} all="All departments" options={o!.options.departments} onPick={v => change({ departmentId: v, teamId: '' })} />}
          {(o?.options.teams.length ?? 0) > 1 && <Pick label="Team" value={f.teamId} all="All teams" options={teams} onPick={v => change({ teamId: v })} />}
          <Pick label="Role" value={f.role} all="All roles" options={(Object.keys(ROLE_LABEL) as SalesMotivationRole[]).map(id => ({ id, name: ROLE_LABEL[id] }))} onPick={v => change({ role: v as Filters['role'] })} />
          {view === 'people' && <Pick label="Order" value={f.sort} all="" options={SORTS.map(s => ({ id: s.id, name: s.label }))} onPick={v => change({ sort: v as SalesPerformanceSort })} />}
          {filtered && <button type="button" className={btn.secondary} onClick={() => setF(x => ({ ...NO_FILTERS, sort: x.sort }))}>Clear filters</button>}
          {busy && o && <span role="status" className="pb-2 text-xs text-slate-500">Updating…</span>}
        </div>
        {error && <ErrorBanner message={error} onRetry={load} />}
        {!o && !error && <Spinner label="Working out the scores…" />}
        {o && (
          <div className={`space-y-4 ${busy ? 'opacity-60' : ''}`} aria-busy={busy}>
            {o.failed > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" data-testid="failed">{o.failed === 1 ? 'The report of one person' : `The reports of ${count(o.failed)} people`} could not be made for this period and {o.failed === 1 ? 'is' : 'are'} missing below. Ask the administrator to look at it.</p>}
            <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
              <Tile id="tile-score" label="Average score" value={count(o.totals.averageScore)} hint={`${count(o.totals.rated)} of ${count(o.totals.people)} people have a rating`} />
              <Tile id="tile-below" label="Below a target" value={count(o.totals.belowTarget)} hint={o.period.complete ? `of ${count(o.totals.people)} people` : `of ${count(o.totals.people)} people, until today`} />
              <Tile id="tile-won" label="Customers won" value={count(o.totals.conversions)} hint="Sales with a payment Accounts verified" />
              <Tile id="tile-revenue" label="Verified revenue" value={money(o.totals.verifiedRevenue)} hint={o.totals.amountReversed ? `after ${money(Math.abs(o.totals.amountReversed))} of reversals` : 'Payments less reversals'} />
            </div>
            {view === 'people' ? <>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Whom to show">
                {showChoices(o.totals, f.show).map(c => (
                  <button key={c.id} type="button" aria-pressed={f.show === c.id} onClick={() => change({ show: c.id })} data-testid={`show-${c.id}`}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${f.show === c.id ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>{c.label} <span className="tabular-nums">{count(c.n)}</span></button>
                ))}
              </div>
              <People o={o} f={f} onOpen={setOpen} onPage={page => setF(x => ({ ...x, page }))} />
            </> : <>
              {met.length > 0 && (
                <Section title="Who reaches the targets" hint="Of the people each part applies to.">
                  <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="met">
                    {met.map(m => (
                      <li key={m.key} data-testid={`met-${m.key}`}><p className="flex justify-between gap-2 text-xs"><span className="text-slate-700">{m.label}</span><span className="tabular-nums text-slate-900"><strong>{count(m.met)}</strong> of {count(m.of)}</span></p>
                        <div className="mt-1"><Meter percent={m.percent} label={`${m.label}: people who reach the target`} /></div></li>
                    ))}
                  </ul>
                </Section>
              )}
              {groupTables(o).map(t => <Groups key={t.id} t={t} onPick={p => { change({ ...p, show: 'ALL' }); setView('people'); }} />)}
              {!o.totals.people && <Empty title="Nothing to compare" hint="Nobody matches these filters in these days." />}
              {o.totals.people > 0 && <p className="text-xs text-slate-500">A target counts for the people it applies to. A sale that two teams share counts in both and once in the total.</p>}
            </>}
          </div>
        )}
      </>}
      {open && o && <Person key={open.employee.id} i={open} start={choice} canCorrect={o.canCorrect} onChanged={load} onClose={() => setOpen(null)} />}
    </div>
  );
};

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Award, Check, ChevronLeft, ChevronRight, CircleHelp, Minus, RefreshCw, ThumbsUp, TrendingDown } from 'lucide-react';
import type {
  SalesPerformanceCategory, SalesPerformanceEvaluated, SalesPerformanceHistory, SalesPerformanceHistoryItem, SalesPerformanceItem, SalesPerformanceRating, SalesPerformanceReport
} from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { todayIso } from '../performance/periods';
import { btn, ErrorBanner, inputCls, money, Spinner } from '../team-member/pipeline/shared';
import {
  CATEGORY_LABEL, type Choice, choiceKey, count, dayText, figureChange, figureText, FIGURE_ROWS, type FixedKind, funnelRows, kindWord, leftOut, METRIC_LABEL, MONEY, periodOf, periodText,
  rangeProblem, RATING_LABEL, shortPeriod, stateText, step
} from './myPerformance';

/**
 * One person's Sales performance: the score, what it is made of, and how it moved. The same report for the person (My performance) and for whoever manages them
 * (the Sales performance screen); only where it is read from and a few words differ. A period that is over shows the report as it was stored.
 */
export type Loaded<T> = { data?: T; error?: string };
export const CARD = 'rounded-2xl border border-slate-200 bg-white p-4';
const RATING_STYLE: Record<SalesPerformanceRating, { cls: string; icon: React.ElementType }> = {
  OUTSTANDING: { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: Award },
  EXCELLENT: { cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', icon: ThumbsUp },
  GOOD: { cls: 'bg-blue-50 text-blue-800 border-blue-200', icon: ThumbsUp },
  NEEDS_IMPROVEMENT: { cls: 'bg-amber-50 text-amber-800 border-amber-200', icon: TrendingDown },
  REQUIRES_ATTENTION: { cls: 'bg-rose-50 text-rose-800 border-rose-200', icon: AlertTriangle },
  NOT_ENOUGH_DATA: { cls: 'bg-slate-50 text-slate-700 border-slate-200', icon: CircleHelp }
};
export const RatingBadge: React.FC<{ rating: SalesPerformanceRating | null }> = ({ rating }) => {
  const r = rating ?? 'NOT_ENOUGH_DATA';
  const { cls, icon: Icon } = RATING_STYLE[r];
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${cls}`}><Icon className="w-3.5 h-3.5" aria-hidden="true" />{RATING_LABEL[r]}</span>;
};
/** How far along a target: the bar stops at 100%, the number beside it does not. */
export const Meter: React.FC<{ percent: number; label: string }> = ({ percent, label }) => (
  <div className="h-2 rounded-full bg-blue-100" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.round(percent))} aria-valuetext={`${percent}%`}>
    <div className="h-2 rounded-full bg-blue-600" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
  </div>
);
export const Section: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
  <section className={`${CARD} min-w-0`} aria-label={title}>
    <h2 className="text-sm font-bold text-slate-900">{title}</h2>
    {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
    <div className="mt-3">{children}</div>
  </section>
);

const NOW: { kind: FixedKind; label: string }[] = [{ kind: 'DAY', label: 'Today' }, { kind: 'WEEK', label: 'This week' }, { kind: 'MONTH', label: 'This month' }];
/** The day, the week and the month that are running: their score at a glance, and the choice of what is shown below. */
const Progress: React.FC<{ reports: Record<string, Loaded<SalesPerformanceReport>>; choice: Choice; onPick: (c: Choice) => void; onCustom: () => void }> = ({ reports, choice, onPick, onCustom }) => (
  <div className="grid grid-cols-3 gap-2 sm:gap-3 lg:grid-cols-4" role="group" aria-label="Period">
    {NOW.map(n => {
      const r = reports[choiceKey({ kind: n.kind, day: null })];
      const e = r?.data?.evaluated ? r.data : null;
      const on = choice.kind === n.kind;
      return (
        <button key={n.kind} type="button" aria-pressed={on} onClick={() => onPick({ kind: n.kind, day: null })} data-testid={`now-${n.kind}`}
          className={`min-w-0 rounded-2xl border bg-white p-3 sm:p-4 text-left hover:bg-slate-50 ${on ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200'}`}>
          <span className="block text-xs font-semibold text-slate-500">{n.label}</span>
          <span className="mt-1 block text-xl sm:text-2xl font-extrabold tabular-nums text-slate-900">{!r ? '…' : count(e?.score)}<span className="hidden sm:inline text-xs font-semibold text-slate-500">{e && e.score !== null ? ' / 100' : ''}</span></span>
          <span className="mt-1 block text-[11px] leading-snug text-slate-600">{!r ? 'Loading' : r.error ? 'Could not be read' : e ? RATING_LABEL[e.rating ?? 'NOT_ENOUGH_DATA'] : ''}</span>
        </button>
      );
    })}
    <button type="button" aria-pressed={choice.kind === 'CUSTOM'} onClick={onCustom}
      className={`col-span-3 lg:col-span-1 rounded-2xl border bg-white p-3 sm:p-4 text-left hover:bg-slate-50 ${choice.kind === 'CUSTOM' ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200'}`}>
      <span className="block text-xs font-semibold text-slate-500">Other dates</span>
      <span className="mt-1 block text-xs text-slate-600">Choose a first and a last day</span>
    </button>
  </div>
);

const Score: React.FC<{ r: SalesPerformanceEvaluated; own: boolean }> = ({ r, own }) => {
  const c = r.change;
  const part = (label: string, p: { points: number | null; of: number | null }) => (
    <div className="min-w-0">
      <p className="text-xs font-semibold text-slate-500">{label}</p>
      {p.of ? <>
        <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">{count(p.points)} <span className="text-xs font-semibold text-slate-500">of {count(p.of)} points</span></p>
        <div className="mt-1.5"><Meter percent={Math.round(((p.points ?? 0) / p.of) * 1000) / 10} label={label} /></div>
      </> : <p className="mt-1 text-xs text-slate-600">Nothing in it applies in these days.</p>}
    </div>
  );
  const least = r.policy.minCoverage;
  return (
    <section className={CARD} aria-label="Score" data-testid="score">
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <p className="text-xs font-semibold text-slate-500">Overall performance score</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-4xl font-extrabold tabular-nums text-slate-900">{count(r.score)}{r.score !== null && <span className="text-base font-semibold text-slate-500"> / 100</span>}</p>
            <RatingBadge rating={r.rating} />
          </div>
          {c && (
            <p className={`mt-1.5 flex items-center gap-1 text-xs font-semibold ${c.points > 0 ? 'text-emerald-700' : c.points < 0 ? 'text-rose-700' : 'text-slate-600'}`} data-testid="change">
              {c.points > 0 ? <ArrowUpRight className="w-4 h-4" aria-hidden="true" /> : c.points < 0 ? <ArrowDownRight className="w-4 h-4" aria-hidden="true" /> : <Minus className="w-4 h-4" aria-hidden="true" />}
              <span>{c.points === 0 ? 'The same as' : `${count(Math.abs(c.points))} points ${c.points > 0 ? 'better' : 'lower'}${c.percent !== null ? ` (${c.percent > 0 ? '+' : '−'}${count(Math.abs(c.percent))}%)` : ''} than`} {periodText(r.period.kind, r.previous.from, r.previous.to)}</span>
            </p>
          )}
        </div>
        {part('Activity score', r.activity)}
        {part('Result score', r.result)}
      </div>
      <p className="mt-3 text-xs text-slate-600" data-testid="coverage">
        {(r.coverage ?? 0) === 0 ? 'None of the 100 points applies in these days, so there is no score.'
          : `Based on the ${count(r.coverage)} of 100 points that apply${own ? ' to you' : ''} in these days${r.coverage !== 100 ? ', scaled to 100' : ''}.`}
        {(r.coverage ?? 0) > 0 && (r.coverage ?? 0) < least && ` Below ${count(least)} points there is no rating.`}
      </p>
    </section>
  );
};

const amount = (metric: string, v: number | null) => (metric === 'REVENUE' ? money(v) : count(v));
const ItemLine: React.FC<{ i: SalesPerformanceItem; kind: string }> = ({ i, kind }) => {
  const label = METRIC_LABEL[i.metric] ?? i.metric;
  const month = i.basis === 'MONTH_TO_DATE';
  const whole = i.fullTarget !== null && i.target !== null && i.fullTarget > i.target ? i.fullTarget : null;
  return (
    <div data-testid={`item-${i.metric}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
        <span className="text-slate-700">{label}{month && <span className="text-slate-500"> (month so far)</span>}</span>
        <span className="tabular-nums text-slate-900"><strong>{amount(i.metric, i.actual)}</strong>{i.target ? <span className="text-slate-600"> of {amount(i.metric, i.target)}</span> : null}
          {i.percent !== null && <span className="ml-2 font-semibold text-slate-700">{count(i.percent)}%</span>}</span>
      </div>
      {i.percent !== null && <div className="mt-1"><Meter percent={i.percent} label={`${label}: target achievement`} /></div>}
      {i.percent !== null && (i.percent >= 100 || whole !== null) && (
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
          {i.percent >= 100 && <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700"><Check className="w-3 h-3" aria-hidden="true" />Target reached</span>}
          {whole !== null && <span>{amount(i.metric, whole)} for the whole {month ? 'month' : kind}</span>}
        </p>
      )}
    </div>
  );
};
const Category: React.FC<{ c: SalesPerformanceCategory; kind: string; own: boolean }> = ({ c, kind, own }) => {
  const why = leftOut(c, own);
  return (
    <li className="py-3 first:pt-0 last:pb-0" data-testid={`category-${c.key}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="text-xs font-bold text-slate-900">{CATEGORY_LABEL[c.key]}</h3>
        <span className="text-xs text-slate-600 tabular-nums">{why ? 'Not counted' : `${count(c.points === null ? null : Math.round(c.points * 100) / 100)} of ${count(c.weight)} points`}</span>
      </div>
      <div className="mt-2 space-y-2">{c.items.map(i => <ItemLine key={i.metric} i={i} kind={kind} />)}</div>
      {why && <p className="mt-1 text-xs text-slate-600">{why} It is left out of the score.</p>}
    </li>
  );
};

const FollowUps: React.FC<{ r: SalesPerformanceEvaluated }> = ({ r }) => {
  const f = r.figures;
  const due = f.followUpsDue ?? 0, done = f.followUpsDone ?? 0, overdue = f.followUpsOverdue ?? 0;
  const cell = (label: string, value: number, cls = 'text-slate-900', id?: string) => (
    <div className="rounded-xl border border-slate-200 p-3" data-testid={id}><dt className="text-xs text-slate-500">{label}</dt><dd className={`mt-1 text-xl font-bold tabular-nums ${cls}`}>{count(value)}</dd></div>
  );
  return (
    <Section title="Follow-ups" hint={`${count(due)} due in these days`}>
      <dl className="grid grid-cols-2 gap-2">
        {cell('Pending', Math.max(0, due - done), 'text-slate-900', 'pending')}
        {cell('Pending and overdue', overdue, overdue > 0 ? 'text-rose-700' : 'text-slate-900', 'overdue')}
        {cell('Completed', done)}
        {cell('Completed on time', f.followUpsOnTime ?? 0)}
      </dl>
    </Section>
  );
};

const Funnel: React.FC<{ r: SalesPerformanceEvaluated }> = ({ r }) => (
  <Section title="Conversion funnel" hint="Counted in these days. A customer won now may have been contacted earlier, so a later step can be larger than the one before.">
    <dl className="space-y-2" data-testid="funnel">
      {funnelRows(r.figures).map(s => (
        <div key={s.key} className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-2 text-xs">
          <dt className="text-slate-700">{s.label}</dt>
          <dd className="flex items-center gap-2 min-w-0">
            <span className="h-4 rounded-r bg-blue-600" style={{ width: `calc((100% - 3rem) * ${s.share / 100})`, minWidth: s.value > 0 ? 3 : 0 }} aria-hidden="true" />
            <span className="font-semibold tabular-nums text-slate-900">{count(s.value)}</span>
          </dd>
        </div>
      ))}
    </dl>
    <p className="mt-3 text-xs text-slate-600">Conversion rate <strong className="tabular-nums text-slate-900">{figureText(r.figures.conversionRate, 'percent')}</strong> of the leads worked on</p>
  </Section>
);

const Money: React.FC<{ r: SalesPerformanceEvaluated }> = ({ r }) => (
  <Section title="Sales and revenue" hint="Each amount stands on its own. A quotation is not a sale, and a sale is not money received.">
    <dl className="grid grid-cols-2 sm:grid-cols-3 gap-2" data-testid="money">
      {MONEY.map(m => (
        <div key={m.key} className={`min-w-0 rounded-xl border p-3 ${m.key === 'verifiedRevenue' ? 'border-blue-200 bg-blue-50' : 'border-slate-200'}`}>
          <dt className="text-xs text-slate-600">{m.label}</dt>
          <dd className="mt-1 text-base font-bold tabular-nums text-slate-900 break-words">{money(r.figures[m.key])}</dd>
          <dd className="mt-0.5 text-[11px] leading-snug text-slate-500">{m.hint}</dd>
        </div>
      ))}
    </dl>
  </Section>
);

const Comparison: React.FC<{ r: SalesPerformanceEvaluated }> = ({ r }) => {
  const before = r.previous.figures;
  const TONE = { good: 'text-emerald-700', bad: 'text-rose-700', same: 'text-slate-500' };
  return (
    <Section title="Compared with the period before" hint={r.period.complete ? undefined : `This ${kindWord[r.period.kind]} is not over yet: its numbers so far stand beside the whole of the one before. The score is not affected, it is measured against the target until today.`}>
      <div className="overflow-x-auto -mx-4 px-4">
        <table className="w-full text-xs" data-testid="comparison">
          <thead><tr className="text-left text-slate-500">
            <th scope="col" className="py-1.5 pr-2 font-semibold">What was counted</th>
            <th scope="col" className="py-1.5 px-2 text-right font-semibold">{periodText(r.period.kind, r.period.from, r.period.to)}</th>
            <th scope="col" className="py-1.5 px-2 text-right font-semibold">{periodText(r.period.kind, r.previous.from, r.previous.to)}</th>
            <th scope="col" className="py-1.5 pl-2 text-right font-semibold">Change</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100">
            {FIGURE_ROWS.map(row => {
              const now = r.figures[row.key], was = before?.[row.key];
              const ch = figureChange(row, now, was);
              return (
                <tr key={row.key}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal text-slate-700">{row.label}</th>
                  <td className="py-1.5 px-2 text-right font-semibold tabular-nums text-slate-900">{figureText(now, row.unit)}</td>
                  <td className="py-1.5 px-2 text-right tabular-nums text-slate-600">{figureText(was, row.unit)}</td>
                  <td className={`py-1.5 pl-2 text-right tabular-nums ${TONE[ch?.tone ?? 'same']}`}>{ch?.text ?? '–'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">“–”: not known, for example calls without Crocodial, or a rate of nothing.</p>
    </Section>
  );
};

/** The stored scores as columns, the oldest on the left. A column opens its report; the table below holds the same and more. */
const Trend: React.FC<{ kind: FixedKind; history: Loaded<SalesPerformanceHistory | null> | undefined; openFrom: string; onOpen: (i: SalesPerformanceHistoryItem) => void; onRetry: () => void }> = ({ kind, history, openFrom, onOpen, onRetry }) => {
  const [tip, setTip] = useState<string | null>(null);
  const items = [...(history?.data?.items ?? [])].reverse();
  const rating = (i: SalesPerformanceHistoryItem) => RATING_LABEL[i.rating ?? 'NOT_ENOUGH_DATA'];
  const unrated = items.some(i => (i.rating ?? 'NOT_ENOUGH_DATA') === 'NOT_ENOUGH_DATA');
  const shown = items.find(i => i.id === tip);
  return (
    <Section title={`Score by ${kindWord[kind]}`} hint={`The last ${kindWord[kind]}s that are over, out of 100. Choose one to open its report.`}>
      {!history ? <Spinner /> : history.error ? <ErrorBanner message={history.error} onRetry={onRetry} />
        : !history.data ? <p className="text-xs text-slate-600" data-testid="trend-off">Reports of past periods are not stored yet. Ask the administrator to run the pending migrations.</p>
        : !items.length ? <p className="text-xs text-slate-600" data-testid="trend-empty">Nothing here yet. The first score appears after the first {kindWord[kind]} is over.</p> : <>
          <div className="flex gap-2" data-testid="trend">
            <div className="flex h-36 flex-col justify-between text-right text-[10px] leading-none tabular-nums text-slate-500 -my-1" aria-hidden="true"><span>100</span><span>50</span><span>0</span></div>
            <div className="relative min-w-0 flex-1">
              <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-slate-200" aria-hidden="true" /><div className="pointer-events-none absolute inset-x-0 top-[4.25rem] h-px bg-slate-200" aria-hidden="true" />
              <div className="relative flex h-[8.5rem] items-end gap-0.5 border-b border-slate-300">
                {items.map(i => (
                  <button key={i.id} type="button" onClick={() => onOpen(i)} onMouseEnter={() => setTip(i.id)} onMouseLeave={() => setTip(null)} onFocus={() => setTip(i.id)} onBlur={() => setTip(null)}
                    aria-label={`${periodText(kind, i.from, i.to)}: ${i.score === null ? 'no score' : `${count(i.score)} of 100`}, ${rating(i)}`} aria-current={i.from === openFrom ? 'true' : undefined}
                    className="group flex h-full min-w-0 flex-1 items-end justify-center rounded-t hover:bg-slate-50">
                    <span className={`block w-full max-w-[24px] rounded-t ${(i.rating ?? 'NOT_ENOUGH_DATA') === 'NOT_ENOUGH_DATA' ? 'bg-slate-400' : 'bg-blue-600'} group-hover:opacity-80`} style={{ height: `${Math.max(i.score ?? 0, 1)}%` }} />
                  </button>
                ))}
              </div>
              <div className="flex gap-0.5" aria-hidden="true">
                {items.map((i, n) => <span key={i.id} className={`min-w-0 flex-1 whitespace-nowrap pt-1 text-center text-[10px] ${i.from === openFrom ? 'font-bold text-slate-900' : 'text-slate-500'} ${(items.length - 1 - n) % 3 ? 'invisible sm:visible' : ''}`}>{shortPeriod(kind, i.from)}</span>)}
              </div>
            </div>
          </div>
          <p className="mt-2 min-h-[1rem] text-xs text-slate-700" aria-hidden="true">{shown ? <><strong>{periodText(kind, shown.from, shown.to)}</strong>: {count(shown.score)} / 100, {rating(shown)}</> : ''}</p>
          {unrated && (
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-blue-600" aria-hidden="true" />Rated</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-slate-400" aria-hidden="true" />Not enough data for a rating</span>
            </p>
          )}
          <details className="mt-3">
            <summary className="cursor-pointer text-xs font-semibold text-blue-700">Show as a table</summary>
            <div className="overflow-x-auto -mx-4 px-4">
              <table className="mt-2 w-full text-xs" data-testid="history">
                <thead><tr className="text-left text-slate-500">
                  {['Period', 'Score', 'Rating', 'Activity', 'Result', 'Customers won', 'Verified revenue'].map((h, n) => <th key={h} scope="col" className={`py-1.5 pr-3 font-semibold ${n === 0 || n === 2 ? '' : 'text-right'}`}>{h}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {[...items].reverse().map(i => (
                    <tr key={i.id} className="text-slate-700 tabular-nums">
                      <th scope="row" className="py-1.5 pr-3 text-left font-normal whitespace-nowrap">{periodText(kind, i.from, i.to)}{i.version > 1 && <span className="text-slate-500"> (corrected)</span>}</th>
                      <td className="py-1.5 pr-3 text-right font-semibold text-slate-900">{count(i.score)}</td>
                      <td className="py-1.5 pr-3 whitespace-nowrap">{rating(i)}</td>
                      <td className="py-1.5 pr-3 text-right whitespace-nowrap">{count(i.activity.points)} of {count(i.activity.of)}</td>
                      <td className="py-1.5 pr-3 text-right whitespace-nowrap">{count(i.result.points)} of {count(i.result.of)}</td>
                      <td className="py-1.5 pr-3 text-right">{count(i.conversions)}</td>
                      <td className="py-1.5 pr-3 text-right whitespace-nowrap">{money(i.verifiedRevenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </>}
    </Section>
  );
};

export const CustomDates: React.FC<{ today: string; onShow: (from: string, to: string) => void }> = ({ today, onShow }) => {
  const [from, setFrom] = useState(''), [to, setTo] = useState(today), [problem, setProblem] = useState<string | null>(null);
  return (
    <form className={`${CARD} flex flex-wrap items-end gap-3`} aria-label="Other dates"
      onSubmit={e => { e.preventDefault(); const p = rangeProblem(from, to, today); setProblem(p); if (!p) onShow(from, to); }}>
      <label className="text-xs font-semibold text-slate-700">First day<input type="date" className={`${inputCls} mt-1`} value={from} max={today} onChange={e => setFrom(e.target.value)} /></label>
      <label className="text-xs font-semibold text-slate-700">Last day<input type="date" className={`${inputCls} mt-1`} value={to} onChange={e => setTo(e.target.value)} /></label>
      <button type="submit" className={btn.primary}>Show</button>
      {problem && <p role="alert" className="w-full text-xs text-rose-700">{problem}</p>}
    </form>
  );
};

export type PeriodQuery = { kind: SalesPerformanceReport['period']['kind']; day?: string; from?: string; to?: string };
export const periodQuery = (c: Choice): PeriodQuery => (c.kind === 'CUSTOM' ? { kind: 'CUSTOM', from: c.from, to: c.to } : { kind: c.kind, ...(c.day ? { day: c.day } : {}) });
/** Where the report is read from. Keep it the same object between renders. */
export interface ReportSource {
  report: (q: PeriodQuery) => Promise<SalesPerformanceReport>;
  /** null: the database stores no reports yet */
  history: (kind: FixedKind) => Promise<SalesPerformanceHistory | null>;
}
interface Props {
  source: ReportSource;
  /** the reader's own report: some sentences speak to them */
  own: boolean;
  start?: Choice;
  head?: (r: SalesPerformanceReport | undefined, refresh: () => void) => React.ReactNode;
  notEvaluated: string;
  /** below the report, for example its correction */
  after?: (r: SalesPerformanceEvaluated, refresh: () => void) => React.ReactNode;
}

export const PersonReport: React.FC<Props> = ({ source, own, start, head, notEvaluated, after }) => {
  const today = todayIso();
  const [choice, setChoice] = useState<Choice>(start ?? { kind: 'MONTH', day: null });
  const [custom, setCustom] = useState(false);
  const [reports, setReports] = useState<Record<string, Loaded<SalesPerformanceReport>>>({});
  const [history, setHistory] = useState<Partial<Record<FixedKind, Loaded<SalesPerformanceHistory | null>>>>({});
  // what has been asked for, so that a period is read once; Refresh empties it, and an answer to an earlier round is dropped
  const round = useRef(0);
  const asked = useRef(new Set<string>());

  const load = useCallback((c: Choice) => {
    const key = choiceKey(c), mine = round.current;
    if (asked.current.has(key)) return;
    asked.current.add(key);
    source.report(periodQuery(c))
      .then(data => { if (round.current === mine) setReports(s => ({ ...s, [key]: { data } })); })
      .catch(e => { if (round.current === mine) setReports(s => ({ ...s, [key]: { error: errorMessage(e) } })); });
  }, [source]);
  const loadHistory = useCallback((kind: FixedKind) => {
    const key = `history:${kind}`, mine = round.current;
    if (asked.current.has(key)) return;
    asked.current.add(key);
    source.history(kind)
      .then(data => { if (round.current === mine) setHistory(s => ({ ...s, [kind]: { data } })); })
      .catch(e => { if (round.current === mine) setHistory(s => ({ ...s, [kind]: { error: errorMessage(e) } })); });
  }, [source]);
  const trendKind: FixedKind = choice.kind === 'CUSTOM' ? 'MONTH' : choice.kind;
  const [n, setN] = useState(0);
  useEffect(() => { load(choice); NOW.forEach(x => load({ kind: x.kind, day: null })); loadHistory(trendKind); }, [choice, trendKind, n, load, loadHistory]);
  useEffect(() => () => { round.current++; }, []);
  const refresh = () => { round.current++; asked.current.clear(); setReports({}); setHistory({}); setN(x => x + 1); };
  const pick = (c: Choice) => { setCustom(false); setChoice(c); };

  const current = reports[choiceKey(choice)];
  const r = current?.data;
  const fixed = choice.kind === 'CUSTOM' ? null : choice;
  const next = fixed && step(fixed, 1, today);
  const shown = fixed ? periodOf(fixed.kind, fixed.day ?? today) : choice.kind === 'CUSTOM' ? { from: choice.from, to: choice.to } : { from: today, to: today };
  if (r && !r.evaluated) {
    return <div className="space-y-4" data-testid="person-report">{head?.(r, refresh)}<p className={`${CARD} text-sm text-slate-700`} data-testid="not-evaluated">{notEvaluated}</p></div>;
  }
  return (
    <div className="space-y-4" data-testid="person-report">
      {head?.(r, refresh)}
      <Progress reports={reports} choice={custom ? { kind: 'CUSTOM', from: '', to: '' } : choice} onPick={pick} onCustom={() => setCustom(true)} />
      {custom && <CustomDates today={today} onShow={(from, to) => setChoice({ kind: 'CUSTOM', from, to })} />}
      <div className="flex flex-wrap items-center gap-2">
        {fixed && <button type="button" className={btn.secondary} aria-label={`The ${kindWord[fixed.kind]} before`} onClick={() => { const c = step(fixed, -1, today); if (c) pick(c); }}><ChevronLeft className="w-4 h-4" aria-hidden="true" /></button>}
        <p className="text-sm font-bold text-slate-900" data-testid="period" aria-live="polite">{periodText(choice.kind, shown.from, shown.to)}</p>
        {fixed && <button type="button" className={btn.secondary} aria-label={`The ${kindWord[fixed.kind]} after`} disabled={!next} onClick={() => next && pick(next)}><ChevronRight className="w-4 h-4" aria-hidden="true" /></button>}
        {r && <span className="text-xs text-slate-600" data-testid="state">{stateText(r.period)}</span>}
      </div>
      {!current && <Spinner label="Working out the score…" />}
      {current?.error && <ErrorBanner message={current.error} onRetry={refresh} />}
      {r && <>
        {r.report?.correction && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900" data-testid="corrected">
            This report was corrected on {dayText(r.report.correction.at.slice(0, 10))}{r.report.correction.by ? ` by ${r.report.correction.by}` : ''}{r.report.correction.reason ? `: ${r.report.correction.reason}` : '.'}
          </p>
        )}
        <Score r={r} own={own} />
        <div className="grid gap-4 lg:grid-cols-2 items-start">
          <Section title="Target and achievement" hint={r.period.complete ? 'What was asked for, and what was done.' : 'What the target asks for until today, and what was done.'}>
            <ul className="divide-y divide-slate-100">{r.categories.map(c => <Category key={c.key} c={c} kind={kindWord[r.period.kind]} own={own} />)}</ul>
          </Section>
          <div className="space-y-4 min-w-0"><FollowUps r={r} /><Funnel r={r} /></div>
        </div>
        <Money r={r} />
      </>}
      {!current?.error && <Trend kind={trendKind} history={history[trendKind]} openFrom={shown.from} onOpen={i => pick({ kind: trendKind, day: i.from })} onRetry={refresh} />}
      {r && <Comparison r={r} />}
      {r && after?.(r, refresh)}
    </div>
  );
};

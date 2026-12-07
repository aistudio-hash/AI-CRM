import React, { Suspense, useCallback, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { AiStudioAttentionItem, AiStudioAttentionKind, AiStudioCommandCentre, AiStudioPerson, AiStudioProject } from '../../../shared/contracts';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { ErrorBanner, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, ghostBtn, StatCard } from '../tasks/head/headParts';
import { PageTitle } from '../layout/shell';
import { openAiStudio, useAiStudioChanged } from './aiStudioEvents';
import { dateText, useLoad } from './ui';
import {
  approvalFacts, attentionDetail, attentionTarget, attentionTitle, attentionTotal, ATTENTION_LABELS, stageCounts, ticketFacts, trendHeights, trendText, weekLine
} from './commandCentreText';
import { lazyPage } from '../../lib/lazyPage';

// 20270415002700 (9b): the project and person views, downloaded when one is first opened
const ProjectView = lazyPage(() => import('./CommandCentreViews'), 'ProjectView');
const PersonView = lazyPage(() => import('./CommandCentreViews'), 'PersonView');
type Viewing = { kind: 'project' | 'person'; id: string } | null;

/**
 * Phase 9a (20270415002600, plan §24): the Managing Director's Engineering Command Centre, the landing page of the AI Studio workspace.
 * Two reads: the department in numbers (one call) and an attention list when it is opened (a page at a time). Tickets are numbers only
 * (D8). Every attention count is the size of its list: the database counts and lists with the same function.
 */
export const CommandCentre: React.FC = () => {
  const load = useLoad<AiStudioCommandCentre | null>(() => aiStudioApi.commandCentre(), []);
  useAiStudioChanged(load.reload);
  const c = load.data;
  const [viewing, setViewing] = useState<Viewing>(null);
  return (
    <div className="space-y-5" data-testid="command-centre">
      <PageTitle title="Engineering Command Centre" subtitle="AI Studio at a glance: the work, what waits for a decision and what needs your attention." />
      {load.error && <ErrorBanner message={load.error} onRetry={load.reload} />}
      {load.loading && !c && <Spinner label="Loading the command centre…" />}
      {!load.loading && !load.error && c === null && (
        <p className="text-sm text-slate-500" data-testid="command-centre-off">The command centre is not switched on yet. Ask the administrator to run the AI Studio command centre migration.</p>
      )}
      {c && <Figures c={c} onPerson={id => setViewing({ kind: 'person', id })} />}
      {c && <LookUp onOpen={setViewing} />}
      {viewing && (
        <Suspense fallback={<Spinner label="Loading…" />}>
          {viewing.kind === 'project'
            ? <ProjectView key={viewing.id} id={viewing.id} onClose={() => setViewing(null)} />
            : <PersonView key={viewing.id} id={viewing.id} onClose={() => setViewing(null)} />}
        </Suspense>
      )}
    </div>
  );
};

const Figures: React.FC<{ c: AiStudioCommandCentre; onPerson: (id: string) => void }> = ({ c, onPerson }) => {
  const heights = trendHeights(c.week.trend);
  const total = attentionTotal(c);
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6" data-testid="cc-stats">
        <StatCard label="Active projects" value={c.projects.active} foot={c.projects.onHold ? `${c.projects.onHold} on hold` : undefined} testId="cc-active-projects" />
        <StatCard label="Open tasks" value={c.tasks.open} foot={c.tasks.unassigned ? `${c.tasks.unassigned} without an assignee` : undefined} testId="cc-open-tasks" />
        <StatCard label="Overdue" value={c.tasks.overdue} tone={c.tasks.overdue ? 'red' : 'neutral'} testId="cc-overdue" />
        <StatCard label="Blocked" value={c.tasks.blocked} tone={c.tasks.blocked ? 'amber' : 'neutral'} testId="cc-blocked" />
        <StatCard label="On hold" value={c.tasks.onHold} testId="cc-on-hold" />
        <StatCard label="Done this week" value={c.week.done} tone="green" foot={weekLine(c.week)} testId="cc-done-week" />
      </div>

      <Card label="Open tasks by stage">
        <CardHead title="Open tasks by stage" />
        <ul className="grid grid-cols-2 gap-2 px-5 pb-5 sm:grid-cols-4 lg:grid-cols-8" data-testid="cc-stages">
          {stageCounts(c).map(s => (
            <li key={s.stage} className="rounded-xl border border-slate-200 px-3 py-2">
              <span className="block text-[11px] font-semibold text-slate-500">{s.label}</span>
              <span className="text-lg font-extrabold text-slate-900">{s.count}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card label="Needs attention">
        <CardHead title="Needs attention" hint={total === 0 ? 'Nothing needs your attention now.' : 'Open a list to see each item; each item opens its record.'} />
        <ul className="divide-y divide-slate-100 border-t border-slate-100" data-testid="cc-attention">
          {c.attention.map(a => <AttentionRow key={a.kind} kind={a.kind} count={a.count} onPerson={onPerson} />)}
        </ul>
      </Card>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card label="Tickets">
          <CardHead title="Tickets" hint="Numbers only. Ticket details stay with the developers." />
          <dl className="grid grid-cols-2 gap-2 px-5 pb-5" data-testid="cc-tickets">
            {ticketFacts(c.tickets).map(t => (
              <div key={t.key} className="rounded-xl border border-slate-200 px-3 py-2">
                <dt className="text-[11px] font-semibold text-slate-500">{t.label}</dt>
                <dd className={`text-lg font-extrabold ${t.alert ? 'text-rose-700' : 'text-slate-900'}`}>{t.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card label="Waiting for a decision">
          <CardHead title="Waiting for a decision" />
          <dl className="space-y-1.5 px-5 pb-5 text-sm" data-testid="cc-approvals">
            {approvalFacts(c.approvals).map(a => (
              <div key={a.key} className="flex items-baseline justify-between gap-3">
                <dt className="text-slate-600">{a.label}</dt>
                <dd className="font-extrabold text-slate-900">{a.value}</dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card label="This week">
          <CardHead title="This week" hint={`From ${dateText(c.weekStart)}`} />
          <div className="space-y-3 px-5 pb-5 text-sm text-slate-700">
            <p data-testid="cc-week-line">{weekLine(c.week)}</p>
            <p data-testid="cc-milestones">{c.week.milestonesDue === 0 ? 'No milestone due this week' : `Milestones: ${c.week.milestonesDone} of ${c.week.milestonesDue} done`}</p>
            <div>
              <p className="text-[11px] font-semibold text-slate-500">Completed tasks, last six weeks</p>
              <div className="mt-1 flex h-12 items-end gap-1.5" role="img" aria-label={trendText(c.week.trend, dateText)} data-testid="cc-trend">
                {c.week.trend.map((t, i) => (
                  <div key={t.weekStart} className="flex-1 rounded-t bg-blue-500/80" style={{ height: `${Math.max(heights[i], t.done ? 8 : 2)}%` }} title={`${t.done} · ${dateText(t.weekStart)}`} />
                ))}
              </div>
            </div>
          </div>
        </Card>
      </div>
    </>
  );
};

/** One attention list: its count, and its items when opened (20 at a time, "Show more"). */
const AttentionRow: React.FC<{ kind: AiStudioAttentionKind; count: number; onPerson: (id: string) => void }> = ({ kind, count, onPerson }) => {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AiStudioAttentionItem[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const read = useCallback(async (offset: number) => {
    setBusy(true);
    setError('');
    try {
      const page = await aiStudioApi.attention(kind, offset, 20);
      if (!page) { setError('The command centre is not switched on yet.'); return; }
      setItems(prev => (offset === 0 ? page.items : [...(prev ?? []), ...page.items]));
      setNext(page.nextOffset);
    } catch (err) { setError(userMessage(err)); } finally { setBusy(false); }
  }, [kind]);
  const toggle = () => {
    const opening = !open;
    setOpen(opening);
    if (opening) void read(0);
  };
  const id = `cc-list-${kind}`;
  return (
    <li data-testid={`cc-attention-${kind}`}>
      <button type="button" onClick={toggle} disabled={count === 0} aria-expanded={open} aria-controls={id}
              className="flex w-full items-center gap-3 px-5 py-3 text-left hover:bg-slate-50 disabled:cursor-default disabled:hover:bg-transparent">
        {count === 0 ? <span className="w-4" aria-hidden="true" /> : open ? <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" /> : <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />}
        <span className={`flex-1 text-sm ${count ? 'font-semibold text-slate-800' : 'text-slate-400'}`}>{ATTENTION_LABELS[kind]}</span>
        <span className={`min-w-[2rem] rounded-full px-2 py-0.5 text-center text-xs font-extrabold ${count ? 'bg-rose-50 text-rose-700' : 'bg-slate-100 text-slate-400'}`}
              data-testid={`cc-count-${kind}`}>{count}</span>
      </button>
      {open && (
        <div id={id} className="px-5 pb-4">
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          {items && items.length === 0 && !busy && <p className="text-sm text-slate-500">Nothing here any more.</p>}
          {items && items.length > 0 && (
            <ul className="space-y-1.5" data-testid={`cc-items-${kind}`}>
              {items.map(i => <AttentionItemRow key={`${i.kind}-${i.id}`} item={i} onPerson={onPerson} />)}
            </ul>
          )}
          {busy && <p role="status" className="mt-2 text-sm text-slate-500">Loading…</p>}
          {!busy && next !== null && (
            <button type="button" className={`${ghostBtn} mt-2`} onClick={() => void read(next)} data-testid={`cc-more-${kind}`}>Show more</button>
          )}
        </div>
      )}
    </li>
  );
};

const AttentionItemRow: React.FC<{ item: AiStudioAttentionItem; onPerson: (id: string) => void }> = ({ item, onPerson }) => {
  const target = attentionTarget(item);
  // 20270415002700: a person opens the person view (on this page)
  const open = target ? () => openAiStudio(target) : item.entity === 'person' ? () => onPerson(item.id) : null;
  const body = (
    <>
      <span className="block truncate text-sm font-semibold text-slate-900">{attentionTitle(item)}</span>
      <span className="block text-xs text-slate-500">{attentionDetail(item, dateText)}</span>
    </>
  );
  return (
    <li className="rounded-xl border border-slate-200" data-testid="cc-item">
      {open
        ? <button type="button" className="block w-full min-w-0 px-3 py-2 text-left hover:bg-slate-50" onClick={open}>{body}</button>
        : <div className="min-w-0 px-3 py-2">{body}</div>}
    </li>
  );
};

/** 20270415002700: open any project's or AI Studio person's view (the lists are read when the card is first used). */
const LookUp: React.FC<{ onOpen: (v: Viewing) => void }> = ({ onOpen }) => {
  const [lists, setLists] = useState<{ projects: AiStudioProject[]; people: AiStudioPerson[] } | null>(null);
  const [error, setError] = useState('');
  const read = () => {
    if (lists) return;
    Promise.all([aiStudioApi.projects(), aiStudioApi.people()])
      .then(([projects, people]) => setLists({ projects, people: people.filter(p => p.role === 'TEAM_HEAD' || p.role === 'TEAM_MEMBER') }), err => setError(userMessage(err)));
  };
  return (
    <Card label="Projects and people">
      <CardHead title="Projects and people" hint="Open a project or a person to see their work in one place." />
      <div className="grid gap-3 px-5 pb-5 sm:grid-cols-2" data-testid="cc-lookup">
        <label className="block text-sm">
          <span className="mb-1 block font-semibold text-slate-700">Project</span>
          <select className={fieldCls} value="" onFocus={read} onPointerDown={read} onChange={e => e.target.value && onOpen({ kind: 'project', id: e.target.value })} data-testid="cc-pick-project">
            <option value="">{lists ? 'Choose a project…' : 'Loading the projects…'}</option>
            {lists?.projects.map(p => <option key={p.id} value={p.id}>{p.name}{p.status === 'ACTIVE' ? '' : ` (${p.status.replace('_', ' ').toLowerCase()})`}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block font-semibold text-slate-700">Person</span>
          <select className={fieldCls} value="" onFocus={read} onPointerDown={read} onChange={e => e.target.value && onOpen({ kind: 'person', id: e.target.value })} data-testid="cc-pick-person">
            <option value="">{lists ? 'Choose a person…' : 'Loading the people…'}</option>
            {lists?.people.map(p => <option key={p.id} value={p.id}>{p.fullName}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-sm text-rose-700 sm:col-span-2">{error}</p>}
      </div>
    </Card>
  );
};

export default CommandCentre;

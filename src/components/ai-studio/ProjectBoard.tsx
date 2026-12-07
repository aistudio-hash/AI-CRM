import React, { useMemo, useState } from 'react';
import { GripVertical } from 'lucide-react';
import { AI_STUDIO_PRIORITIES, type AiStudioBoard, type AiStudioBoardCard, type AiStudioBoardColumn, type AiStudioBoardColumnKey, type AiStudioNextStage } from '../../../shared/contracts';
import { AI_STUDIO_TASK_TYPES, AI_STUDIO_TASK_TYPE_LABELS } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import { TaskDialog } from './AiStudioTasks';
import { AddBacklogDialog, AssignBacklogDialog } from './BacklogDialogs';
import {
  EMPTY_BOARD_FILTERS, activeFilters, boardQuery, boardSummary, cardFacts, columnOf, dropMove, dropRefusal, isBoard, moreCount, moveLabel, nextLimit,
  type BoardFilterDraft
} from './boardText';
import { StageBadge } from './TaskStages';
import { newRequestId } from './taskFieldsDraft';
import { PRIORITY_LABELS, PriorityBadge, dateText, useLoad } from './ui';

/**
 * Phase 4b (20270414001000): a project's board. Seven columns over the task's stage; the cards are the tasks the reader may open (the
 * others are counted). A card moves with "Move to" (phone, keyboard) or by dragging it on a wide screen; both make the task window's
 * move (ai_studio_task_move), which the database checks again: the version the board loaded, who may make that move, a reason where
 * one is needed. A drop the reader may not make changes nothing and says why. Before the migration the board says it is not switched on.
 */

const DRAG_TYPE = 'application/x-ai-studio-task';

const BoardCard: React.FC<{
  card: AiStudioBoardCard; busy: boolean; onOpen: () => void; onMove: (o: AiStudioNextStage) => void; draggable: boolean; onAssign: () => void;
}> = ({ card, busy, onOpen, onMove, draggable, onAssign }) => {
  const facts = cardFacts(card, dateText);
  return (
    <li className={`rounded-lg border bg-white p-2.5 shadow-sm ${card.blocked ? 'border-rose-200' : card.overdue ? 'border-amber-200' : 'border-slate-200'}`}
      draggable={draggable && !busy}
      onDragStart={e => { e.dataTransfer.setData(DRAG_TYPE, card.id); e.dataTransfer.effectAllowed = 'move'; }}
      data-testid="board-card" data-task={card.id}>
      <div className="flex items-start gap-1.5">
        {draggable && <GripVertical className="mt-0.5 hidden h-4 w-4 shrink-0 cursor-grab text-slate-300 md:block" aria-hidden />}
        <button type="button" className="min-w-0 flex-1 text-left text-sm font-semibold text-slate-800 hover:text-blue-700 hover:underline" onClick={onOpen}>
          {card.taskKey && <span className="mr-1 font-mono text-xs text-slate-500">{card.taskKey}</span>}
          <span className="break-words">{card.title}</span>
        </button>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
        <PriorityBadge priority={card.priority} />
        {card.devStage === 'PLANNING' || card.devStage === 'DEPLOYED' ? <StageBadge stage={card.devStage} /> : null}
        {card.taskType && <span className="text-slate-500">{AI_STUDIO_TASK_TYPE_LABELS[card.taskType] ?? card.taskType}</span>}
      </div>
      <p className="mt-1 text-xs text-slate-600">
        {card.assigneeId ? card.assigneeName ?? 'No one' : <span className="font-semibold text-slate-500" data-testid="board-unassigned">Not assigned</span>}
        {card.progress ? ` · ${card.progress}%` : ''}
      </p>
      {facts.length > 0 && (
        <p className="mt-0.5 text-[11px] text-slate-500">
          {facts.map((f, i) => (
            <span key={f} className={f === 'Blocked' ? 'font-semibold text-rose-700' : f === 'Overdue' ? 'font-semibold text-amber-700' : ''}>{i ? ' · ' : ''}{f}</span>
          ))}
        </p>
      )}
      {card.nextStages.length > 0 && (
        <label className="mt-2 block text-[11px] font-semibold text-slate-500">
          <span className="sr-only">Move {card.taskKey ?? card.title}</span>
          <select className={`${fieldCls} !py-1 text-xs`} value="" disabled={busy} data-testid="board-move"
            onChange={e => { const o = card.nextStages[Number(e.target.value)]; if (o) onMove(o); }}>
            <option value="">{busy ? 'Moving…' : 'Move to…'}</option>
            {card.nextStages.map((o, i) => <option key={`${o.stage}-${o.back}`} value={i}>{moveLabel(o)}</option>)}
          </select>
        </label>
      )}
      {/* 20270414001200: an item nobody has is given to a person, not moved */}
      {card.canAssign && (
        <button type="button" className={`${ghostBtn} mt-2 w-full !py-1 text-xs`} disabled={busy} onClick={onAssign} data-testid="board-assign">Give to…</button>
      )}
    </li>
  );
};

const NoteDialog: React.FC<{ card: AiStudioBoardCard; option: AiStudioNextStage; saving: boolean; error: string; onCancel: () => void; onSave: (note: string) => void }> = ({
  card, option, saving, error, onCancel, onSave
}) => {
  const [note, setNote] = useState('');
  return (
    <Dialog title={`${moveLabel(option)}: ${card.taskKey ?? card.title}`} description="Say why. The assignee and the history read it." onClose={onCancel}>
      <form className="space-y-3" data-testid="board-note-form" onSubmit={e => { e.preventDefault(); onSave(note); }}>
        <Field label="Reason" htmlFor="board-note">
          <textarea id="board-note" className={textareaCls} rows={3} maxLength={2000} value={note} onChange={e => setNote(e.target.value)} required minLength={3} />
        </Field>
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onCancel} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : moveLabel(option)}</button>
        </div>
      </form>
    </Dialog>
  );
};

const Column: React.FC<{
  column: AiStudioBoardColumn; shown: boolean; busy: string; onOpen: (id: string) => void; onMove: (c: AiStudioBoardCard, o: AiStudioNextStage) => void;
  onDropCard: (id: string, column: AiStudioBoardColumn) => void; onMore: () => void; onAssign: (c: AiStudioBoardCard) => void; onAdd?: () => void;
}> = ({ column, shown, busy, onOpen, onMove, onDropCard, onMore, onAssign, onAdd }) => {
  const [over, setOver] = useState(false);
  const more = moreCount(column);
  return (
    <section aria-label={`${column.label}, ${column.count} task${column.count === 1 ? '' : 's'}`} data-testid="board-column" data-column={column.key}
      className={`${shown ? 'flex' : 'hidden md:flex'} w-full shrink-0 flex-col rounded-xl border bg-slate-50 md:w-64 ${over ? 'border-blue-400 bg-blue-50' : 'border-slate-200'}`}
      onDragOver={e => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData(DRAG_TYPE); if (id) onDropCard(id, column); }}>
      <h3 className="flex items-center justify-between gap-2 px-3 pt-3 text-xs font-bold uppercase tracking-wide text-slate-600">
        {column.label}<span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-600 ring-1 ring-slate-200" data-testid="board-count">{column.count}</span>
      </h3>
      {onAdd && (
        <button type="button" className="mx-3 mt-2 rounded-lg border border-dashed border-slate-300 px-2 py-1.5 text-xs font-semibold text-blue-700 hover:bg-white" onClick={onAdd}
          data-testid="board-add-backlog">+ Add to the backlog</button>
      )}
      <ul className="flex min-h-[4rem] flex-col gap-2 p-3">
        {column.cards.length === 0 && <li className="text-xs text-slate-400">No task</li>}
        {column.cards.map(c => (
          <BoardCard key={c.id} card={c} busy={busy === c.id} draggable={c.nextStages.length > 0} onOpen={() => onOpen(c.id)} onMove={o => onMove(c, o)}
            onAssign={() => onAssign(c)} />
        ))}
      </ul>
      {more > 0 && (
        <button type="button" className="mx-3 mb-3 text-xs font-semibold text-blue-700 hover:underline" onClick={onMore} data-testid="board-more">
          Show more ({more} not shown)
        </button>
      )}
    </section>
  );
};

export const ProjectBoard: React.FC<{ projectId: string; onClose?: () => void }> = ({ projectId, onClose }) => {
  const [filters, setFilters] = useState<BoardFilterDraft>(EMPTY_BOARD_FILTERS);
  const [limits, setLimits] = useState<Partial<Record<AiStudioBoardColumnKey, number>>>({});
  const query = boardQuery(filters, limits);
  const board = useLoad<AiStudioBoard | null>(() => aiStudioApi.board(projectId, query), [projectId, query]);
  const data = isBoard(board.data) ? board.data : null;
  const [phoneColumn, setPhoneColumn] = useState<AiStudioBoardColumnKey>('IN_DEVELOPMENT');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [asking, setAsking] = useState<{ card: AiStudioBoardCard; option: AiStudioNextStage } | null>(null);
  const [opened, setOpened] = useState('');
  const [adding, setAdding] = useState(false);
  const [giving, setGiving] = useState<AiStudioBoardCard | null>(null);
  const cards = useMemo(() => new Map((data?.columns ?? []).flatMap(c => c.cards.map(x => [x.id, x] as const))), [data]);
  const set = <K extends keyof BoardFilterDraft>(k: K, v: BoardFilterDraft[K]) => { setFilters(f => ({ ...f, [k]: v })); setLimits({}); };

  const move = async (card: AiStudioBoardCard, option: AiStudioNextStage, note?: string) => {
    if (option.needsNote && (note ?? '').trim().length < 3) {
      if (note === undefined) setAsking({ card, option }); else setError('Say why (at least 3 characters).');
      return;
    }
    setBusy(card.id);
    setError('');
    try {
      await aiStudioApi.moveTask(card.id, { stage: option.stage, note: note?.trim() || undefined, expectedVersion: card.version, clientRequestId: newRequestId() });
      toast.success(option.reopen ? `${card.taskKey ?? card.title} reopened.` : option.stage === 'DONE' ? `${card.taskKey ?? card.title} completed.` : `${card.taskKey ?? card.title} moved.`);
      setAsking(null);
    } catch (err) {
      // a stale board (someone else moved it) or a move no longer allowed: say so and show the board as it is now
      const message = userMessage(err);
      if (asking) setError(message); else toast.error(message);
    } finally {
      setBusy('');
      board.reload();
    }
  };
  const dropped = (id: string, column: AiStudioBoardColumn) => {
    const card = cards.get(id);
    if (!card || columnOf(card.devStage) === column.key) return;
    const option = dropMove(card, column.key);
    if (!option) { toast.error(dropRefusal(card, column.label, column.key)); return; }
    void move(card, option);
  };

  return (
    <Card label="Board">
      <CardHead title={data ? `Board · ${data.projectName}` : 'Board'}
        hint="The project's tasks by stage. Move a card with “Move to”, or drag it on a wide screen. Open a card for the whole task."
        right={onClose ? <button type="button" className={ghostBtn} onClick={onClose}>Hide the board</button> : undefined} />
      <div className="space-y-3 p-4" data-testid="project-board">
        {board.error && <ErrorBanner message={board.error} onRetry={board.reload} />}
        {board.loading && !board.data && <Spinner label="Loading the board…" />}
        {!board.loading && !board.error && !data && <p className="text-sm text-slate-500" data-testid="board-unavailable">The board is not switched on yet.</p>}
        {data && (
          <>
            <fieldset className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" aria-label="Filters">
              <label className="text-xs font-semibold text-slate-600">Sprint
                <select className={`${fieldCls} mt-1`} value={filters.sprint} onChange={e => set('sprint', e.target.value)} data-testid="board-filter-sprint">
                  <option value="">All</option>
                  <option value="NONE">In no sprint</option>
                  {data.sprints.map(s => <option key={s.id} value={s.id}>{s.name}{s.status === 'ACTIVE' ? ' (running)' : s.status === 'CLOSED' ? ' (closed)' : ''}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Person
                <select className={`${fieldCls} mt-1`} value={filters.assignee} onChange={e => set('assignee', e.target.value)} data-testid="board-filter-person">
                  <option value="">Everyone</option>
                  {(data.unassigned || filters.assignee === 'NONE') ? <option value="NONE">Not assigned</option> : null}
                  {data.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Type
                <select className={`${fieldCls} mt-1`} value={filters.type} onChange={e => set('type', e.target.value)} data-testid="board-filter-type">
                  <option value="">All types</option>
                  {AI_STUDIO_TASK_TYPES.map(t => <option key={t} value={t}>{AI_STUDIO_TASK_TYPE_LABELS[t]}</option>)}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-600">Priority
                <select className={`${fieldCls} mt-1`} value={filters.priority} onChange={e => set('priority', e.target.value)} data-testid="board-filter-priority">
                  <option value="">All</option>
                  {AI_STUDIO_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABELS[p]}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 self-end py-2 text-sm text-slate-700">
                <input type="checkbox" checked={filters.blocked} onChange={e => set('blocked', e.target.checked)} data-testid="board-filter-blocked" /> Blocked only
              </label>
              <label className="flex items-center gap-2 self-end py-2 text-sm text-slate-700">
                <input type="checkbox" checked={filters.overdue} onChange={e => set('overdue', e.target.checked)} data-testid="board-filter-overdue" /> Overdue only
              </label>
            </fieldset>
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
              <span data-testid="board-summary">{boardSummary(data)}</span>
              {activeFilters(filters) > 0 && (
                <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => { setFilters(EMPTY_BOARD_FILTERS); setLimits({}); }}>
                  Clear {activeFilters(filters)} filter{activeFilters(filters) === 1 ? '' : 's'}
                </button>
              )}
              {board.loading && <span aria-live="polite">Updating…</span>}
            </div>
            {/* a phone shows one column at a time: no sideways scroll of the page */}
            <label className="block text-xs font-semibold text-slate-600 md:hidden">Column
              <select className={`${fieldCls} mt-1`} value={phoneColumn} onChange={e => setPhoneColumn(e.target.value as AiStudioBoardColumnKey)} data-testid="board-phone-column">
                {data.columns.map(c => <option key={c.key} value={c.key}>{c.label} ({c.count})</option>)}
              </select>
            </label>
            <div className="flex gap-3 md:overflow-x-auto md:pb-2" data-testid="board-columns">
              {data.columns.map(c => (
                <Column key={c.key} column={c} shown={c.key === phoneColumn} busy={busy} onOpen={setOpened}
                  onMove={(card, o) => void move(card, o)} onDropCard={dropped}
                  onMore={() => setLimits(l => ({ ...l, [c.key]: nextLimit(c) }))}
                  onAssign={setGiving} onAdd={c.key === 'BACKLOG' && data.canAddBacklog ? () => setAdding(true) : undefined} />
              ))}
            </div>
          </>
        )}
      </div>
      {asking && (
        <NoteDialog card={asking.card} option={asking.option} saving={busy === asking.card.id} error={error}
          onCancel={() => { setAsking(null); setError(''); }} onSave={note => void move(asking.card, asking.option, note)} />
      )}
      {opened && <TaskDialog id={opened} onClose={() => setOpened('')} onChanged={board.reload} />}
      {adding && data && (
        <AddBacklogDialog projectId={projectId} projectName={data.projectName} onClose={() => setAdding(false)}
          onAdded={() => { setAdding(false); setPhoneColumn('BACKLOG'); board.reload(); }} />
      )}
      {giving && (
        <AssignBacklogDialog projectId={projectId} card={giving} onClose={() => setGiving(null)}
          onAssigned={() => { setGiving(null); board.reload(); }} />
      )}
    </Card>
  );
};

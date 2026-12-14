import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bug, Download, Loader2, MessageSquarePlus, Pencil, Plus, RefreshCw, Reply, Search, Send, Trash2 } from 'lucide-react';
import type { BugBoard, BugBoardItem, DevBug, DevBugStatus } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { bugsApi } from '../../lib/api/bugs';
import { savePdf } from '../../lib/api/designStudioWeekly';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { SideDrawer } from '../common/SideDrawer';
import { BUG_STATUS_LABEL, BugFiles, BugHistory, BugProgress, BugStatusPill, BugTags, bugWhen, useBugAccess } from './bugUi';
import { DuplicatePanel, TicketDetailsList, TriagePanel, hasTicketDetails } from './TicketTriage';
import { TicketTasks } from './TicketTasks';
import { TicketSlaPanel } from './TicketSla';

// the existing report form (the same one employees use), opened from "Add Bug"
const BugReportSection = React.lazy(() => import('../issues/BugReport').then(m => ({ default: m.BugReportSection })));

/**
 * Bugs (migrations 20270122000300, 20270122000400, 20270312000400, 20270503000100): the Developers team's section, kept simple: one table of every
 * bug (title, description, reported by, assigned to, priority, status, date, actions), Add Bug, Edit (the existing bug panel: progress updates,
 * replies, triage), Delete (the Team Lead any bug, a developer the bugs they reported; the database decides), Export PDF and Send to HR.
 * Only the developers on the list get the section (the menu follows the database, which checks every call again). All developers see every bug
 * and work on it together; every progress update is kept with who made it and when.
 */
const PAGE = 25;
type StatusFilter = 'ALL' | 'PENDING' | 'IN_PROGRESS' | 'RESOLVED';
/** the same groups the report counts (20270503000100) */
const GROUP: Record<StatusFilter, DevBugStatus[] | null> = {
  ALL: null, PENDING: ['PENDING', 'UNDER_REVIEW', 'NEEDS_INFO'], IN_PROGRESS: ['IN_PROGRESS', 'TESTING'], RESOLVED: ['RESOLVED', 'CLOSED']
};
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const btnPrimary = `${btn} bg-indigo-600 text-white hover:bg-indigo-700`;
const btnGhost = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
const btnSm = 'inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold disabled:opacity-50';
const inputCls = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

export const BugsPage: React.FC = () => {
  const access = useBugAccess();
  const [board, setBoard] = useState<BugBoard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Export PDF / Send to HR exist once the migration is run (the database says so)
  const [canReport, setCanReport] = useState(false);
  const [busy, setBusy] = useState<'pdf' | 'send' | string | null>(null);
  const latest = useRef(0);
  const load = useCallback(() => {
    const mine = ++latest.current;
    setError(null);
    bugsApi.board().then(r => mine === latest.current && setBoard(r), e => mine === latest.current && setError(errorMessage(e)));
  }, []);
  useEffect(load, [load]);
  useEffect(() => { bugsApi.reportAccess().then(a => setCanReport(a.send), () => setCanReport(false)); }, []);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    const group = GROUP[status];
    return (board?.items ?? []).filter(b => (!group || group.includes(b.status))
      && (!term || [b.title, b.description, b.reporterName, b.assignedTo ?? '', b.reference].some(x => x.toLowerCase().includes(term))));
  }, [board, status, search]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages);
  const rows = shown.slice((current - 1) * PAGE, current * PAGE);

  if (access && !access.isDeveloper) {
    return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-600" role="status">The Bugs section is for the Developers team only.</p>;
  }
  const exportPdf = async () => {
    setBusy('pdf');
    try { savePdf(await bugsApi.reportPdf()); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  const sendToHr = async () => {
    if (!(await confirmAction({ title: 'Send the bug report to HR?', description: 'A PDF of the bugs as they are now is saved and HR is told. HR can only read it.', confirmLabel: 'Send to HR', cancelLabel: 'Cancel' }))) return;
    setBusy('send');
    try {
      // one id per click: a retried request is the same request, never a second report
      const r = await bugsApi.reportSend(newRequestId());
      toast.success(r.repeated ? 'This report was already sent to HR.' : 'The bug report was sent to HR.');
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  const remove = async (b: BugBoardItem) => {
    if (!(await confirmAction({ title: `Delete ${b.reference}?`, description: `"${b.title}" and its history are removed from the active bugs. Reports already sent to HR are not changed. This cannot be undone.`,
      confirmLabel: 'Delete bug', cancelLabel: 'Keep it', variant: 'destructive' }))) return;
    setBusy(b.id);
    try { await bugsApi.remove(b.id); toast.success('The bug was deleted.'); load(); } catch (e) { toast.error(errorMessage(e)); load(); } finally { setBusy(null); }
  };
  const c = board?.counts;
  return (
    <div className="space-y-4" data-testid="bugs-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-extrabold text-slate-900 flex items-center gap-2"><Bug className="w-5 h-5 text-rose-600" aria-hidden /> Bugs</h1>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btnGhost} onClick={load} aria-label="Refresh"><RefreshCw className="w-4 h-4" aria-hidden /></button>
          {canReport && (<>
            <button type="button" className={btnGhost} onClick={() => void exportPdf()} disabled={busy !== null || !board?.items.length} data-testid="bug-export-pdf">
              {busy === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Download className="w-4 h-4" aria-hidden />} Export PDF
            </button>
            <button type="button" className={btnGhost} onClick={() => void sendToHr()} disabled={busy !== null || !board?.items.length} data-testid="bug-send-hr">
              {busy === 'send' ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : <Send className="w-4 h-4" aria-hidden />} Send to HR
            </button>
          </>)}
          <button type="button" className={btnPrimary} onClick={() => setAdding(true)} data-testid="bug-add"><Plus className="w-4 h-4" aria-hidden /> Add Bug</button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden />
          <input className={`${inputCls} pl-9`} aria-label="Search bugs" placeholder="Search bugs" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
        </div>
        <select className={`${inputCls} w-auto`} aria-label="Status" value={status} onChange={e => { setStatus(e.target.value as StatusFilter); setPage(1); }}>
          <option value="ALL">All statuses</option><option value="PENDING">Pending</option><option value="IN_PROGRESS">In Progress</option><option value="RESOLVED">Resolved</option>
        </select>
        {c ? <p className="text-xs text-slate-500" data-testid="bug-counts">{c.total} total · {c.pending} pending · {c.inProgress} in progress · {c.resolved} resolved</p> : null}
      </div>
      {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error} <button type="button" className="underline" onClick={load}>Try again</button></p>}
      {!board && !error && <p className="text-sm text-slate-500 flex items-center gap-2" role="status"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>}
      {board && !rows.length && <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">No bugs here.</p>}
      {rows.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-sm" data-testid="bugs-table">
            <thead className="bg-slate-50 text-xs text-slate-600"><tr>
              {['Bug Title', 'Description', 'Reported By', 'Assigned To', 'Priority', 'Status', 'Reported Date', 'Actions'].map(h => <th key={h} scope="col" className="px-3 py-2.5 text-left font-bold whitespace-nowrap">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(b => (
                <tr key={b.id} className="hover:bg-indigo-50/40" data-testid="bug-row">
                  <td className="px-3 py-2.5 max-w-[220px]"><span className="block font-semibold text-slate-900">{b.title}</span><span className="font-mono text-[11px] text-slate-400">{b.reference}</span></td>
                  <td className="px-3 py-2.5 max-w-[320px] text-xs text-slate-600"><span className="line-clamp-2">{b.description}</span></td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{b.reporterName}</td>
                  <td className="px-3 py-2.5 text-xs">{b.assignedTo ?? <span className="text-slate-400">Unassigned</span>}</td>
                  <td className="px-3 py-2.5"><BugTags b={{ priority: b.priority }} /></td>
                  <td className="px-3 py-2.5"><BugStatusPill status={b.status} /></td>
                  <td className="px-3 py-2.5 text-xs whitespace-nowrap">{dayOf(b.createdAt)}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex gap-1.5">
                      <button type="button" className={`${btnSm} text-indigo-700 hover:bg-indigo-50`} onClick={() => setOpenId(b.id)} aria-label={`Edit ${b.reference}: ${b.title}`}><Pencil className="w-3.5 h-3.5" aria-hidden /> Edit</button>
                      {b.canDelete ? (
                        <button type="button" className={`${btnSm} text-rose-700 hover:bg-rose-50`} disabled={busy !== null} onClick={() => void remove(b)} aria-label={`Delete ${b.reference}: ${b.title}`} data-testid="bug-delete">
                          {busy === b.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Trash2 className="w-3.5 h-3.5" aria-hidden />} Delete
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-4 py-2 text-xs text-slate-600">
              <button type="button" className={btnGhost} disabled={current <= 1} onClick={() => setPage(current - 1)}>Previous</button>
              Page {current} of {pages}
              <button type="button" className={btnGhost} disabled={current >= pages} onClick={() => setPage(current + 1)}>Next</button>
            </div>
          )}
        </div>
      )}
      {openId && <BugDrawer id={openId} lead={!!access?.isLead} developers={access?.developers ?? []} onClose={() => setOpenId(null)} onChanged={load} />}
      {adding && (
        <SideDrawer title="Add Bug" onClose={() => { setAdding(false); load(); }} wide>
          <div className="p-5"><React.Suspense fallback={<p className="text-sm text-slate-500" role="status">Loading…</p>}><BugReportSection /></React.Suspense></div>
        </SideDrawer>
      )}
    </div>
  );
};

const newRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

const BugDrawer: React.FC<{ id: string; lead: boolean; developers: { id: string; name: string }[]; onClose: () => void; onChanged: () => void }> = ({
  id, lead, developers, onClose, onChanged
}) => {
  const [b, setB] = useState<DevBug | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  // the Add Progress Update form
  const [work, setWork] = useState('');
  const [status, setStatus] = useState<DevBugStatus | ''>('');
  const [progress, setProgress] = useState(0);
  const [notes, setNotes] = useState('');
  const requestId = useRef(newRequestId());
  const [comment, setComment] = useState('');
  const [reply, setReply] = useState('');
  const [flash, setFlash] = useState('');
  const adopt = (x: DevBug) => { setB(x); setStatus(x.status); setProgress(x.progress ?? 0); };
  useEffect(() => { bugsApi.detail(id).then(adopt, e => setError(errorMessage(e))); }, [id]);
  /** true when the change was saved (a failed one keeps what was typed) */
  const run = async (fn: () => Promise<DevBug>, done: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setConflict(false);
    setFlash('');
    try {
      const x = await fn();
      adopt(x); setFlash(done); onChanged();
      return true;
    } catch (e) {
      const m = errorMessage(e);
      setError(m);
      setConflict(/updated this bug while you were writing/i.test(m));
      return false;
    } finally {
      setBusy(false);
    }
  };
  // somebody else saved first: load their version; what was typed stays
  const reload = () => { setError(null); setConflict(false); bugsApi.detail(id).then(adopt, e => setError(errorMessage(e))); };
  const needsNote = status === 'RESOLVED' || status === 'REJECTED';
  const changed = !!b && (status !== b.status || progress !== (b.progress ?? 0));
  const resolutionText = (notes.trim() || work.trim());
  const canSave = !!b && !busy && work.trim().length >= 3 && !!status && !(needsNote && status !== b.status && resolutionText.length < 5);
  return (
    <SideDrawer title={b?.title ?? 'Bug'} subtitle={b ? `${b.reference} · reported ${bugWhen(b.createdAt)}` : undefined} onClose={onClose}>
      <div className="p-5 space-y-5 text-sm" data-testid="bug-drawer">
        {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">{error}{conflict && <> <button type="button" className="underline font-semibold" onClick={reload} data-testid="bug-reload">Load the latest version</button></>}</p>}
        {flash && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-900">{flash}</p>}
        {!b && !error && <p className="text-slate-500 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>}
        {b && (
          <>
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2"><BugStatusPill status={b.status} />{b.assigneeName && <span className="text-xs text-slate-600">Primary contact <b>{b.assigneeName}</b></span>}</div>
              <BugProgress value={b.progress} />
            </div>
            <BugTags b={b} />
            <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-slate-500">Reported by</dt><dd>{b.reporterName}</dd>
              {b.affectedDepartment ? <><dt className="text-slate-500">Affects (dept.)</dt><dd>{b.affectedDepartment}</dd></> : null}
              {b.affectedEmployee ? <><dt className="text-slate-500">Affects</dt><dd>{b.affectedEmployee}</dd></> : null}
              <dt className="text-slate-500">Department</dt><dd>{b.department ?? '–'}</dd>
              <dt className="text-slate-500">Designation</dt><dd>{b.designation ?? '–'}</dd>
              <dt className="text-slate-500">Created</dt><dd>{bugWhen(b.createdAt)}</dd>
              <dt className="text-slate-500">Latest update</dt>
              <dd data-testid="bug-latest-update">{b.latestUpdate ? <>{b.latestUpdate.by ?? '–'} · {bugWhen(b.latestUpdate.at)}{b.latestUpdate.work ? <span className="block text-slate-600">{b.latestUpdate.work}</span> : null}</> : <span className="text-slate-400">No progress update yet</span>}</dd>
              <dt className="text-slate-500">Contributors</dt>
              <dd data-testid="bug-contributor-list">{b.contributors?.length ? (
                <ul className="flex flex-wrap gap-1.5">{b.contributors.map(c => <li key={c.id} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">{c.name} · {c.updates} {c.updates === 1 ? 'update' : 'updates'}</li>)}</ul>
              ) : <span className="text-slate-400">Nobody yet</span>}</dd>
            </dl>
            <TicketDetailsList b={b} />
            <TicketSlaPanel sla={b.sla} />
            <section><h3 className="text-xs font-bold uppercase text-slate-500 mb-1">Description</h3><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-slate-800">{b.description}</p></section>
            {b.steps && <section><h3 className="text-xs font-bold uppercase text-slate-500 mb-1">Steps to reproduce</h3><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3 text-slate-800">{b.steps}</p></section>}
            <section><h3 className="text-xs font-bold uppercase text-slate-500 mb-1">Screenshots and files</h3><BugFiles files={b.attachments} /></section>
            {b.resolutionNote && <section><h3 className="text-xs font-bold uppercase text-slate-500 mb-1">{b.status === 'REJECTED' ? 'Reason' : 'Resolution'}</h3><p className="whitespace-pre-wrap rounded-lg bg-emerald-50 p-3 text-slate-800">{b.resolutionNote}</p></section>}

            <section className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3" data-testid="bug-progress-form">
              <h3 className="text-xs font-bold uppercase text-indigo-800">Add Progress Update</h3>
              <label className="block text-xs font-semibold text-slate-600" htmlFor="bug-work">What did you work on?</label>
              <textarea id="bug-work" rows={3} maxLength={3000} className={inputCls} value={work} onChange={e => setWork(e.target.value)} />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-600" htmlFor="bug-status">Status</label>
                  <select id="bug-status" className={inputCls} value={status} disabled={busy} onChange={e => setStatus(e.target.value as DevBugStatus)}>
                    {/* Duplicate is set with "Mark as a duplicate" (it needs the original): offered only as the current status */}
                    {(Object.keys(BUG_STATUS_LABEL) as DevBugStatus[]).filter(s => s !== 'DUPLICATE' || b.status === 'DUPLICATE').map(s => <option key={s} value={s}>{BUG_STATUS_LABEL[s]}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600" htmlFor="bug-progress">Progress (%)</label>
                  <input id="bug-progress" type="number" inputMode="numeric" min={0} max={100} step={5} className={inputCls} value={progress} disabled={busy}
                    onChange={e => setProgress(Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))))} />
                </div>
              </div>
              <label className="block text-xs font-semibold text-slate-600" htmlFor="bug-notes">{needsNote ? (status === 'RESOLVED' ? 'Resolution note (the employee reads it)' : 'Reason for rejecting (the employee reads it)') : 'Notes (optional)'}</label>
              <textarea id="bug-notes" rows={2} maxLength={3000} className={inputCls} value={notes} onChange={e => setNotes(e.target.value)} />
              <p className="text-[11px] text-slate-500">Saved with your name and the time. It is added to the history: nobody’s earlier update is replaced.{changed ? '' : ' (The status and progress stay as they are.)'}</p>
              <button type="button" className={btnPrimary} disabled={!canSave} data-testid="bug-save-update"
                onClick={() => void run(() => bugsApi.addUpdate(b.id, { work: work.trim(), status: status === 'DUPLICATE' ? undefined : status as DevBugStatus, progress, notes: notes.trim() || null, expectedVersion: b.version, clientRequestId: requestId.current }),
                  'Progress update saved.').then(ok => { if (ok) { setWork(''); setNotes(''); requestId.current = newRequestId(); } })}>
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Save progress update
              </button>
            </section>
            {/* 20270414000700: the AI Studio tasks that do the work (every developer) */}
            <TicketTasks b={b} busy={busy} run={run} />
            {/* 20270414000600: triage and duplicates are the Team Lead's (D10) */}
            {lead && hasTicketDetails(b) && <TriagePanel b={b} busy={busy} run={run} />}
            {lead && hasTicketDetails(b) && <DuplicatePanel b={b} busy={busy} run={run} />}
            {lead && (
              <section className="space-y-2 rounded-xl border border-slate-200 p-3" data-testid="bug-assignment">
                <label className="block text-xs font-bold text-slate-600" htmlFor="bug-assignee">Primary contact (optional)</label>
                <select id="bug-assignee" className={inputCls} value={b.assigneeId ?? ''} disabled={busy}
                  onChange={e => void run(() => bugsApi.assign(b.id, e.target.value || null),
                    e.target.value ? `${developers.find(d => d.id === e.target.value)?.name ?? 'The developer'} is the primary contact. Everyone on the team can still work on it.` : 'No primary contact.')}>
                  <option value="">None: the whole team works on it</option>
                  {developers.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                {b.assignedAt && <p className="text-[11px] text-slate-500">{b.assigneeName ? 'Named' : 'Cleared'} by {b.assignedByName ?? '–'} · {bugWhen(b.assignedAt)}</p>}
              </section>
            )}
            {b.status !== 'CLOSED' && (
              <section className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3" data-testid="bug-reply">
                <label className="block text-xs font-bold text-indigo-800" htmlFor="bug-reply-text">Reply to {b.reporterName} (they read it)</label>
                <textarea id="bug-reply-text" rows={2} maxLength={3000} className={inputCls} value={reply} onChange={e => setReply(e.target.value)} />
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={btnGhost} disabled={busy || reply.trim().length < 2}
                    onClick={() => void run(() => bugsApi.reply(b.id, reply.trim(), false), `Reply sent to ${b.reporterName}.`).then(ok => ok && setReply(''))}>
                    <Reply className="w-4 h-4" aria-hidden /> Send reply
                  </button>
                  <button type="button" className={btnGhost} disabled={busy || reply.trim().length < 2} data-testid="ask-info"
                    onClick={() => void run(() => bugsApi.reply(b.id, reply.trim(), true), `Asked ${b.reporterName} for information: Pending Information.`).then(ok => ok && setReply(''))}>
                    Ask for information
                  </button>
                </div>
              </section>
            )}
            <section className="space-y-2 rounded-xl border border-violet-200 bg-violet-50/40 p-3">
              <label className="block text-xs font-bold text-violet-800" htmlFor="bug-comment">Internal comment (developers only)</label>
              <textarea id="bug-comment" rows={2} maxLength={3000} className={inputCls} value={comment} onChange={e => setComment(e.target.value)} />
              <button type="button" className={btnGhost} disabled={busy || !comment.trim()} onClick={() => void run(() => bugsApi.comment(b.id, comment.trim()), 'Comment added.').then(ok => ok && setComment(''))}>
                <MessageSquarePlus className="w-4 h-4" aria-hidden /> Add comment
              </button>
            </section>
            <section><h3 className="text-xs font-bold uppercase text-slate-500 mb-1.5">Progress and activity history</h3><BugHistory history={b.history} /></section>
          </>
        )}
      </div>
    </SideDrawer>
  );
};

export default BugsPage;

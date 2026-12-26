import React, { useCallback, useEffect, useId, useState } from 'react';
import { ExternalLink, FileText, Pencil, RefreshCw, Search, User } from 'lucide-react';
import type { DemoMeeting, DemoMeetingDetail, DemoMeetingList, DemoNotesStatus } from '../../../shared/contracts';
import { errorMessage } from '../../lib/api/client';
import { demoNotesApi } from '../../lib/api/demoNotes';
import { meetingsApi } from '../../lib/api/meetings';
import { useLiveReload } from '../../lib/useLiveReload';
import { confirmAction, toast } from '../feedback/AppFeedback';
import { PageTitle } from '../layout/shell';
import { Card } from '../tasks/head/headParts';
import { btn, Dialog, ErrorBanner, Pager, Spinner } from '../team-member/pipeline/shared';
import { EmptyState, dateTimeText, tcInput, tcSelect } from '../telecaller/ui';
import type { BaNavigate } from './BusinessAssociateDashboard';
import { BA_CHANGED } from './ui';

/**
 * Appointo > Meeting notes (docs/DEMO_MEETING_NOTES.md): every demo of the Business Associate with the notes Gemini wrote in Google Meet, fetched by
 * the CRM after the meeting. The original is kept as it came; "Edit" writes the Business Associate's own version beside it. When there are no
 * notes the page says why and offers manual notes; it never makes a summary up.
 */
export const NOTES_STATUS: Record<DemoNotesStatus, { label: string; cls: string; help: string }> = {
  SCHEDULED: { label: 'Scheduled', cls: 'bg-blue-50 text-blue-700 ring-blue-200', help: 'Google shows no meeting on this link yet.' },
  IN_PROGRESS: { label: 'In progress', cls: 'bg-indigo-50 text-indigo-700 ring-indigo-200', help: 'The meeting is going on.' },
  AWAITING_NOTES: { label: 'Awaiting notes', cls: 'bg-amber-50 text-amber-800 ring-amber-200', help: 'The meeting is over. Gemini\'s notes are not ready yet; they are fetched automatically.' },
  SYNCED: { label: 'Synced', cls: 'bg-emerald-50 text-emerald-700 ring-emerald-200', help: 'The notes were fetched from Google.' },
  NOTES_UNAVAILABLE: { label: 'Notes unavailable', cls: 'bg-slate-100 text-slate-700 ring-slate-200', help: 'There are no Gemini notes for this demo. You can add your own.' },
  PERMISSION_REQUIRED: { label: 'Permission required', cls: 'bg-rose-50 text-rose-700 ring-rose-200', help: 'Allow the CRM to read your Google Meet notes.' },
  SYNC_FAILED: { label: 'Sync failed', cls: 'bg-rose-50 text-rose-700 ring-rose-200', help: 'Google could not be read.' }
};
const PARTS = [
  { key: 'summary', label: 'Meeting summary' }, { key: 'requirements', label: 'Client requirements' }, { key: 'discussion', label: 'Discussion points' },
  { key: 'actionItems', label: 'Action items' }, { key: 'followUp', label: 'Follow-up' }
] as const;
type Part = (typeof PARTS)[number]['key'];
const PAGE = 20;
export const meetingLength = (s: number | null) => (s == null ? '-' : s < 60 ? 'under 1 min' : s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : `${Math.round(s / 60)} min`);
const titleOf = (d: DemoMeeting) => d.businessName || d.clientName || 'Client';

export const NotesStatusBadge: React.FC<{ status: DemoNotesStatus }> = ({ status }) => (
  <span data-testid="notes-status" title={NOTES_STATUS[status].help} className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ring-1 ring-inset ${NOTES_STATUS[status].cls}`}>{NOTES_STATUS[status].label}</span>
);

/** Goes to Google's own consent page; it comes back to Meetings, and the notes that were waiting are fetched at the next check. */
const AllowNotesBanner: React.FC<{ state: DemoMeetingList['google'] }> = ({ state }) => {
  const [busy, setBusy] = useState(false);
  if (state === 'READY') return null;
  const allow = async () => {
    setBusy(true);
    try { window.location.assign((await meetingsApi.googleConnect(true)).url); } catch (e) { toast.error(errorMessage(e)); setBusy(false); }
  };
  return (
    <div role="status" data-testid="notes-permission" className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="flex-1 min-w-[16rem]">
        <b>{state === 'NOT_CONNECTED' ? 'Your Google account is not connected.' : 'Meeting notes are not allowed yet.'}</b>{' '}
        Allow the CRM to switch on Gemini&apos;s notes for your demos and to read them. Google will ask you once; tick every permission. The CRM opens only the notes documents of your demos.
      </span>
      <button type="button" disabled={busy} onClick={() => void allow()} className="rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-semibold px-3 py-1.5">
        {busy ? 'Opening Google...' : 'Allow meeting notes'}
      </button>
    </div>
  );
};

export const MeetingNotesPage: React.FC<{ go: BaNavigate }> = ({ go }) => {
  const [status, setStatus] = useState<'' | DemoNotesStatus>('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<DemoMeetingList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ demo: DemoMeeting; edit: boolean } | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);

  useEffect(() => { const t = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 350); return () => clearTimeout(t); }, [query]);
  const load = useCallback(() => {
    setError(null);
    demoNotesApi.list({ status: status || undefined, search: search || undefined, page, pageSize: PAGE }).then(setData, e => setError(errorMessage(e)));
  }, [status, search, page]);
  useEffect(load, [load]);
  useLiveReload(load, ['ba_demos'], [BA_CHANGED]);

  const sync = async (d: DemoMeeting) => {
    setSyncing(d.demoId);
    try {
      const r = await demoNotesApi.sync(d.demoId);
      if (r.syncStatus === 'SYNCED' && !r.syncNote) toast.success('The notes were fetched from Google.');
      else toast.info(r.syncNote ?? NOTES_STATUS[r.syncStatus].help);
      load();
    } catch (e) { toast.error(errorMessage(e)); } finally { setSyncing(null); }
  };

  return (
    <div className="space-y-5" data-testid="meeting-notes">
      <PageTitle title="Meeting notes" subtitle="The notes Gemini takes in Google Meet during your demos, fetched after each meeting. They also fill in your daily report." />
      {data && <AllowNotesBanner state={data.google} />}
      {error && <ErrorBanner message={error} onRetry={load} />}
      <Card>
        <div className="p-4 border-b border-slate-100 flex flex-wrap gap-3">
          <label className="relative block flex-1 min-w-[14rem] max-w-md">
            <span className="sr-only">Search client or business</span>
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
            <input className={`${tcInput} pl-9`} placeholder="Search client or business" value={query} maxLength={100} onChange={e => setQuery(e.target.value)} />
          </label>
          <label>
            <span className="sr-only">Sync status</span>
            <select className={tcSelect} value={status} onChange={e => { setStatus(e.target.value as '' | DemoNotesStatus); setPage(1); }}>
              <option value="">All statuses</option>
              {(Object.keys(NOTES_STATUS) as DemoNotesStatus[]).map(s => <option key={s} value={s}>{NOTES_STATUS[s].label}</option>)}
            </select>
          </label>
        </div>
        {!data ? (error ? null : <Spinner />) : data.items.length === 0
          ? <EmptyState title="No demos here.">Your demos appear here once they are booked in Appointo.</EmptyState>
          : <ul className="divide-y divide-slate-100">
              {data.items.map(d => <NotesItem key={d.demoId} d={d} syncing={syncing === d.demoId} onView={() => setOpen({ demo: d, edit: false })} onEdit={() => setOpen({ demo: d, edit: true })} onSync={() => void sync(d)}
                onClient={() => go('assigned-leads', { contactId: d.contactId })} />)}
            </ul>}
        {data && data.total > PAGE && <div className="p-3"><Pager page={page} pageSize={PAGE} total={data.total} noun="demos" onPage={setPage} /></div>}
      </Card>
      {open && <NotesDialog demo={open.demo} startEditing={open.edit} onClose={() => setOpen(null)} onSaved={load} />}
    </div>
  );
};

const NotesItem: React.FC<{ d: DemoMeeting; syncing: boolean; onView: () => void; onEdit: () => void; onSync: () => void; onClient: () => void }> = ({ d, syncing, onView, onEdit, onSync, onClient }) => {
  const started = !!d.demoStartedAt || new Date(d.scheduledStart) <= new Date();
  const act = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
  const fact = (label: string, value: React.ReactNode) => <div><dt className="inline font-semibold">{label}: </dt><dd className="inline">{value}</dd></div>;
  return (
    <li className="p-4 space-y-2" data-testid="notes-item">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-extrabold text-slate-900">{titleOf(d)}</span>
        {d.businessName && d.clientName && <span className="text-xs text-slate-500">{d.clientName}</span>}
        <NotesStatusBadge status={d.syncStatus} />
        {d.source === 'MANUAL' && <span className="text-[11px] font-semibold text-slate-600">Your own notes</span>}
        {d.source === 'GEMINI' && d.edited && <span className="text-[11px] font-semibold text-slate-600">Edited by you</span>}
      </div>
      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-1 text-xs text-slate-600">
        {fact(d.actualStart ? 'Demo date' : 'Scheduled for', dateTimeText(d.actualStart ?? d.scheduledStart))}
        {fact('Meeting duration', meetingLength(d.durationSeconds))}
        {fact('Business Associate', d.businessAssociate?.name ?? '-')}
        {fact('Service', d.service ?? '-')}
      </dl>
      {d.syncNote && <p className="text-xs text-amber-800" data-testid="notes-note">{d.syncNote}</p>}
      {PARTS.map(p => d[p.key] ? (
        <p key={p.key} className={`text-xs text-slate-700 whitespace-pre-line break-words ${p.key === 'summary' ? 'line-clamp-4' : 'line-clamp-2'}`}><span className="font-semibold">{p.label}: </span>{d[p.key]}</p>
      ) : null)}
      <div className="flex flex-wrap gap-2 pt-1">
        <button type="button" className={act} disabled={!d.source} onClick={onView}><FileText className="w-3.5 h-3.5" aria-hidden="true" /> View notes</button>
        <button type="button" className={act} disabled={!started} onClick={onEdit}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> {d.source ? 'Edit' : 'Add notes'}</button>
        {d.mode === 'ONLINE' && <button type="button" className={act} disabled={!started || syncing} onClick={onSync}><RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" /> {syncing ? 'Checking Google...' : 'Sync again'}</button>}
        {d.documentUrl && <a className={act} href={d.documentUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Original document</a>}
        <button type="button" className={act} onClick={onClient}><User className="w-3.5 h-3.5" aria-hidden="true" /> Client and follow-up</button>
      </div>
    </li>
  );
};

const NotesDialog: React.FC<{ demo: DemoMeeting; startEditing: boolean; onClose: () => void; onSaved: () => void }> = ({ demo, startEditing, onClose, onSaved }) => {
  const uid = useId();
  const [d, setD] = useState<DemoMeetingDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(startEditing);
  const [text, setText] = useState<Record<Part, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const fill = (x: DemoMeetingDetail) => { setD(x); setText({ summary: x.summary ?? '', requirements: x.requirements ?? '', discussion: x.discussion ?? '', actionItems: x.actionItems ?? '', followUp: x.followUp ?? '' }); };
  const load = useCallback(() => { setError(null); demoNotesApi.get(demo.demoId).then(fill, e => setError(errorMessage(e))); }, [demo.demoId]);
  useEffect(load, [load]);

  const save = async (content: Record<Part, string> | null) => {
    setBusy(true); setError(null);
    try {
      fill(await demoNotesApi.save(demo.demoId, content));
      setEditing(false);
      toast.success(content ? 'Your notes were saved.' : 'The original notes are shown again.');
      onSaved();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const restore = async () => {
    if (await confirmAction({ title: 'Go back to the original notes?', description: 'Your own changes are removed. Gemini\'s original notes are shown again.', confirmLabel: 'Use the original' })) await save(null);
  };

  return (
    <Dialog title={`Meeting notes · ${titleOf(demo)}`} description={`${dateTimeText(demo.actualStart ?? demo.scheduledStart)} · ${meetingLength(demo.durationSeconds)}`} onClose={onClose} wide>
      {error && <ErrorBanner message={error} onRetry={d ? undefined : load} />}
      {!d || !text ? (error ? null : <Spinner />) : editing ? (
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); void save(text); }}>
          <p className="text-xs text-slate-500">{d.originalText ? 'You change your own version. Gemini\'s original is kept.' : 'Write what was discussed. Only the summary is required.'}</p>
          {PARTS.map(p => (
            <div key={p.key}>
              <label htmlFor={`${uid}-${p.key}`} className="block text-xs font-semibold text-slate-700 mb-1">{p.label}{p.key === 'summary' && !d.originalText ? ' *' : ''}</label>
              <textarea id={`${uid}-${p.key}`} className={tcInput} rows={p.key === 'summary' ? 5 : 3} maxLength={8000} value={text[p.key]} disabled={busy} onChange={e => setText({ ...text, [p.key]: e.target.value })} />
            </div>
          ))}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={btn.secondary} disabled={busy} onClick={() => { if (d.source) { fill(d); setEditing(false); } else onClose(); }}>Cancel</button>
            <button type="submit" className={btn.primary} disabled={busy || (!d.originalText && !text.summary.trim())}>{busy ? 'Saving...' : 'Save notes'}</button>
          </div>
        </form>
      ) : (
        <div className="space-y-4 text-sm">
          {PARTS.map(p => (
            <section key={p.key}>
              <h3 className="text-xs font-bold text-slate-700 mb-1">{p.label}</h3>
              <p className="whitespace-pre-line break-words text-slate-800">{d[p.key] || <span className="text-slate-400">Nothing noted.</span>}</p>
            </section>
          ))}
          {d.originalText && (
            <details className="rounded-xl border border-slate-200 p-3">
              <summary className="cursor-pointer text-xs font-bold text-slate-700">Gemini&apos;s original notes</summary>
              <p className="mt-2 whitespace-pre-line break-words text-xs text-slate-700" data-testid="original-notes">{d.originalText}</p>
            </details>
          )}
          {d.editedAt && d.edited && <p className="text-[11px] text-slate-500">Changed by {d.editedBy ?? 'the Business Associate'} on {dateTimeText(d.editedAt)}.</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {d.documents.map((x, i) => x.url ? <a key={x.documentId} className={btn.secondary} href={x.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> Google document{d.documents.length > 1 ? ` ${i + 1}` : ''}</a> : null)}
            {d.canEdit && d.edited && d.originalText && <button type="button" className={btn.secondary} disabled={busy} onClick={() => void restore()}>Use the original</button>}
            {d.canEdit && <button type="button" className={btn.primary} onClick={() => setEditing(true)}><Pencil className="w-3.5 h-3.5" aria-hidden="true" /> Edit</button>}
          </div>
        </div>
      )}
    </Dialog>
  );
};
export default MeetingNotesPage;

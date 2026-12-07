import React, { useState } from 'react';
import { Pencil, Plus, Rocket, X } from 'lucide-react';
import { AI_STUDIO_RELEASE_ENVIRONMENTS, type AiStudioProjectReleases, type AiStudioRelease, type AiStudioReleaseEvent } from '../../../shared/contracts';
import { aiStudioReleaseEventSchema, aiStudioReleaseSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../../lib/feedback/feedbackStore';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, CardHead, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import {
  ENVIRONMENT_LABEL, EVENT_BUTTON, RELEASE_STATUS_CLASS, RELEASE_STATUS_LABEL, addableTasks, eventBody, eventEffect, eventNeedsNote, historyLine, isReleases,
  itemsSummary, nextEvents, releaseBody, releaseDraft, releaseStatusText, type ReleaseDraft
} from './releaseText';
import { newRequestId } from './taskFieldsDraft';
import { dateText, dateTimeText, useLoad } from './ui';

/**
 * Phase 6a (20270415001700): a project's releases. Whoever sees the project reads them; the Managing Director, the Department Head and the
 * project's lead create them; the person responsible records their tasks and their deployment; the project's lead or the Managing Director
 * approves (D5). The database decides each of these (`canCreate`, `canEdit`, `canChangeItems`, `canApprove`, `canRecord`). Everything is typed
 * in by people: nothing is read from a deployment system. A task a reader may not open is counted, never named. Before the migration the panel
 * says releases are not switched on.
 */
const ReleaseDialog: React.FC<{ data: AiStudioProjectReleases; release?: AiStudioRelease; onClose: () => void; onSaved: () => void }> = ({ data, release, onClose, onSaved }) => {
  const [d, setD] = useState<ReleaseDraft>(() => releaseDraft(release));
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof ReleaseDraft, v: string) => setD(x => ({ ...x, [k]: v }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = releaseBody(d, release ? { expectedVersion: release.rowVersion } : { projectId: data.projectId, clientRequestId: requestId });
    const parsed = aiStudioReleaseSchema.safeParse(body);
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      if (release) await aiStudioApi.updateRelease(release.id, parsed.data);
      else await aiStudioApi.createRelease(parsed.data);
      toast.success(release ? 'The release is saved.' : 'The release is added.');
      onSaved();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  return (
    <Dialog title={release ? `Edit release ${release.version}` : 'New release'} onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3" data-testid="release-form">
        {release?.status === 'APPROVED' && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">It is approved: a change sends it back for approval.</p>}
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Version" htmlFor="rl-version" required><input id="rl-version" className={fieldCls} maxLength={60} value={d.version} onChange={e => set('version', e.target.value)} autoComplete="off" placeholder="1.4.0" /></Field>
          <Field label="Environment" htmlFor="rl-env" required>
            <select id="rl-env" className={fieldCls} value={d.environment} onChange={e => set('environment', e.target.value)}>
              <option value="">Choose…</option>
              {AI_STUDIO_RELEASE_ENVIRONMENTS.map(x => <option key={x} value={x}>{ENVIRONMENT_LABEL[x]}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Planned date (optional)" htmlFor="rl-date"><input id="rl-date" type="date" className={fieldCls} value={d.plannedDate} onChange={e => set('plannedDate', e.target.value)} /></Field>
          <Field label="Responsible" htmlFor="rl-resp">
            <select id="rl-resp" className={fieldCls} value={d.responsibleId} onChange={e => set('responsibleId', e.target.value)}>
              <option value="">{release ? 'Keep as it is' : 'Me'}</option>
              {data.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Release notes (optional)" htmlFor="rl-notes"><textarea id="rl-notes" className={textareaCls} rows={3} maxLength={4000} value={d.notes} onChange={e => set('notes', e.target.value)} /></Field>
        <Field label="Known limitations (optional)" htmlFor="rl-limits"><textarea id="rl-limits" className={textareaCls} rows={2} maxLength={2000} value={d.knownLimitations} onChange={e => set('knownLimitations', e.target.value)} /></Field>
        <Field label="Rollback reference (optional)" htmlFor="rl-rollback"><input id="rl-rollback" className={fieldCls} maxLength={500} value={d.rollbackReference} onChange={e => set('rollbackReference', e.target.value)} placeholder="The previous deployment to go back to" /></Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save the release'}</button>
        </div>
      </form>
    </Dialog>
  );
};

const EventDialog: React.FC<{ release: AiStudioRelease; event: AiStudioReleaseEvent; onClose: () => void; onSaved: () => void }> = ({ release, event, onClose, onSaved }) => {
  const [d, setD] = useState({ note: '', deployedAt: '', rollbackReference: '' });
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioReleaseEventSchema.safeParse(eventBody(event, d, release.rowVersion, requestId));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the form.'); return; }
    setSaving(true);
    setError('');
    try {
      await aiStudioApi.recordRelease(release.id, parsed.data);
      toast.success(`Release ${release.version}: ${EVENT_BUTTON[event].toLowerCase()}.`);
      onSaved();
    } catch (err) { setError(userMessage(err)); } finally { setSaving(false); }
  };
  const needsNote = eventNeedsNote(event);
  const effect = eventEffect(release, event);
  return (
    <Dialog title={`${EVENT_BUTTON[event]} · release ${release.version}`} onClose={onClose} persistent={saving}>
      <form onSubmit={submit} className="space-y-3" data-testid="release-event-form">
        <p className="text-xs text-slate-500">Recorded by you, as you type it. Nothing is read from a deployment system.</p>
        {effect && <p className="rounded-md border border-blue-200 bg-blue-50 p-2 text-sm text-blue-900" data-testid="release-event-effect">{effect}</p>}
        {event === 'SUCCEEDED' && (
          <Field label="Deployed at (India time; blank: now)" htmlFor="rl-at">
            <input id="rl-at" type="datetime-local" className={fieldCls} value={d.deployedAt} onChange={e => setD(x => ({ ...x, deployedAt: e.target.value }))} />
          </Field>
        )}
        <Field label={needsNote ? 'What happened' : 'Note (optional)'} htmlFor="rl-note" required={needsNote}>
          <textarea id="rl-note" className={textareaCls} rows={3} maxLength={2000} value={d.note} onChange={e => setD(x => ({ ...x, note: e.target.value }))} />
        </Field>
        {event === 'ROLLED_BACK' && (
          <Field label="Rolled back to (optional)" htmlFor="rl-ref">
            <input id="rl-ref" className={fieldCls} maxLength={500} value={d.rollbackReference} onChange={e => setD(x => ({ ...x, rollbackReference: e.target.value }))} />
          </Field>
        )}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : `Record: ${EVENT_BUTTON[event]}`}</button>
        </div>
      </form>
    </Dialog>
  );
};

const ReleaseCard: React.FC<{ data: AiStudioProjectReleases; release: AiStudioRelease; onEdit: () => void; onEvent: (e: AiStudioReleaseEvent) => void; onChanged: () => void }> = ({ data, release: r, onEdit, onEvent, onChanged }) => {
  const [adding, setAdding] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [history, setHistory] = useState(false);
  const addable = addableTasks(data, r);
  const change = async (kind: 'add' | 'remove', taskId: string) => {
    setBusy(true);
    setError('');
    try {
      if (kind === 'add') await aiStudioApi.addReleaseItem(r.id, { taskId, expectedVersion: r.rowVersion });
      else await aiStudioApi.removeReleaseItem(r.id, { taskId, expectedVersion: r.rowVersion });
      setAdding('');
      onChanged();
    } catch (err) { setError(userMessage(err)); } finally { setBusy(false); }
  };
  return (
    <article className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="release" aria-label={`Release ${r.version}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Rocket className="w-4 h-4 text-slate-500" aria-hidden="true" />
        <h4 className="font-bold text-slate-900">{r.version}</h4>
        <span className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">{ENVIRONMENT_LABEL[r.environment]}</span>
        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${RELEASE_STATUS_CLASS[r.status]}`} data-testid="release-status">{RELEASE_STATUS_LABEL[r.status]}</span>
        {r.canEdit && <button type="button" className={`${ghostBtn} ml-auto`} onClick={onEdit} aria-label={`Edit release ${r.version}`}><Pencil className="w-4 h-4" aria-hidden /> Edit</button>}
      </div>
      <p className="text-sm text-slate-700" data-testid="release-next">{releaseStatusText(r)}</p>
      <p className="text-xs text-slate-500">
        {r.responsible ? `Responsible: ${r.responsible.name}` : 'Nobody responsible'}
        {r.plannedDate ? ` · planned ${dateText(r.plannedDate)}` : ''}
        {r.approvedByName ? ` · approved by ${r.approvedByName}` : ''}
        {r.deployedAt ? ` · deployed ${dateTimeText(r.deployedAt)}${r.deployedByName ? ` (recorded by ${r.deployedByName})` : ''}` : ''}
        {r.verifiedAt ? ` · verified ${dateTimeText(r.verifiedAt)}${r.verifiedByName ? ` by ${r.verifiedByName}` : ''}` : ''}
      </p>
      {r.notes && <p className="whitespace-pre-line text-sm text-slate-600">{r.notes}</p>}
      {r.knownLimitations && <p className="text-xs text-slate-600"><span className="font-semibold">Known limitations:</span> {r.knownLimitations}</p>}
      {r.rollbackReference && <p className="text-xs text-slate-600"><span className="font-semibold">Rollback:</span> {r.rollbackReference}</p>}
      <div>
        <p className="text-xs font-semibold text-slate-700" data-testid="release-items-summary">{itemsSummary(r)}</p>
        {r.items.length > 0 && (
          <ul className="mt-1 divide-y divide-slate-100 rounded-lg border border-slate-200">
            {r.items.map(i => (
              <li key={i.taskId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm" data-testid="release-item">
                {i.taskKey && <span className="font-mono text-xs font-semibold text-slate-500">{i.taskKey}</span>}
                <span className="min-w-0 flex-1 text-slate-800">{i.title}</span>
                {r.canChangeItems && (
                  <button type="button" className="rounded p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50" disabled={busy}
                    aria-label={`Remove ${i.taskKey ?? i.title} from the release`} onClick={() => change('remove', i.taskId)}><X className="w-4 h-4" aria-hidden /></button>
                )}
              </li>
            ))}
          </ul>
        )}
        {r.canChangeItems && (addable.length > 0
          ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <label htmlFor={`rl-add-${r.id}`} className="sr-only">Task to add to release {r.version}</label>
              <select id={`rl-add-${r.id}`} className={`${fieldCls} max-w-xs`} value={adding} onChange={e => setAdding(e.target.value)}>
                <option value="">Add a task ready for release…</option>
                {addable.map(c => <option key={c.taskId} value={c.taskId}>{c.taskKey ? `${c.taskKey} · ` : ''}{c.title}</option>)}
              </select>
              <button type="button" className={ghostBtn} disabled={!adding || busy} onClick={() => change('add', adding)}><Plus className="w-4 h-4" aria-hidden /> Add</button>
            </div>
          )
          : <p className="mt-1 text-xs text-slate-500">No other task you can open is ready for release.</p>)}
      </div>
      {error && <ErrorBanner message={error} />}
      {nextEvents(r).length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="release-actions">
          {nextEvents(r).map(e => (
            <button key={e} type="button" className={e === 'APPROVED' || e === 'SUCCEEDED' || e === 'VERIFIED' ? primaryBtn : ghostBtn} onClick={() => onEvent(e)}>{EVENT_BUTTON[e]}</button>
          ))}
        </div>
      )}
      {r.events.length > 0 && (
        <>
          <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" aria-expanded={history} onClick={() => setHistory(h => !h)}>
            {history ? 'Hide the history' : `Show the history (${r.events.length})`}
          </button>
          {history && (
            <ol className="space-y-1 border-l-2 border-slate-200 pl-3" data-testid="release-history">
              {r.events.map((e, n) => (
                <li key={`${e.at}-${n}`} className="text-xs text-slate-600">
                  <span className="font-semibold text-slate-700">{historyLine(e)}</span> · {dateTimeText(e.at)}{e.note ? <span className="block text-slate-500">{e.note}</span> : null}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </article>
  );
};

type Editing = { kind: 'release'; release?: AiStudioRelease } | { kind: 'event'; release: AiStudioRelease; event: AiStudioReleaseEvent };

export const ProjectReleases: React.FC<{ projectId: string; onClose?: () => void }> = ({ projectId, onClose }) => {
  const res = useLoad<AiStudioProjectReleases | null>(() => aiStudioApi.releases(projectId), [projectId]);
  const [editing, setEditing] = useState<Editing | null>(null);
  const data = isReleases(res.data) ? res.data : null;
  const saved = () => { setEditing(null); res.reload(); };
  return (
    <Card label="Releases">
      <CardHead title={data ? `Releases · ${data.projectName}` : 'Releases'}
        hint="Typed in by people: nothing here is read from a deployment system."
        right={(
          <div className="flex flex-wrap gap-2">
            {data?.canCreate && <button type="button" className={ghostBtn} onClick={() => setEditing({ kind: 'release' })}><Plus className="w-4 h-4" aria-hidden /> New release</button>}
            {onClose && <button type="button" className={ghostBtn} onClick={onClose}>Hide the releases</button>}
          </div>
        )} />
      <div className="space-y-3 p-4" data-testid="project-releases">
        {res.error && <ErrorBanner message={res.error} onRetry={res.reload} />}
        {res.loading && !res.data && <Spinner label="Loading the releases…" />}
        {!res.loading && !res.error && !data && <p className="text-sm text-slate-500" data-testid="releases-unavailable">Releases are not switched on yet.</p>}
        {data && data.releases.length === 0 && (
          <p className="text-sm text-slate-500" data-testid="releases-empty">No release yet.{data.canCreate ? ' Add one when tasks are ready for release.' : ''}</p>
        )}
        {data && data.releases.map(r => (
          <ReleaseCard key={r.id} data={data} release={r} onChanged={res.reload}
            onEdit={() => setEditing({ kind: 'release', release: r })} onEvent={e => setEditing({ kind: 'event', release: r, event: e })} />
        ))}
      </div>
      {data && editing?.kind === 'release' && <ReleaseDialog data={data} release={editing.release} onClose={() => setEditing(null)} onSaved={saved} />}
      {editing?.kind === 'event' && <EventDialog release={editing.release} event={editing.event} onClose={() => setEditing(null)} onSaved={saved} />}
    </Card>
  );
};

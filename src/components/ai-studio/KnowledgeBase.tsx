import React, { useEffect, useState } from 'react';
import { BookOpen, ExternalLink, Lightbulb, Plus, Search } from 'lucide-react';
import type { AiStudioKbLink, AiStudioLearning, AiStudioLearningSummary, AiStudioPage, AiStudioProject, AiStudioTaskDetail } from '../../../shared/contracts';
import { AI_STUDIO_KB_CATEGORIES, AI_STUDIO_KB_CATEGORY_LABELS, aiStudioKbLinkSchema, aiStudioLearningSchema } from '../../../shared/validation';
import { aiStudioApi } from '../../lib/api/aiStudio';
import { errorMessage } from '../../lib/api/client';
import { confirmAction, toast } from '../../lib/feedback/feedbackStore';
import { PageTitle } from '../layout/shell';
import { Dialog, ErrorBanner, Field, Spinner } from '../team-member/pipeline/shared';
import { Card, fieldCls, ghostBtn, primaryBtn, textareaCls } from '../tasks/head/headParts';
import {
  countText, emptyKbLink, emptyLearning, kbHref, kbLinkForm, kbLinkPayload, LEARNING_FIELDS, learningForm, learningPayload, offersLearning,
  type KbLinkForm, type LearningForm
} from './knowledgeText';
import { peekPendingAiStudio, usePendingAiStudio } from './aiStudioEvents';
import { newRequestId } from './taskFieldsDraft';
import { dateText, useLoad } from './ui';

/**
 * Phase 10b (20270414002900, plan §26): the knowledge base (links to documents, not copies) and the learnings of AI Studio. Everyone in AI
 * Studio reads it (an entry of a project only the people who see the project) and adds to it; the author changes or removes their own, a
 * Team Lead or the Managing Director any. Every button is the database's answer (canChange) and every change is checked there again.
 */

const smallBtn = 'inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const tabCls = (on: boolean) => `px-3 py-1.5 rounded-lg text-sm font-semibold ${on ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-100'}`;

export const KnowledgeBase: React.FC = () => {
  // (20270414003000) a learning found by the CRM's search opens on the Learnings tab
  const [tab, setTab] = useState<'links' | 'learnings'>(() => (peekPendingAiStudio('kb-learning') ? 'learnings' : 'links'));
  return (
    <div className="space-y-4" data-testid="knowledge-base">
      <PageTitle title="Knowledge Base" subtitle="Links to the documents the team works from, and what was learned on past work." />
      <div className="flex gap-2" role="tablist" aria-label="Knowledge base">
        <button type="button" role="tab" aria-selected={tab === 'links'} className={tabCls(tab === 'links')} onClick={() => setTab('links')}>
          <BookOpen className="inline h-4 w-4 mr-1" aria-hidden="true" />Documents
        </button>
        <button type="button" role="tab" aria-selected={tab === 'learnings'} className={tabCls(tab === 'learnings')} onClick={() => setTab('learnings')}>
          <Lightbulb className="inline h-4 w-4 mr-1" aria-hidden="true" />Learnings
        </button>
      </div>
      {tab === 'links' ? <LinksTab /> : <LearningsTab />}
    </div>
  );
};

/** The projects the reader sees, for the optional project of an entry (loaded once, when a form opens). */
function useProjects() {
  return useLoad<AiStudioProject[]>(() => aiStudioApi.projects(), []);
}

/** A list read a page at a time: "Show more" adds the next page. */
function usePaged<T>(load: (offset: number) => Promise<AiStudioPage<T> | null>, deps: React.DependencyList) {
  const [items, setItems] = useState<T[]>([]);
  const [page, setPage] = useState<AiStudioPage<T> | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const run = (offset: number) => {
    setLoading(true);
    setError('');
    load(offset).then(p => {
      setPage(p);
      setItems(prev => (offset === 0 ? (p?.items ?? []) : [...prev, ...(p?.items ?? [])]));
      setLoading(false);
    }, e => { setError(errorMessage(e)); setLoading(false); });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => run(0), [...deps, nonce]);
  return { items, page, error, loading, more: () => page?.nextOffset != null && run(page.nextOffset), reload: () => setNonce(n => n + 1) };
}

const SearchBar: React.FC<{ label: string; onSearch: (q: string) => void; children?: React.ReactNode }> = ({ label, onSearch, children }) => {
  const [q, setQ] = useState('');
  return (
    <form className="flex flex-wrap items-end gap-2" role="search" onSubmit={e => { e.preventDefault(); onSearch(q.trim()); }}>
      <div className="min-w-0 flex-1">
        <label htmlFor={`kb-q-${label}`} className="sr-only">{label}</label>
        <input id={`kb-q-${label}`} className={fieldCls} maxLength={100} value={q} onChange={e => setQ(e.target.value)} placeholder={label} />
      </div>
      {children}
      <button type="submit" className={ghostBtn}><Search className="h-4 w-4" aria-hidden="true" /> Search</button>
    </form>
  );
};

// ---------------------------------------------------------------------------
// documents
// ---------------------------------------------------------------------------
const LinksTab: React.FC = () => {
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  // (20270414003000) a document found by the CRM's search: that one only (read again from the server, which checks it), until "Show all"
  const found = usePendingAiStudio('kb-link');
  const [only, setOnly] = useState<string | null>(found);
  const list = usePaged<AiStudioKbLink>(offset => aiStudioApi.kbLinks({ q, category, offset, ...(only ? { id: only } : {}) }), [q, category, only]);
  const [editing, setEditing] = useState<AiStudioKbLink | 'new' | null>(null);
  const archive = async (l: AiStudioKbLink) => {
    if (!await confirmAction({ title: `Remove "${l.title}"?`, description: 'It is kept, but no longer listed in the knowledge base.', confirmLabel: 'Remove', variant: 'destructive' })) return;
    try { await aiStudioApi.kbArchive(l.id); toast.success('Link removed'); list.reload(); } catch (e) { toast.error(errorMessage(e)); }
  };
  if (list.page === null) return <p className="text-sm text-slate-500" data-testid="kb-off">The knowledge base is not switched on yet.</p>;
  return (
    <div className="space-y-3" data-testid="kb-links">
      {only && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-sm text-indigo-900" data-testid="kb-found">
          <span>The document you searched for.</span>
          <button type="button" className={smallBtn} onClick={() => setOnly(null)}>Show all documents</button>
        </div>
      )}
      <SearchBar label="Search the documents" onSearch={v => { setOnly(null); setQ(v); }}>
        <div>
          <label htmlFor="kb-category" className="sr-only">Category</label>
          <select id="kb-category" className={fieldCls} value={category} onChange={e => { setOnly(null); setCategory(e.target.value); }}>
            <option value="">Every category</option>
            {AI_STUDIO_KB_CATEGORIES.map(c => <option key={c} value={c}>{AI_STUDIO_KB_CATEGORY_LABELS[c]}</option>)}
          </select>
        </div>
      </SearchBar>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-slate-500" aria-live="polite">{list.page ? countText(list.page.total, 'document', 'documents') : ''}</p>
        <button type="button" className={primaryBtn} onClick={() => setEditing('new')}><Plus className="h-4 w-4" aria-hidden="true" /> Add a link</button>
      </div>
      {list.error && <ErrorBanner message={list.error} onRetry={list.reload} />}
      {list.page && list.items.length === 0 && (
        <p className="text-sm text-slate-500" data-testid="kb-empty">{only ? 'This document is no longer in the knowledge base, or you cannot see it.' : 'No document matches.'}</p>
      )}
      <ul className="space-y-2">
        {list.items.map(l => {
          const href = kbHref(l);
          return (
            <li key={l.id}>
              <Card className="p-3" label={l.title}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    {href
                      ? <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-indigo-700 hover:underline break-words">
                          {l.title} <ExternalLink className="inline h-3 w-3" aria-label="opens in a new tab" />
                        </a>
                      : <span className="font-semibold text-slate-800">{l.title}</span>}
                    <p className="text-xs text-slate-500 break-all">
                      {AI_STUDIO_KB_CATEGORY_LABELS[l.category]}{l.project ? ` · ${l.project}` : ''} · {l.repoPath ?? l.url}
                    </p>
                    {l.description && <p className="text-sm text-slate-600 mt-1">{l.description}</p>}
                  </div>
                  {l.canChange && (
                    <div className="flex gap-1">
                      <button type="button" className={smallBtn} onClick={() => setEditing(l)} aria-label={`Change ${l.title}`}>Change</button>
                      <button type="button" className={smallBtn} onClick={() => void archive(l)} aria-label={`Remove ${l.title}`}>Remove</button>
                    </div>
                  )}
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
      {list.loading && <Spinner label="Loading documents…" />}
      {!list.loading && list.page?.nextOffset != null && <button type="button" className={ghostBtn} onClick={list.more}>Show more</button>}
      {editing && <LinkDialog link={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); list.reload(); }} />}
    </div>
  );
};

const LinkDialog: React.FC<{ link: AiStudioKbLink | null; onClose: () => void; onSaved: () => void }> = ({ link, onClose, onSaved }) => {
  const [f, setF] = useState<KbLinkForm>(() => (link ? kbLinkForm(link) : emptyKbLink()));
  const projects = useProjects();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof KbLinkForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioKbLinkSchema.safeParse(kbLinkPayload(f));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the link.'); return; }
    setSaving(true);
    setError('');
    try {
      if (link) await aiStudioApi.kbChange(link.id, parsed.data); else await aiStudioApi.kbAdd(parsed.data);
      toast.success(link ? 'Link changed' : 'Link added');
      onSaved();
    } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  return (
    <Dialog title={link ? 'Change the link' : 'Add a link'} description="A link to a document, not a copy of it: the document stays where it is." onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" data-testid="kb-link-form">
        <Field label="Title" htmlFor="kb-title" required>
          <input id="kb-title" className={fieldCls} maxLength={200} value={f.title} onChange={set('title')} disabled={saving} />
        </Field>
        <Field label="Category" htmlFor="kb-cat">
          <select id="kb-cat" className={fieldCls} value={f.category} onChange={set('category')} disabled={saving}>
            {AI_STUDIO_KB_CATEGORIES.map(c => <option key={c} value={c}>{AI_STUDIO_KB_CATEGORY_LABELS[c]}</option>)}
          </select>
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-slate-700">Where it is</legend>
          <label className="mr-4 text-sm"><input type="radio" name="kb-target" className="mr-1" checked={f.target === 'path'} onChange={() => setF(x => ({ ...x, target: 'path' }))} />In the repository</label>
          <label className="text-sm"><input type="radio" name="kb-target" className="mr-1" checked={f.target === 'url'} onChange={() => setF(x => ({ ...x, target: 'url' }))} />A web address</label>
          {f.target === 'path'
            ? <Field label="Path from the top of the repository" htmlFor="kb-path">
                <input id="kb-path" className={fieldCls} maxLength={300} value={f.repoPath} onChange={set('repoPath')} disabled={saving} placeholder="docs/engineering/DATABASE_GUIDE.md" />
              </Field>
            : <Field label="Web address" htmlFor="kb-url">
                <input id="kb-url" type="url" className={fieldCls} maxLength={500} value={f.url} onChange={set('url')} disabled={saving} placeholder="https://…" />
              </Field>}
        </fieldset>
        <Field label="Description (optional)" htmlFor="kb-desc">
          <textarea id="kb-desc" className={textareaCls} rows={2} maxLength={1000} value={f.description} onChange={set('description')} disabled={saving} />
        </Field>
        <Field label="Project (optional: only its people see the link)" htmlFor="kb-project">
          <select id="kb-project" className={fieldCls} value={f.projectId} onChange={set('projectId')} disabled={saving || projects.loading}>
            <option value="">Every project</option>
            {(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : link ? 'Save' : 'Add link'}</button>
        </div>
      </form>
    </Dialog>
  );
};

// ---------------------------------------------------------------------------
// learnings
// ---------------------------------------------------------------------------
const LearningsTab: React.FC = () => {
  const [q, setQ] = useState('');
  const list = usePaged<AiStudioLearningSummary>(offset => aiStudioApi.learnings({ q, offset }), [q]);
  // (20270414003000) a learning found by the CRM's search opens at once (its dialog reads it from the server, which checks it)
  const found = usePendingAiStudio('kb-learning');
  const [open, setOpen] = useState<string | null>(found);
  const [writing, setWriting] = useState(false);
  if (list.page === null) return <p className="text-sm text-slate-500" data-testid="kb-off">The knowledge base is not switched on yet.</p>;
  return (
    <div className="space-y-3" data-testid="kb-learnings">
      <SearchBar label="Search the learnings" onSearch={setQ} />
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-slate-500" aria-live="polite">{list.page ? countText(list.page.total, 'learning', 'learnings') : ''}</p>
        <button type="button" className={primaryBtn} onClick={() => setWriting(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Write a learning</button>
      </div>
      {list.error && <ErrorBanner message={list.error} onRetry={list.reload} />}
      {list.page && list.items.length === 0 && <p className="text-sm text-slate-500" data-testid="kb-learnings-empty">No learning yet{q ? ' matches' : ''}.</p>}
      <LearningList items={list.items} onOpen={setOpen} />
      {list.loading && <Spinner label="Loading learnings…" />}
      {!list.loading && list.page?.nextOffset != null && <button type="button" className={ghostBtn} onClick={list.more}>Show more</button>}
      {open && <LearningDialog id={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); list.reload(); }} />}
      {writing && <LearningFormDialog onClose={() => setWriting(false)} onSaved={() => { setWriting(false); list.reload(); }} />}
    </div>
  );
};

const LearningList: React.FC<{ items: AiStudioLearningSummary[]; onOpen: (id: string) => void }> = ({ items, onOpen }) => (
  <ul className="space-y-2">
    {items.map(l => (
      <li key={l.id}>
        <button type="button" className="w-full text-left rounded-2xl border border-slate-200 bg-white p-3 hover:bg-slate-50" onClick={() => onOpen(l.id)}>
          <span className="block font-semibold text-slate-800">{l.title}</span>
          <span className="block text-xs text-slate-500">
            {[l.taskKey ? `${l.taskKey} · ${l.taskTitle ?? ''}` : null, l.project, l.createdBy, dateText(l.createdAt.slice(0, 10))].filter(Boolean).join(' · ')}
          </span>
          <span className="block text-sm text-slate-600 mt-1 line-clamp-2">{l.problem}</span>
        </button>
      </li>
    ))}
  </ul>
);

const LearningDialog: React.FC<{ id: string; onClose: () => void; onChanged: () => void }> = ({ id, onClose, onChanged }) => {
  const load = useLoad<AiStudioLearning>(() => aiStudioApi.learning(id), [id]);
  const [editing, setEditing] = useState(false);
  const l = load.data;
  const archive = async () => {
    if (!l || !await confirmAction({ title: `Remove "${l.title}"?`, description: 'It is kept, but no longer listed.', confirmLabel: 'Remove', variant: 'destructive' })) return;
    try { await aiStudioApi.learningArchive(l.id); toast.success('Learning removed'); onChanged(); } catch (e) { toast.error(errorMessage(e)); }
  };
  if (editing && l) return <LearningFormDialog learning={l} onClose={() => setEditing(false)} onSaved={onChanged} />;
  return (
    <Dialog title={l?.title ?? 'Learning'} onClose={onClose}>
      <div className="space-y-3" data-testid="kb-learning">
        {load.error && <ErrorBanner message={load.error} onRetry={load.reload} />}
        {load.loading && <Spinner label="Loading…" />}
        {l && (
          <>
            <p className="text-xs text-slate-500">
              {[l.taskKey ? `${l.taskKey} · ${l.taskTitle ?? ''}` : null, l.project, l.createdBy, dateText(l.createdAt.slice(0, 10))].filter(Boolean).join(' · ')}
            </p>
            <dl className="space-y-2 text-sm">
              {LEARNING_FIELDS.filter(f => (l[f.key] ?? '').trim()).map(f => (
                <div key={f.key}>
                  <dt className="font-semibold text-slate-700">{f.label}</dt>
                  <dd className="text-slate-600 whitespace-pre-wrap break-words">{l[f.key]}</dd>
                </div>
              ))}
            </dl>
          </>
        )}
        <div className="flex justify-end gap-2">
          {l?.canChange && <button type="button" className={ghostBtn} onClick={() => void archive()}>Remove</button>}
          {l?.canChange && <button type="button" className={ghostBtn} onClick={() => setEditing(true)}>Change</button>}
          <button type="button" className={primaryBtn} onClick={onClose}>Close</button>
        </div>
      </div>
    </Dialog>
  );
};

export const LearningFormDialog: React.FC<{ learning?: AiStudioLearning; task?: AiStudioTaskDetail; onClose: () => void; onSaved: () => void }> = ({ learning, task, onClose, onSaved }) => {
  const [f, setF] = useState<LearningForm>(() => (learning ? learningForm(learning) : emptyLearning(task ?? null)));
  const projects = useProjects();
  // one key per new learning: a double click or a retry after a lost answer writes it once
  const [requestId] = useState(newRequestId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof LearningForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = aiStudioLearningSchema.safeParse(learningPayload(f, learning ? { version: learning.version } : { clientRequestId: requestId }));
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the learning.'); return; }
    setSaving(true);
    setError('');
    try {
      if (learning) await aiStudioApi.learningChange(learning.id, parsed.data); else await aiStudioApi.learningAdd(parsed.data);
      toast.success(learning ? 'Learning changed' : 'Learning saved');
      onSaved();
    } catch (err) { setError(errorMessage(err)); setSaving(false); }
  };
  const onTask = Boolean(f.taskId);
  return (
    <Dialog title={learning ? 'Change the learning' : 'Write a learning'} description="What went wrong or was hard, why, and how it was solved, so the next person does not have to find it again." onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" data-testid="kb-learning-form">
        {task && <p className="text-xs text-slate-500">On {task.taskKey ? `${task.taskKey} · ` : ''}{task.title}</p>}
        <Field label="Title" htmlFor="kl-title" required>
          <input id="kl-title" className={fieldCls} maxLength={200} value={f.title} onChange={set('title')} disabled={saving} />
        </Field>
        {!onTask && (
          <Field label="Project (optional: only its people see the learning)" htmlFor="kl-project">
            <select id="kl-project" className={fieldCls} value={f.projectId} onChange={set('projectId')} disabled={saving || projects.loading}>
              <option value="">Every project</option>
              {(projects.data ?? []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
        {LEARNING_FIELDS.map(x => (
          <Field key={x.key} label={x.required ? x.label : `${x.label} (optional)`} htmlFor={`kl-${x.key}`} required={x.required}>
            <textarea id={`kl-${x.key}`} className={textareaCls} rows={x.required ? 3 : 2} maxLength={4000} value={f[x.key]} onChange={set(x.key)} disabled={saving} />
          </Field>
        ))}
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={ghostBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className={primaryBtn} disabled={saving}>{saving ? 'Saving…' : 'Save learning'}</button>
        </div>
      </form>
    </Dialog>
  );
};

/**
 * In the task window of a done task: its learnings, and (for a Large / Complex task or a bug fix) an offer to write one. Nothing is asked of the
 * server for an open task.
 */
export const TaskLearnings: React.FC<{ task: AiStudioTaskDetail }> = ({ task }) => {
  const done = task.status === 'COMPLETED' || task.devStage === 'DONE';
  const [nonce, setNonce] = useState(0);
  const load = useLoad<AiStudioPage<AiStudioLearningSummary> | null>(
    () => (done ? aiStudioApi.learnings({ taskId: task.id, limit: 10 }) : Promise.resolve(null)), [task.id, done, nonce]);
  const [open, setOpen] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const items = load.data?.items ?? [];
  if (!done || load.data === null || (!items.length && !offersLearning(task))) return null;
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 p-3" data-testid="task-learnings">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-500">Learnings</span>
        <button type="button" className={smallBtn} onClick={() => setWriting(true)}><Lightbulb className="h-3 w-3" aria-hidden="true" /> Write down what was learned</button>
      </div>
      {!items.length && <p className="text-xs text-slate-500">Optional: a few lines on what was hard and how it was solved help the next person.</p>}
      <LearningList items={items} onOpen={setOpen} />
      {open && <LearningDialog id={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); setNonce(n => n + 1); }} />}
      {writing && <LearningFormDialog task={task} onClose={() => setWriting(false)} onSaved={() => { setWriting(false); setNonce(n => n + 1); }} />}
    </div>
  );
};

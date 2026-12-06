import React, { useEffect, useId, useState } from 'react';
import { Copy, ListChecks, Loader2 } from 'lucide-react';
import type { DevBug, DevBugProject } from '../../../shared/contracts';
import {
  DEV_BUG_BUSINESS_IMPACT_LABELS, DEV_BUG_BUSINESS_IMPACTS, DEV_BUG_ENVIRONMENT_LABELS, DEV_ISSUE_PRIORITIES, DEV_TICKET_CATEGORIES,
  DEV_TICKET_CATEGORY_LABELS, bugDuplicateSchema, bugTriageSchema
} from '../../../shared/validation';
import { bugsApi } from '../../lib/api/bugs';
import { BUG_STATUS_LABEL, bugWhen } from './bugUi';

/**
 * Phase 3a (20270412000700): the ticket's details as the reporter gave them, and the lead's triage and "duplicate of" (D10).
 * Shown only when the database sends the details (`reopenCount`); every action is checked again there (the lead only, the version the
 * drawer loaded).
 */

const inputCls = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const btnPrimary = `${btn} bg-indigo-600 text-white hover:bg-indigo-700`;
const btnGhost = `${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`;
const PRIORITY_LABEL: Record<(typeof DEV_ISSUE_PRIORITIES)[number], string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', URGENT: 'Urgent' };

/** has the database run 20270412000700 (it sends the details)? */
export const hasTicketDetails = (b: DevBug) => b.reopenCount !== undefined;

/** The details the reporter gave (only those given); for the team also the triage and the duplicates. */
export const TicketDetailsList: React.FC<{ b: DevBug; team?: boolean }> = ({ b, team = true }) => {
  if (!hasTicketDetails(b)) return null;
  const rows: [string, React.ReactNode][] = [];
  if (b.projectName) rows.push(['Application', b.projectName]);
  if (b.module) rows.push(['Module', b.module]);
  if (b.affectedUrl) rows.push(['Page', <span key="u" className="break-all">{b.affectedUrl}</span>]);
  if (b.environment) rows.push(['Where', DEV_BUG_ENVIRONMENT_LABELS[b.environment]]);
  if (b.businessImpact) rows.push(['Effect on work', DEV_BUG_BUSINESS_IMPACT_LABELS[b.businessImpact]]);
  const system = [b.device, b.browser, b.os].filter(Boolean).join(' · ');
  if (system) rows.push(['Device', system]);
  if (b.reopenCount) rows.push(['Reopened', `${b.reopenCount} ${b.reopenCount === 1 ? 'time' : 'times'}`]);
  if (b.duplicateOf) rows.push(['Duplicate of', `${b.duplicateOf.reference} (${BUG_STATUS_LABEL[b.duplicateOf.status] ?? b.duplicateOf.status})`]);
  if (b.duplicates?.length) rows.push(['Its duplicates', b.duplicates.map(d => d.reference).join(', ')]);
  if (team) rows.push(['Triage', b.triagedAt ? `${b.triagedByName ?? 'The Team Lead'} · ${bugWhen(b.triagedAt)}` : <span key="t" className="font-semibold text-amber-700">Not triaged yet</span>]);
  if (!rows.length && !b.expectedBehaviour && !b.actualBehaviour && !b.extraNotes) return null;
  return (
    <section className="space-y-2" data-testid="ticket-details">
      <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
        {rows.map(([k, v]) => <React.Fragment key={k}><dt className="text-slate-500">{k}</dt><dd>{v}</dd></React.Fragment>)}
      </dl>
      {b.expectedBehaviour && <div><h3 className="text-xs font-bold uppercase text-slate-500 mb-1">Expected</h3><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{b.expectedBehaviour}</p></div>}
      {b.actualBehaviour && <div><h3 className="text-xs font-bold uppercase text-slate-500 mb-1">What happened</h3><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{b.actualBehaviour}</p></div>}
      {b.extraNotes && <div><h3 className="text-xs font-bold uppercase text-slate-500 mb-1">Extra notes</h3><p className="whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{b.extraNotes}</p></div>}
    </section>
  );
};

type Run = (fn: () => Promise<DevBug>, done: string) => Promise<boolean>;

/** The lead's triage: category, priority, application, module, effect on work. */
export const TriagePanel: React.FC<{ b: DevBug; busy: boolean; run: Run }> = ({ b, busy, run }) => {
  const uid = useId();
  const [projects, setProjects] = useState<DevBugProject[] | null>(null);
  const [category, setCategory] = useState<string>(b.category ?? 'BUG');
  const [priority, setPriority] = useState<string>(b.priority ?? 'MEDIUM');
  const [projectId, setProjectId] = useState(b.projectId ?? '');
  const [module, setModule] = useState(b.module ?? '');
  const [impact, setImpact] = useState<string>(b.businessImpact ?? '');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { bugsApi.projects().then(setProjects, () => setProjects([])); }, []);
  // the drawer reloaded the ticket (somebody else's change, or our own save): start from what is stored
  useEffect(() => {
    setCategory(b.category ?? 'BUG'); setPriority(b.priority ?? 'MEDIUM'); setProjectId(b.projectId ?? ''); setModule(b.module ?? ''); setImpact(b.businessImpact ?? '');
  }, [b.version, b.category, b.priority, b.projectId, b.module, b.businessImpact]);
  const save = () => {
    const parsed = bugTriageSchema.safeParse({ category, priority, projectId, module, businessImpact: impact, note, expectedVersion: b.version });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the triage.'); return; }
    setError('');
    void run(() => bugsApi.triage(b.id, parsed.data), b.triagedAt ? 'Triage updated.' : 'Ticket triaged.').then(ok => { if (ok) setNote(''); });
  };
  return (
    <section className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/40 p-3" data-testid="bug-triage">
      <h3 className="text-xs font-bold uppercase text-amber-800 flex items-center gap-1.5"><ListChecks className="w-3.5 h-3.5" aria-hidden /> Triage (Team Lead)</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-cat`}>Category</label>
          <select id={`${uid}-cat`} className={inputCls} value={category} disabled={busy} onChange={e => setCategory(e.target.value)}>
            {DEV_TICKET_CATEGORIES.map(c => <option key={c} value={c}>{DEV_TICKET_CATEGORY_LABELS[c]}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-pri`}>Priority</label>
          <select id={`${uid}-pri`} className={inputCls} value={priority} disabled={busy} onChange={e => setPriority(e.target.value)}>
            {DEV_ISSUE_PRIORITIES.map(p => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-proj`}>Application</label>
          <select id={`${uid}-proj`} className={inputCls} value={projectId} disabled={busy || projects === null} onChange={e => setProjectId(e.target.value)}>
            <option value="">{projects === null ? 'Loading…' : 'Not set'}</option>
            {(projects ?? []).map(p => <option key={p.id} value={p.id}>{p.name}{p.code ? ` (${p.code})` : ''}</option>)}
            {/* an archived project the ticket still names */}
            {b.projectId && projects && !projects.some(p => p.id === b.projectId) ? <option value={b.projectId}>{b.projectName ?? 'Archived application'}</option> : null}
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-mod`}>Module</label>
          <input id={`${uid}-mod`} className={inputCls} value={module} maxLength={120} disabled={busy} onChange={e => setModule(e.target.value)} placeholder="e.g. Invoices" />
        </div>
        <div className="sm:col-span-2">
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-imp`}>Effect on the reporter&apos;s work</label>
          <select id={`${uid}-imp`} className={inputCls} value={impact} disabled={busy} onChange={e => setImpact(e.target.value)}>
            <option value="">Not set</option>
            {DEV_BUG_BUSINESS_IMPACTS.map(i => <option key={i} value={i}>{DEV_BUG_BUSINESS_IMPACT_LABELS[i]}</option>)}
          </select>
        </div>
      </div>
      <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-note`}>Note for the team (optional)</label>
      <input id={`${uid}-note`} className={inputCls} value={note} maxLength={1000} disabled={busy} onChange={e => setNote(e.target.value)} />
      {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
      <button type="button" className={btnPrimary} disabled={busy} onClick={save} data-testid="bug-triage-save">
        {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null} {b.triagedAt ? 'Update the triage' : 'Save the triage'}
      </button>
    </section>
  );
};

/** The lead marks the ticket a duplicate of another one; the reporter reads the original's reference and status. */
export const DuplicatePanel: React.FC<{ b: DevBug; busy: boolean; run: Run }> = ({ b, busy, run }) => {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [original, setOriginal] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  if (b.status === 'CLOSED' || b.status === 'DUPLICATE' || b.duplicates?.length) return null;
  const save = () => {
    const parsed = bugDuplicateSchema.safeParse({ original, note, expectedVersion: b.version });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the reference.'); return; }
    setError('');
    void run(() => bugsApi.markDuplicate(b.id, parsed.data), `Marked as a duplicate. ${b.reporterName} is told.`).then(ok => { if (ok) { setOpen(false); setOriginal(''); setNote(''); } });
  };
  return (
    <section className="space-y-2 rounded-xl border border-slate-200 p-3" data-testid="bug-duplicate">
      {!open ? (
        <button type="button" className={btnGhost} onClick={() => setOpen(true)}><Copy className="w-4 h-4" aria-hidden /> Mark as a duplicate</button>
      ) : (
        <>
          <label className="block text-xs font-bold text-slate-600" htmlFor={`${uid}-orig`}>Duplicate of (reference)</label>
          <input id={`${uid}-orig`} className={inputCls} value={original} onChange={e => setOriginal(e.target.value)} placeholder="BUG-2026-00031" autoFocus />
          <label className="block text-xs font-semibold text-slate-600" htmlFor={`${uid}-note`}>Note for {b.reporterName} (optional)</label>
          <input id={`${uid}-note`} className={inputCls} value={note} maxLength={1000} onChange={e => setNote(e.target.value)} />
          {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
          <div className="flex gap-2">
            <button type="button" className={btnPrimary} disabled={busy} onClick={save} data-testid="bug-duplicate-save">Mark as a duplicate</button>
            <button type="button" className={btnGhost} onClick={() => { setOpen(false); setError(''); }}>Cancel</button>
          </div>
        </>
      )}
    </section>
  );
};

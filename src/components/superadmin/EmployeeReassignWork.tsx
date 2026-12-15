import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { EmployeeReassignWorkCounts, EmployeeReassignWorkImpact, EmployeeReassignWorkResult } from '../../../shared/contracts';
import type { EmployeeReassignWorkInput } from '../../../shared/validation';
import { errorMessage } from '../../lib/api/client';
import { employeeTransferApi } from '../../lib/api/endpoints';
import { ROLE_LABELS } from '../../lib/auth/roleMapping';
import { btn, Dialog, ErrorBanner, Field, inputCls, selectCls, Spinner } from '../team-member/pipeline/shared';

type Kind = keyof EmployeeReassignWorkCounts;
type Choices = Record<Kind, string>;
const NO_CHOICES: Choices = { customersOwned: '', customersAsMember: '', customersAsLead: '', customersAsVerifier: '', openTickets: '' };
const roleLabel = (r: string) => (ROLE_LABELS as Record<string, string>)[r] ?? r;

/** One row per kind of work: what it is, the field of the request that carries the chosen colleague, and what the database requires of that colleague. */
const KINDS: { kind: Kind; field: keyof EmployeeReassignWorkInput; label: string; rule: string }[] = [
  { kind: 'customersOwned', field: 'toOwnerId', label: 'Customers owned', rule: 'The new owner must be in the same team as the customer, so the customer\'s team, department and revenue attribution never change.' },
  { kind: 'customersAsMember', field: 'toMemberId', label: 'Customers as Support Team Member', rule: 'Takes a Support Team Member of the same department.' },
  { kind: 'customersAsLead', field: 'toLeadId', label: 'Customers as Support Team Lead', rule: 'Takes a Support Team Lead of the same department.' },
  { kind: 'customersAsVerifier', field: 'toVerifierId', label: 'Unfinished Meta verifications', rule: 'Takes a colleague who covers verification for the customer.' },
  { kind: 'openTickets', field: 'toTicketAssigneeId', label: 'Open tickets', rule: 'Takes a Support Team Member or Team Lead of the same department.' }
];

/**
 * Super Admin > Company > Employee transfer > "Reassign work" (migration 20270504000200; docs/EMPLOYEE_TRANSFER.md): before a person is transferred, their customers
 * and open tickets move to colleagues. The Super Admin picks one colleague per kind of work; nothing is picked automatically. What that colleague cannot take,
 * and every kind with nobody chosen, goes to the Reassignment Required queue and stays with the person until a manager resolves it. The database checks every rule.
 */
export const ReassignWorkDialog: React.FC<{ employee: { id: string; name: string }; onClose: () => void; onDone: (text: string) => void }> = ({ employee, onClose, onDone }) => {
  const [impact, setImpact] = useState<EmployeeReassignWorkImpact | null>(null);
  const [loadError, setLoadError] = useState('');
  const [choices, setChoices] = useState<Choices>(NO_CHOICES);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<EmployeeReassignWorkResult | null>(null);

  const load = useCallback(async () => {
    setLoadError('');
    try { setImpact(await employeeTransferApi.reassignImpact(employee.id)); } catch (e) { setImpact(null); setLoadError(errorMessage(e)); }
  }, [employee.id]);
  useEffect(() => { void load(); }, [load]);

  const candidates = impact?.candidates ?? [];
  const byId = useMemo(() => new Map(candidates.map(c => [c.id, c])), [candidates]);
  const held = impact ? KINDS.filter(k => impact.counts[k.kind] > 0) : [];
  // any change to the choices makes an earlier confirmation stale: the summary has to be looked at again
  const choose = (kind: Kind, v: string) => { setChoices(c => ({ ...c, [kind]: v })); setConfirmed(false); setError(''); };
  const reasonOk = reason.trim().length >= 3 && reason.trim().length <= 500;
  const sentToColleague = held.filter(k => choices[k.kind]);
  const sentToQueue = held.filter(k => !choices[k.kind]);

  const save = async () => {
    if (!impact || busy) return;
    setBusy(true); setError('');
    try {
      const body: Record<string, unknown> = { reason: reason.trim(), confirm: true };
      for (const k of held) if (choices[k.kind]) body[k.field] = choices[k.kind];
      const r = await employeeTransferApi.reassignWork(employee.id, body as unknown as EmployeeReassignWorkInput);
      setResult(r); setChoices(NO_CHOICES); setConfirmed(false); setReason('');
      const moved = r.moved.owner + r.moved.member + r.moved.lead + r.moved.verifier + r.moved.tickets;
      onDone(`${employee.name}: ${moved} item${moved === 1 ? '' : 's'} reassigned${r.queued ? `, ${r.queued} waiting in the Reassignment Required queue` : ''}.`);
      await load();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <Dialog title={`Reassign work of ${employee.name}`} description="Customers and open tickets never move with the person. Choose who takes them first; then the person can be transferred." onClose={onClose} size="xl">
      <div className="space-y-4" data-testid="rw-dialog">
        {loadError && (
          <div className="space-y-1">
            <ErrorBanner message={loadError} onRetry={() => void load()} />
            <p className="text-[11px] text-slate-500">If this keeps failing, the database migration 20270504000200_employee_reassign_work.sql may not have been run yet.</p>
          </div>
        )}
        {!impact && !loadError && <Spinner />}
        {result && (
          <div role="status" data-testid="rw-result" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
            <p className="font-semibold">Done.</p>
            <ul className="list-disc pl-5">
              <li>{result.moved.owner} customer{result.moved.owner === 1 ? '' : 's'} given a new owner</li>
              <li>{result.moved.member} as Support Team Member, {result.moved.lead} as Support Team Lead, {result.moved.verifier} verification{result.moved.verifier === 1 ? '' : 's'}</li>
              <li>{result.moved.tickets} open ticket{result.moved.tickets === 1 ? '' : 's'} assigned</li>
              {result.queued > 0 && <li data-testid="rw-queued"><strong>{result.queued}</strong> waiting in the Reassignment Required queue: they stay with {employee.name} until a manager resolves them</li>}
            </ul>
            <p data-testid="rw-still">{result.stillBlocks ? `${employee.name} still holds work, so a transfer stays blocked until it is reassigned.` : `${employee.name} holds no customers or open tickets any more: the transfer can go ahead.`}</p>
          </div>
        )}
        {impact && !impact.canReassign && <p role="status" data-testid="rw-inactive" className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">Only an active employee's work is reassigned here.</p>}
        {impact && impact.canReassign && held.length === 0 && (
          <p role="status" data-testid="rw-empty" className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">
            {employee.name} holds no customers or open tickets{impact.waitingInQueue > 0 ? '' : ': there is nothing to reassign.'}
          </p>
        )}
        {impact && impact.waitingInQueue > 0 && (
          <p data-testid="rw-waiting" className="rounded-xl bg-orange-50 border border-orange-200 px-3 py-2 text-xs text-orange-800">
            {impact.waitingInQueue} item{impact.waitingInQueue === 1 ? ' is' : 's are'} of this person already waiting in the Reassignment Required queue. A manager resolves them there.
          </p>
        )}
        {impact && impact.canReassign && held.length > 0 && (
          <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save(); }} data-testid="rw-form">
            {candidates.length === 0 && <p data-testid="rw-no-candidates" className="text-xs text-orange-700">No active colleague is available to take this work: everything below goes to the Reassignment Required queue.</p>}
            <ul className="space-y-3">
              {held.map(k => {
                const items = impact.items[k.kind] ?? [];
                const count = impact.counts[k.kind];
                const id = `rw-${k.kind}`;
                return (
                  <li key={k.kind} className="rounded-xl border border-slate-200 p-3 space-y-2" data-testid={`rw-kind-${k.kind}`}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-800">{k.label}</p>
                      <span className="text-xs text-slate-600" data-testid={`rw-count-${k.kind}`}>{count}</span>
                    </div>
                    <p className="text-[11px] text-slate-500">{k.rule}</p>
                    <Field label={`New person for: ${k.label}`} htmlFor={id}>
                      <select id={id} className={`${selectCls} w-full`} value={choices[k.kind]} onChange={e => choose(k.kind, e.target.value)} disabled={busy || candidates.length === 0}>
                        <option value="">Nobody: send to the Reassignment Required queue</option>
                        {candidates.map(c => <option key={c.id} value={c.id}>{c.name} · {roleLabel(c.role)}</option>)}
                      </select>
                    </Field>
                    <details className="text-xs text-slate-600">
                      <summary className="cursor-pointer font-medium text-indigo-700">Show the {items.length < count ? `first ${items.length} of ${count}` : count}</summary>
                      <ul className="mt-1 list-disc pl-5 space-y-0.5 break-words">{items.map(i => <li key={i.id}>{i.label}</li>)}</ul>
                    </details>
                  </li>
                );
              })}
            </ul>

            <section className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 space-y-1" aria-label="Summary" data-testid="rw-summary">
              <p className="font-semibold">Before you confirm</p>
              <ul className="list-disc pl-5">
                {sentToColleague.map(k => <li key={k.kind}>{impact.counts[k.kind]} {k.label.toLowerCase()} → <strong>{byId.get(choices[k.kind])?.name ?? ''}</strong> (anything they cannot take goes to the queue)</li>)}
                {sentToQueue.map(k => <li key={k.kind}>{impact.counts[k.kind]} {k.label.toLowerCase()} → the Reassignment Required queue (stays with {employee.name} for now)</li>)}
              </ul>
              <p className="text-slate-600">The customer's team, department, revenue attribution and payment records do not change. Nothing is picked for you.</p>
            </section>

            <Field label="Reason" required htmlFor="rw-reason">
              <textarea id="rw-reason" className={inputCls} rows={2} maxLength={500} value={reason} onChange={e => { setReason(e.target.value); setConfirmed(false); setError(''); }} disabled={busy} />
            </Field>
            <label className="flex items-start gap-2 text-xs text-slate-800">
              <input type="checkbox" className="mt-0.5" checked={confirmed} disabled={!reasonOk || busy} onChange={e => setConfirmed(e.target.checked)} />
              <span>I have checked this summary and confirm the reassignment of the work of <strong>{employee.name}</strong>.</span>
            </label>
            {error && <ErrorBanner message={error} />}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={btn.primary} disabled={busy || !confirmed || !reasonOk}>{busy ? 'Reassigning…' : 'Reassign work'}</button>
              {!reasonOk && <span className="self-center text-[11px] text-slate-500">Write the reason to continue.</span>}
            </div>
          </form>
        )}
        <div className="flex justify-end"><button type="button" className={btn.secondary} onClick={onClose}>Close</button></div>
      </div>
    </Dialog>
  );
};

import React, { useEffect, useState } from 'react';
import { UserCog } from 'lucide-react';
import { DEMO_WORKFLOW_LABEL, type BaAssignee, type BaHeldHandover, type DemoWorkflowStatus } from '../../../shared/contracts';
import { businessAssociateApi } from '../../lib/api/endpoints';
import { fmtWhen } from '../../lib/support';
import { userMessage } from '../../lib/feedback/errors';
import { toast } from '../feedback/AppFeedback';
import { inputClass, Modal } from '../support-member/SupportParts';

/**
 * Hand-overs held by Sales Executives (migration 20270410000100). Only Business Associates receive new Telecaller hand-overs; a Sales
 * Executive keeps the ones they already had until a manager moves them. This panel lists those (the database decides whose: the Super
 * Admin all, a Department Head their department, a Team Lead their team) with a Reassign button each. It shows nothing when there is
 * nothing to move, and nothing when the server cannot answer (for example before the migration is run), so it never gets in the way.
 */
export const HeldHandoversPanel: React.FC<{ teamLead?: boolean }> = ({ teamLead = false }) => {
  const [rows, setRows] = useState<BaHeldHandover[] | null>(null);
  const [moving, setMoving] = useState<BaHeldHandover | null>(null);

  useEffect(() => {
    let live = true;
    businessAssociateApi.heldBySalesExecutives().then(r => { if (live) setRows(r); }, () => { if (live) setRows([]); });
    return () => { live = false; };
  }, []);

  if (!rows?.length) return null;
  const headingId = 'held-handovers-heading';
  return (
    <section aria-labelledby={headingId} className="mb-5 rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
      <h2 id={headingId} className="text-sm font-bold text-slate-900">Hand-overs held by Sales Executives ({rows.length})</h2>
      <p className="mt-1 text-xs text-slate-600">Only Business Associates give demos now. Move each of these to a Business Associate.</p>
      <ul className="mt-3 divide-y divide-amber-100">
        {rows.map(r => (
          <li key={r.contactId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900 break-words">{r.leadName}{r.company ? <span className="font-normal text-slate-500"> · {r.company}</span> : null}</p>
              <p className="text-xs text-slate-600">
                Held by {r.holderName}
                {r.demoStatus ? ` · ${DEMO_WORKFLOW_LABEL[r.demoStatus as DemoWorkflowStatus] ?? r.demoStatus}` : ''}
                {r.nextDemoAt ? ` · next demo ${fmtWhen(r.nextDemoAt)}` : ''}
              </p>
            </div>
            <button type="button" onClick={() => setMoving(r)} aria-label={`Reassign ${r.leadName}`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50">
              <UserCog className="h-4 w-4" aria-hidden="true" /> Reassign
            </button>
          </li>
        ))}
      </ul>
      {moving && (
        <ReassignHeldDialog row={moving} teamLead={teamLead} onClose={() => setMoving(null)}
          onMoved={() => { setRows(prev => (prev ?? []).filter(x => x.contactId !== moving.contactId)); setMoving(null); }} />
      )}
    </section>
  );
};

const ReassignHeldDialog: React.FC<{ row: BaHeldHandover; teamLead: boolean; onClose: () => void; onMoved: () => void }> = ({ row, teamLead, onClose, onMoved }) => {
  const [people, setPeople] = useState<BaAssignee[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [to, setTo] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    businessAssociateApi.assignees().then(setPeople, e => setLoadError(userMessage(e, 'The Business Associates could not be loaded.')));
  }, []);

  const move = async () => {
    if (!to) { setError('Choose a Business Associate.'); return; }
    setBusy(true);
    setError(null);
    try {
      await businessAssociateApi.reassign(row.contactId, to, reason.trim() || undefined);
      toast.success(`Moved to ${people?.find(p => p.id === to)?.name ?? 'the Business Associate'}.`);
      onMoved();
    } catch (e) {
      setError(userMessage(e, 'The hand-over could not be moved. Please try again.'));
      setBusy(false);
    }
  };

  return (
    <Modal title={`Move ${row.leadName}`} onClose={() => !busy && onClose()}>
      <div className="space-y-4">
        <p className="text-sm text-slate-700">Held by {row.holderName}. The Business Associate you choose gets the contact, its history and any upcoming demo.</p>
        {loadError && <p role="alert" className="text-sm text-red-700">{loadError}</p>}
        {!people && !loadError && <p role="status" className="text-sm text-slate-500">Loading…</p>}
        {people && !people.length && (
          <p className="text-sm text-slate-700">
            {teamLead ? 'Your team has no Business Associate. Ask the Department Head to move this hand-over.' : 'Your department has no Business Associate yet. Add one first.'}
          </p>
        )}
        {people && people.length > 0 && (
          <>
            <label className="block text-xs font-semibold text-slate-700">
              Business Associate
              <select className={`${inputClass} mt-1`} value={to} onChange={e => setTo(e.target.value)}>
                <option value="">Choose…</option>
                {people.map(p => <option key={p.id} value={p.id}>{p.name} · {p.openContacts} open</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-slate-700">
              Reason (optional)
              <input className={`${inputClass} mt-1`} value={reason} maxLength={500} onChange={e => setReason(e.target.value)} />
            </label>
            {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} disabled={busy} className="min-h-[44px] rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700">Cancel</button>
              <button type="button" onClick={move} disabled={busy} className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-60">
                {busy ? 'Moving…' : 'Move'}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};

import React, { useState } from 'react';
import { errorMessage } from '../../../lib/api/client';
import { PaymentProofPanel } from '../../payments/PaymentProofPanel';
import { blockDecimals, btn, Dialog, ErrorBanner, Field, inputCls } from './shared';

/**
 * "Send to Accounts" (SALES-004 / 005 / 011): the agreed amount, a note and the PROOF of the payment (mandatory: the button stays on the screen but
 * refuses without it, and the database refuses again). Used from a lead that is Ready to buy and from a Potential customer with a recorded payment.
 */
export const SendToAccountsDialog: React.FC<{
  customerId: string;
  leadName: string;
  defaultAmount: number | null;
  hasServices: boolean;
  onClose: () => void;
  onConfirm: (amount: number, note: string | null) => Promise<boolean>;
}> = ({ customerId, leadName, defaultAmount, hasServices, onClose, onConfirm }) => {
  const [amount, setAmount] = useState(defaultAmount ? String(defaultAmount) : '');
  const [note, setNote] = useState('');
  const [proofs, setProofs] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(amount);
    if (!hasServices) return setError('Select at least one service first.');
    if (!(n > 0)) return setError('Enter the agreed amount.');
    if (!Number.isInteger(n)) return setError('Enter whole rupees only (no paise), e.g. 15000.');
    if (!proofs) return setError('Upload the screenshot or proof of the payment before sending to Accounts.');
    setBusy(true);
    setError(null);
    try {
      if (!(await onConfirm(n, note.trim() || null))) setBusy(false);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <Dialog title="Send to Accounts" description={`${leadName} goes to Accounts with the proof of the payment. When Accounts confirms the payment the customer moves to Customer onboarding by itself; if something is wrong Accounts sends it back here with the reason.`} onClose={() => !busy && onClose()}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label="Agreed amount (₹)" required htmlFor="accounts-amount">
          <input id="accounts-amount" type="number" min={1} step={1} inputMode="numeric" className={inputCls} value={amount} onChange={e => setAmount(e.target.value)} onKeyDown={blockDecimals} />
        </Field>
        <PaymentProofPanel customerId={customerId} canAdd onlyOpen onChange={list => setProofs(list.length)} title="Payment proof (required)" />
        <Field label="Note for Accounts (optional)" htmlFor="accounts-note">
          <textarea id="accounts-note" rows={2} maxLength={1000} className={inputCls} value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Customer will pay half today by UPI" />
        </Field>
        {error && <ErrorBanner message={error} />}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" className={btn.secondary} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={btn.green} disabled={busy}>
            {busy ? 'Sending…' : 'Send to Accounts'}
          </button>
        </div>
      </form>
    </Dialog>
  );
};

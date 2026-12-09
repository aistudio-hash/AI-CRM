import React, { useEffect, useState } from 'react';
import type { OtherHistoryEntry, OtherKind } from '../../../../shared/contracts';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { userMessage } from '../../../lib/feedback/errors';
import { ErrorBanner, Loading } from '../../support-member/SupportParts';
import { money } from '../finance/FinanceBits';
import { methodLabel } from './deskShared';

export const stamp = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '-';

const FIELD_LABEL: Record<string, string> = {
  title: 'Title',
  department: 'Department',
  otherName: 'Other income name',
  division: 'Sales / Support',
  customerName: 'Customer',
  clientName: 'Payer',
  party: 'Received from / Paid to',
  category: 'Category',
  amount: 'Amount',
  date: 'Date',
  paymentMethod: 'Payment mode',
  description: 'Description',
  reference: 'Reference',
  document: 'Document'
};
const show = (k: string, v: unknown) =>
  v == null || v === ''
    ? '-'
    : k === 'amount'
      ? money(Number(v))
      : k === 'paymentMethod'
        ? methodLabel(String(v))
        : k === 'division'
          ? String(v) === 'SALES' ? 'Sales' : 'Support'
          : k === 'document'
            ? (v as { name?: string }).name ?? '-'
            : String(v);
const ACTION_LABEL: Record<string, string> = {
  OTHER_INCOME_EDITED: 'Edited',
  OTHER_EXPENSE_EDITED: 'Edited',
  MANUAL_INCOME_ADDED: 'Added',
  MANUAL_INCOME_DETAILS: 'Details recorded',
  MANUAL_INCOME_EDITED: 'Edited',
  MANUAL_INCOME_VOIDED: 'Removed',
  EXPENSE_ADDED: 'Added',
  EXPENSE_EDITED: 'Edited',
  EXPENSE_OTHER_SET: 'Booked to Other',
  EXPENSE_DELETED: 'Deleted'
};

/**
 * The audit history of one manual income entry or Other expense (20270422000100, 20270423000100): who changed what and when, with each
 * changed field's value before and after. Read from the audit log by the database, which checks the accountant.
 */
export const TransactionHistory: React.FC<{ kind: OtherKind; id: string; version?: number; testId?: string }> = ({ kind, id, version = 0, testId = 'other-history' }) => {
  const [rows, setRows] = useState<OtherHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    accountsDeskApi.otherHistory(kind, id).then(setRows, e => setError(userMessage(e)));
  }, [kind, id, version]);
  if (error) return <ErrorBanner message={error} />;
  if (!rows) return <Loading label="Loading history..." />;
  if (rows.length === 0) return <p className="text-xs text-slate-500">No changes recorded.</p>;
  return (
    <ol className="space-y-2" data-testid={testId}>
      {rows.map((h, i) => {
        const changed = h.before && h.after ? Object.keys(FIELD_LABEL).filter(k => k in (h.after ?? {}) && JSON.stringify(h.before?.[k] ?? null) !== JSON.stringify(h.after?.[k] ?? null)) : [];
        return (
          <li key={i} className="text-xs text-slate-700 border-l-2 border-violet-200 pl-2">
            <span className="font-semibold">{ACTION_LABEL[h.action] ?? h.action.replace(/_/g, ' ').toLowerCase()}</span> by {h.by ?? 'someone'} on {stamp(h.at)}
            {changed.length > 0 && (
              <ul className="mt-0.5 text-slate-500">
                {changed.map(k => (
                  <li key={k}>
                    {FIELD_LABEL[k]}: {show(k, h.before?.[k])} → <span className="text-slate-800">{show(k, h.after?.[k])}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
};

import { useEffect, useState } from 'react';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import type { ManualIncomeInput } from '../../../../shared/validation';

/**
 * Whether the signed-in accountant has the Accounts desk (20270323000100). The database decides; while it is asked, and when the
 * answer fails, the desk sections stay hidden (every desk call is also refused by the database for anyone else).
 */
export function useAccountsDesk(): boolean {
  const [desk, setDesk] = useState(false);
  useEffect(() => {
    let live = true;
    accountsDeskApi.me().then(r => live && setDesk(r.desk), () => live && setDesk(false));
    return () => {
      live = false;
    };
  }, []);
  return desk;
}

export const newRequestId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });

export const useDebounced = <T,>(value: T, ms = 300): T => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};

export const primaryBtn =
  'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';
export const secondaryBtn =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50';

/** The payment modes of manual income and Other transactions (the database accepts exactly these). */
export const PAYMENT_METHODS: { value: ManualIncomeInput['paymentMethod']; label: string }[] = [
  { value: 'BANK_TRANSFER', label: 'Bank transfer' }, { value: 'UPI', label: 'UPI' }, { value: 'CASH', label: 'Cash' },
  { value: 'CHEQUE', label: 'Cheque' }, { value: 'CARD', label: 'Card' }, { value: 'OTHER', label: 'Other' }
];
export const methodLabel = (m?: string | null) => PAYMENT_METHODS.find(x => x.value === m)?.label ?? m ?? '';

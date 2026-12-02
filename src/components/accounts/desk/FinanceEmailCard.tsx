import React, { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import type { FinanceEmailAddresses } from '../../../../shared/contracts';
import { accountsDeskApi } from '../../../lib/api/endpoints';
import { Badge } from '../../payments/PaymentBits';
import { ErrorBanner, Loading } from '../../support-member/SupportParts';
import { userMessage } from '../../../lib/feedback/errors';

/** The finance e-mail address, shown only inside the Finance e-mails section of the authorised accountant (never on the dashboard). */
export const FinanceEmailCard: React.FC = () => {
  const [data, setData] = useState<FinanceEmailAddresses | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    accountsDeskApi.financeEmail().then(
      r => {
        setData(r);
        setError(null);
      },
      e => setError(userMessage(e))
    );
  useEffect(() => {
    void load();
  }, []);

  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;
  if (!data) return <Loading label="Loading the finance e-mail address..." />;
  const same = data.financeFrom.toLowerCase() === data.invoicesFrom.toLowerCase();
  return (
    <section className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col sm:flex-row sm:items-center gap-4" aria-label="Finance e-mail address" data-testid="finance-email-card">
      <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
        <Mail className="w-5 h-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-[11px] font-bold font-mono tracking-wider text-slate-500 uppercase">Finance e-mail</div>
        <a href={`mailto:${data.financeFrom}`} className="block text-lg font-bold text-slate-900 break-all hover:text-blue-700" data-testid="finance-email-address">
          {data.financeFrom}
        </a>
        <p className="text-xs text-slate-500">
          Payment and expense e-mails to Department Heads go out from this address{data.financeFromName ? ` as "${data.financeFromName}"` : ''}.
          {same ? ' Invoices to clients use the same address.' : <> Invoices and payment e-mails to clients go out from <strong className="text-slate-700 break-all">{data.invoicesFrom}</strong>.</>}
          {data.replyTo && data.replyTo.toLowerCase() !== data.financeFrom.toLowerCase() ? ` Replies go to ${data.replyTo}.` : ''}
        </p>
      </div>
      <Badge tone={data.live ? 'green' : 'amber'}>{data.live ? 'Sending' : 'Not sending (test mode)'}</Badge>
    </section>
  );
};

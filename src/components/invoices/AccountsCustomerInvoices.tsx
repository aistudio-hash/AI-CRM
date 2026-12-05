import React, { useState } from 'react';
import { FilePlus2, UploadCloud } from 'lucide-react';
import { btn } from '../team-member/pipeline/shared';
import { InvoiceBuilder } from './InvoiceBuilder';
import { PaymentsInvoiceDialog } from './PaymentsInvoiceDialog';
import { UploadInvoiceDialog } from './invoiceFiles';
import { CustomerInvoices } from './invoiceShared';

/**
 * Accounts: the invoices of one customer, inside the customer pop-up where the accountant already
 * works on payments. "Upload Invoice PDF" has the customer preset; the list opens each invoice to
 * preview, download or (Accounts only) replace its PDF.
 */
export const AccountsCustomerInvoices: React.FC<{ customerId: string; customerLabel: string; canUpload?: boolean; /** Called after an invoice changed (made, cancelled ...), so the payments list beside it can refresh. */ onChanged?: () => void }> = ({ customerId, customerLabel, canUpload = true, onChanged }) => {
  const [uploading, setUploading] = useState(false);
  const [building, setBuilding] = useState(false);
  const [fromPayments, setFromPayments] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  return (
    <section aria-labelledby={`cust-inv-${customerId}`} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`cust-inv-${customerId}`} className="text-xs font-bold text-slate-800">
          Invoices
        </h3>
        {canUpload && (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} onClick={() => setFromPayments(true)}>
              <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" /> Create Invoice
            </button>
            <button type="button" className={btn.secondary} onClick={() => setBuilding(true)} title="An approved add-on or an additional invoice (not for payments)">
              <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" /> Add-on / additional invoice
            </button>
            <button type="button" className={btn.secondary} onClick={() => setUploading(true)}>
              <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" /> Upload Invoice PDF
            </button>
          </div>
        )}
      </div>
      {notice && (
        <p role="status" className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
          {notice}
        </p>
      )}
      <CustomerInvoices customerId={customerId} compact canManage key={reload} onInvoiceChanged={onChanged} />
      {fromPayments && (
        <PaymentsInvoiceDialog
          customerId={customerId}
          customerLabel={customerLabel}
          onClose={() => setFromPayments(false)}
          onDone={r => {
            setFromPayments(false);
            setNotice(`Invoice ${r.number ?? ''} was ${r.status === 'EXISTS' ? 'already made' : 'created'} for the selected payments. Open it from the list to see the PDF and e-mail status.`);
            window.dispatchEvent(new CustomEvent('crm:pipeline-changed'));
            setReload(n => n + 1);
            onChanged?.();
          }}
        />
      )}
      {building && (
        <InvoiceBuilder
          purposes={['ADDITIONAL']}
          customer={{ id: customerId, label: customerLabel }}
          onClose={() => setBuilding(false)}
          onDone={r => {
            setBuilding(false);
            setNotice(`Invoice ${r.invoice.number} was saved. Open it from the list to see the PDF and e-mail status.`);
            window.dispatchEvent(new CustomEvent('crm:pipeline-changed'));
            setReload(n => n + 1);
            onChanged?.();
          }}
        />
      )}
      {uploading && (
        <UploadInvoiceDialog
          customer={{ id: customerId, label: customerLabel }}
          onClose={() => setUploading(false)}
          onUploaded={inv => {
            setUploading(false);
            setNotice(`Invoice ${inv.number} was uploaded. Everyone who may see this customer can now open it.`);
            window.dispatchEvent(new CustomEvent('crm:pipeline-changed'));
            setReload(n => n + 1);
          }}
        />
      )}
    </section>
  );
};

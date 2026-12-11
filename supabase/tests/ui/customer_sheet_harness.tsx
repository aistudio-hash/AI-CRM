import React from 'react';
import { createRoot } from 'react-dom/client';
import { ExistingCustomerImport, Preview, type Step } from '../../../src/components/support/ExistingCustomerImport';
import { SheetSyncPanel } from '../../../src/components/support/SheetSyncPanel';
import { CustomerForm, emptyCustomerInput } from '../../../src/components/support-member/CustomerForm';
import './withAppFeedback';

/**
 * One customer sheet (design 2026-12-10, 5.2) and a Support-side Department Head as Relationship Manager (5.3): the Import Customers page offers
 * only the Add Customer template, the preview of an old-format file says so, the Google Sheet sync page names the one sheet, and the Add Customer
 * form offers a Support-side head themselves. The CRM API answers "not found" (each screen shows its empty state); the profile is window.__profile.
 */
const w = window as any;
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes('/api/v1/') && !url.includes('/rest/v1/')) return realFetch(input, init);
  return new Response(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Not found.' } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
};
const step = (format: 'tabs' | 'one-sheet' | 'customer-rows'): Extract<Step, { kind: 'checked' }> => ({
  kind: 'checked', file: `${format}.xlsx`,
  parsed: { data: { customers: [{ row: 3, mobile: '9311700099', name: 'Probe', businessName: 'Probe Co' }] }, counts: { customers: 1 } as never, missing: [], ignored: [], format, problems: [], warnings: [] } as never,
  result: { committed: false, errors: [], summary: { added: 1, updated: 0, services: 0, usage: 0, campaigns: 0, logins: 0 }, logins: [] }
});
w.submitted = null;
let root: ReturnType<typeof createRoot> | null = null;
w.mount = (which: 'import' | 'old' | 'new' | 'sync' | 'form') => {
  root?.unmount();
  root = createRoot(document.getElementById('root')!);
  root.render(<div className="p-4 max-w-5xl">{
    which === 'import' ? <ExistingCustomerImport />
    : which === 'old' ? <Preview step={step('one-sheet')} saving={false} onSave={() => undefined} onReset={() => undefined} />
    : which === 'new' ? <Preview step={step('customer-rows')} saving={false} onSave={() => undefined} onReset={() => undefined} />
    : which === 'sync' ? <SheetSyncPanel />
    : <CustomerForm initial={emptyCustomerInput()} people={[]} submitLabel="Save customer" onCancel={() => undefined} onSubmit={async i => { w.submitted = i; }} />
  }</div>);
};

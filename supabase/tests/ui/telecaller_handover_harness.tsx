import React from 'react';
import { createRoot } from 'react-dom/client';
import type { TelecallerLead } from '../../../shared/contracts';
import { ConvertLead } from '../../../src/components/telecaller/ConvertLead';
import { LeadDialog, LeadsPage, telecallerLeadsApi } from '../../../src/components/telecaller/LeadsPage';
import { RequestDemo } from '../../../src/components/telecaller/RequestDemo';

const lead = (over: Partial<TelecallerLead> = {}): TelecallerLead => ({
  id: 'lead-1', name: 'Gupta', company: 'Gupta Sweets', phone: '9811000001', email: null, address: null, leadSource: 'Cold call', leadTemperature: 'HOT',
  callStatus: 'INTERESTED', followUpDate: null, notes: null, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z', services: ['AI_QR'], serviceNames: 'AI QR', converted: null, ...over
});
(window as any).mount = (which: 'add' | 'edit-old' | 'convert' | 'converted' | 'list') => createRoot(document.getElementById('root')!).render(
  <div className="px-4 py-5">
    {which === 'add' && <LeadDialog api={telecallerLeadsApi} onClose={() => undefined} onSaved={() => ((window as any).saved = true)} />}
    {/* a lead read before 20270424000100 runs: no city or type of business in the answer */}
    {which === 'edit-old' && <LeadDialog api={telecallerLeadsApi} lead={lead()} onClose={() => undefined} onSaved={() => ((window as any).saved = true)} />}
    {which === 'convert' && <ConvertLead lead={lead()} onDone={() => ((window as any).done = true)} />}
    {/* the Leads page at phone width with the dashboard's row actions (Book demo is left out: it needs the demo pipeline) */}
    {which === 'list' && <LeadsPage renderRowAction={(l, reload) => <span className="inline-flex flex-wrap items-center gap-1.5"><RequestDemo lead={l} onDone={reload} /><ConvertLead lead={l} onDone={reload} /></span>} />}
    {which === 'converted' && <ConvertLead lead={lead({ converted: { contactId: 'c-1', convertedAt: '2026-12-01T10:00:00Z', businessAssociate: 'Bina BA' } })} onDone={() => undefined} />}
  </div>
);

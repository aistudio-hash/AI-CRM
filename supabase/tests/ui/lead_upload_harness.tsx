import React from 'react';
import { createRoot } from 'react-dom/client';
import { LeadsView } from '../../../src/components/team-member/pipeline/LeadsView';
import { LeadsPage } from '../../../src/components/telecaller/LeadsPage';
import './withAppFeedback';

/**
 * The real Lead sections (the shared Pipeline Leads list and the Telecaller Leads page) with the CRM API answered in the page, so the browser test
 * can check the two buttons, the upload window and exactly what is sent. window.__calls records every request.
 */
type Call = { method: string; path: string; body?: any };
const calls: Call[] = [];
const w = window as any;
w.__calls = calls;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const batch = (o: Record<string, unknown> = {}) => ({ id: '00000000-0000-4000-8000-0000000000b1', fileName: 'leads.csv', fileType: 'CSV', status: 'PROCESSING', totalRows: 3, processedRows: 0,
  created: 0, duplicates: 0, invalid: 0, failed: 0, createdAt: new Date().toISOString(), completedAt: null, ...o });
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  const method = (init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, body });
  const p = url.pathname.replace('/api/v1', '');
  if (p === '/pipeline/services') return json([{ code: 'WHATSAPP_API', name: 'WhatsApp API', category: 'Messaging & AI', requirements: [] }]);
  // Upload Leads from Google Sheets (docs/PERSONAL_LEAD_SHEET.md)
  const none = { rows: 0, created: 0, duplicates: 0, failed: 0 };
  const sheet = (hint: string | null) => ({
    connection: hint ? { keyHint: hint, createdAt: '2026-12-20T05:00:00Z', lastUsedAt: null, departmentName: 'Wabastore' } : null, lastSuccessAt: w.__sheetUsed ? '2026-12-22T09:30:00Z' : null,
    totals: w.__sheetUsed ? { rows: 1250, created: 1200, duplicates: 20, failed: 30 } : none,
    history: w.__sheetUsed ? [{ id: 'u2', at: '2026-12-22T09:30:00Z', sheet: 'Leads', rows: 50, created: 45, duplicates: 2, failed: 3, status: 'PARTIAL' },
      { id: 'u1', at: '2026-12-21T09:30:00Z', sheet: 'Leads', rows: 1200, created: 1155, duplicates: 18, failed: 27, status: 'STOPPED' }] : []
  });
  if (p === '/lead-sheet' && w.__sheetDown) return json({ code: 'SERVICE_UNAVAILABLE', message: 'This feature needs a database update that has not been applied yet.' }, 503);
  if (p === '/lead-sheet' && method === 'GET') return json(sheet(w.__sheetHint ?? null));
  if (p === '/lead-sheet' && method === 'POST') { w.__sheetHint = w.__sheetHint ? 'NNNN' : 'KKKK'; return json({ status: sheet(w.__sheetHint), key: 'crmls_' + w.__sheetHint[0].repeat(43) }, 201); }
  if (p === '/lead-sheet' && method === 'DELETE') { w.__sheetHint = null; return json({ revoked: true }); }
  if (p === '/lead-uploads' && method === 'GET') return json([]);
  if (p === '/lead-uploads/check') {
    return json({ rows: body.rows.map((r: any) => (r.phone === '12345' ? { row: r.row, outcome: 'INVALID', message: 'Mobile Number: Enter a 10-digit mobile number.' }
      : r.name === 'Twice' ? { row: r.row, outcome: 'DUPLICATE', message: 'This mobile number or e-mail appears earlier in this file.' } : { row: r.row, outcome: 'NEW', ownerName: 'Asha Sales' })),
      summary: { total: body.rows.length, new: 1, duplicates: 1, invalid: 1 } });
  }
  if (p === '/lead-uploads' && method === 'POST') return json(batch(), 201);
  if (p.endsWith('/rows')) return json({ batch: batch({ processedRows: 3 }), results: [] });
  if (p.endsWith('/finish')) return json(batch({ status: 'COMPLETED', processedRows: 3, created: 1, duplicates: 1, invalid: 1, completedAt: new Date().toISOString() }));
  if (p === '/lead-scope/counts') return json({ all: 0, mine: 0, department: 0, toAccounts: 0, returned: 0 });
  if (p.startsWith('/pipeline/inbound')) return json({ items: [], total: 0, page: 1, pageSize: 10 });
  if (p === '/telecaller/leads' || p === '/lead-scope') return json({ items: [], total: 0, page: 1, pageSize: 20, sources: [], statusCounts: {} });
  // the Crocodial account / branch filter of the Leads list (CrocodialFilterOption[], 20270402000100): a list, never a page
  if (p === '/crocodial/filter-options') return json([]);
  return json({ items: [], total: 0, page: 1, pageSize: 10 });
};

const profile = (o: Record<string, unknown>) => ({ id: 'me', fullName: 'Asha Sales', email: 'asha@amuwa.com', role: 'TEAM_MEMBER', status: 'ACTIVE',
  department: { id: 'd1', name: 'Wabastore', slug: 'wabastore' }, team: { id: 't1', name: 'Sales', division: 'SALES' }, headDivision: null, defaultDashboard: null, ...o });
const root = () => createRoot(document.getElementById('root')!);
w.mountPipeline = (who: Record<string, unknown> = {}) => {
  w.__profile = profile(who);
  root().render(<div className="p-4"><LeadsView counts={null} showInbound={false} onAdd={() => (w.__added = true)} onEdit={() => undefined} /></div>);
};
w.mountTelecaller = () => {
  w.__profile = profile({ salesSubRole: 'TELECALLER' });
  root().render(<div className="p-4"><LeadsPage onChanged={() => undefined} /></div>);
};

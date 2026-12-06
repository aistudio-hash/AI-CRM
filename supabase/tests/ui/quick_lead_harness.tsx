import React from 'react';
import { createRoot } from 'react-dom/client';
import { QuickLeadForm } from '../../../src/components/field-visit/QuickLeadForm';
import { FieldVisitWorkspace } from '../../../src/components/field-visit/FieldVisitWorkspace';
import './withAppFeedback';

/**
 * The quick Add Lead (project 2) and Field visits › Leads I added with the CRM API answered in the page (fetch is replaced; every request is
 * recorded in window.__calls), so the browser test checks exactly what the form sends: the photo first, then one lead per request id.
 */
type Call = { method: string; path: string; body?: any; query: string };
const calls: Call[] = [];
const w = window as any;
w.__calls = calls;
w.__saved = 0;
w.__failNextLead = false;
w.__added = [] as unknown[];
let photoN = 0;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  const method = (init?.method || 'GET').toUpperCase();
  if (url.pathname === '/fake-storage') { calls.push({ method, path: url.pathname, query: '' }); return new Response(null, { status: 200 }); }
  if (!url.pathname.startsWith('/api/v1/')) return realFetch(input as RequestInfo, init);
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  const p = url.pathname.replace('/api/v1', '');
  calls.push({ method, path: p, body, query: url.search });
  if (p === '/pipeline/services') return json([{ code: 'AI_CALLING', name: 'AI Calling', category: 'Messaging & AI' }]);
  if (p === '/field-visits/lead-photos' && method === 'POST') {
    photoN += 1;
    const id = `00000000-0000-4000-8000-${String(photoN).padStart(12, '0')}`;
    return json({ photo: { id, name: body.fileName, mime: body.mimeType, size: body.sizeBytes }, bucket: 'field-visit-photos', path: `leads/me/${id}/${body.fileName}`,
      provider: 'R2', token: '', upload: { url: `${location.origin}/fake-storage`, headers: {} } }, 201);
  }
  if (/^\/field-visits\/lead-photos\/[^/]+\/complete$/.test(p)) return json({ id: p.split('/')[3], name: 'card.jpg', mime: 'image/jpeg', size: 10 });
  if (p === '/field-visits/quick-leads' && method === 'POST') {
    await new Promise(r => setTimeout(r, 400)); // a slow network: a second tap must not send a second lead
    if (w.__failNextLead) { w.__failNextLead = false; return json({ code: 'INTERNAL', message: 'The server is busy. Please try again.' }, 503); }
    return json({ id: `lead-${body.clientRequestId}`, existing: false }, 201);
  }
  if (p === '/field-visits/my-added-leads') {
    const status = url.searchParams.get('status') || 'ALL';
    const items = (w.__added as any[]).filter(x => status === 'ALL' || x.status === status);
    return json({ total: items.length, page: 1, pageSize: 20, items });
  }
  return json({ code: 'NOT_FOUND', message: 'Not found.' }, 404);
};

const root = () => createRoot(document.getElementById('root')!);
w.mountQuick = () => root().render(<div className="p-3"><QuickLeadForm onCancel={() => undefined} onSaved={() => { w.__saved += 1; }} /></div>);
w.mountOverview = () => root().render(<div className="p-3"><FieldVisitWorkspace page="fv-overview" onNavigate={p => { w.__nav = p; }} renderAddLead={() => null} /></div>);
w.mountAdded = () => root().render(<div className="p-3"><FieldVisitWorkspace page="fv-added" onNavigate={p => { w.__nav = p; }} renderAddLead={() => null} /></div>);

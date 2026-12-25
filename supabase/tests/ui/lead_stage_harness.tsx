import React from 'react';
import { createRoot } from 'react-dom/client';
import { LeadStageCard } from '../../../src/components/leads/LeadStageCard';
import './withAppFeedback';

/** The real stage card with the CRM API answered in the page. window.__calls records every request. */
type Call = { method: string; path: string; body?: any };
const calls: Call[] = [];
const w = window as any;
w.__calls = calls;
const json = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
let state: any = { stage: 'CONTACTED', since: '2026-12-20T05:00:00Z', lossReason: null, canChange: true,
  history: [{ id: 'h1', from: 'NEW', to: 'CONTACTED', reason: null, source: 'AUTO', by: null, at: '2026-12-20T05:00:00Z' }] };
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(String(input), location.origin);
  const method = (init?.method || 'GET').toUpperCase();
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  calls.push({ method, path: url.pathname, body });
  const p = url.pathname.replace('/api/v1', '');
  if (p.endsWith('/stage') && method === 'GET') return json(w.__locked ? { ...state, stage: 'NEGOTIATION', canChange: false } : state);
  if (p.endsWith('/stage') && method === 'POST') {
    if (w.__fail) return json({ code: 'CONFLICT', message: 'This lead is with Accounts for payment confirmation.' }, 409);
    state = { ...state, stage: body.stage, lossReason: body.stage === 'LOST' ? body.reason : null,
      history: [{ id: 'h2', from: state.stage, to: body.stage, reason: body.reason ?? null, source: 'MANUAL', by: 'Asha Sales', at: '2026-12-24T05:00:00Z' }, ...state.history] };
    return json(state);
  }
  return json({});
};
w.mountStage = () => createRoot(document.getElementById('root')!).render(<div className="p-4 max-w-xl"><LeadStageCard leadId="00000000-0000-4000-8000-000000000001" /></div>);

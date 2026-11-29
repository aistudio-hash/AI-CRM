// A stand-in Supabase client for the support / custom incentives browser test: rpc() answers the incentive functions for the view chosen
// with window.__role ('admin' = the MD, 'ceo' = an Operations Head, 'member' = a Support team member) and records what was sent.
const calls: { fn: string; args: any }[] = [];
(window as any).__calls = calls;
const role = () => (window as any).__role ?? 'admin';
const supportRule = {
  id: 'r-sup', name: 'Upsell closed', eventType: 'CUSTOM', departmentFunction: 'SUPPORT', description: 'An add-on sold to an existing client',
  serviceCode: null, serviceName: null, amount: 300, targetUnits: null, scopeType: 'OPERATIONS_HEAD', scopeValue: 'oh', monthlyCap: null,
  activeFrom: '2026-11-01', activeTo: null, endedAt: null, active: true, current: true, earnedCount: 0,
  myAmount: 300, kept: 100, given: [{ recipientId: 'dh', name: 'Sana Support Head', level: 'DEPARTMENT_HEAD', amount: 200, kept: 100 }]
};
const options = {
  services: [{ code: 'WA', name: 'WhatsApp API' }], operationsHeads: [{ id: 'oh', name: 'Olivia CEO' }],
  departments: [{ id: 'd1', name: 'Wabastore' }], teams: [], people: []
};
const claim = (status: string) => ({
  id: 'c1', rule: { id: 'r-sup', name: 'Upsell closed', description: 'An add-on sold to an existing client', departmentFunction: 'SUPPORT' },
  claimant: { id: 'm1', name: 'Mia Member', department: 'Wabastore' }, note: 'Sold the CRM add-on to Neha Jewellers', occurredOn: '2026-11-28',
  evidenceFileId: null, status, createdAt: '2026-11-28T10:00:00Z', decidedBy: status === 'PENDING' ? null : 'Olivia CEO',
  decidedAt: status === 'PENDING' ? null : '2026-11-28T11:00:00Z', decisionNote: null, amount: 50
});
const state: { mine: any[] } = { mine: [{ ...claim('APPROVED'), id: 'c0', note: 'Earlier upsell' }] };
const answer = (fn: string, args: any): any => {
  switch (fn) {
    case 'incentive_setup':
    case 'incentive_setup_for': {
      const side = fn === 'incentive_setup' ? 'SALES' : args?.p_function ?? 'SALES';
      if (role() === 'admin') return { rules: side === 'SUPPORT' ? [supportRule] : [], reports: [], split: null, canSplit: false, isAdmin: true, startAfterDays: 15,
                                       options, function: side, canDecideClaims: true };
      return { rules: side === 'SUPPORT' ? [supportRule] : [], reports: [], split: null, canSplit: false, isAdmin: false, startAfterDays: 15, options: null,
               function: side, canDecideClaims: role() === 'ceo' };
    }
    case 'incentive_claims_to_decide': return args?.p_status === 'PENDING' ? { total: 1, items: [claim('PENDING')] } : { total: 0, items: [] };
    case 'incentive_claim_decide': return claim(args?.p_approve ? 'APPROVED' : 'REJECTED');
    case 'incentive_rule_create': return 'r-new';
    case 'incentive_claimable_rules': return [{ ruleId: 'r-sup', name: 'Upsell closed', description: 'An add-on sold to an existing client', departmentFunction: 'SUPPORT', myAmount: 50 }];
    case 'incentive_claims_mine': return state.mine;
    case 'incentive_claim_submit': { const c = { ...claim('PENDING'), id: 'c-new', note: args.p.note, occurredOn: args.p.occurredOn }; state.mine = [c, ...state.mine]; return c; }
    case 'incentive_claim_withdraw': { state.mine = state.mine.map(c => (c.id === args.p_claim ? { ...c, status: 'WITHDRAWN' } : c)); return state.mine.find(c => c.id === args.p_claim); }
    default: return undefined;
  }
};
const chain: any = { on: () => chain, subscribe: () => chain };
const fake = {
  rpc: async (fn: string, args: any) => {
    calls.push({ fn, args });
    const data = answer(fn, args);
    return data === undefined ? { data: null, error: { message: `unexpected ${fn}` } } : { data, error: null };
  },
  auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  channel: () => chain, removeChannel: async () => undefined
};
export const getSupabase = () => fake;
export const getSupabaseConfig = () => ({ url: 'http://test', isConfigured: true });
export const requireSupabase = () => fake;

// The Sales Team Lead's Assign Lead browser test: the database functions (rpc) are answered by the test's own server at /rpc/<function>.
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const r = await fetch(`/rpc/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args ?? {}) });
  const j = await r.json();
  return r.ok ? { data: j, error: null } : { data: null, error: { message: j.message } };
};
const client = { rpc, auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } };
export const getSupabase = () => client as any;
export const requireSupabase = () => client as any;
export const getSupabaseConfig = () => ({ url: 'http://localhost', anonKey: 'anon' });

// A stand-in browser Supabase client for the customer sheet browser test: a signed-in session, an empty service catalogue (from()), rpc() and
// Realtime that answer nothing. The screens under test only need to render; the database decides everything they save (tested in SQL).
const channel = () => {
  const api: any = { on: () => api, subscribe: () => api };
  return api;
};
const query = () => {
  const c: any = { select: () => c, order: () => c, limit: () => c, eq: () => c, in: () => c, is: () => c, neq: () => c,
    then: (res: any) => Promise.resolve({ data: [], error: null }).then(res) };
  return c;
};
const fake = {
  rpc: async () => ({ data: null, error: { message: 'not available in this test' } }),
  from: query,
  auth: {
    getSession: async () => ({ data: { session: { access_token: 'test-token', user: { id: 'u1' } } } }),
    signOut: async () => ({ error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } })
  },
  channel,
  removeChannel: async () => undefined
};
export const getSupabase = () => fake;
export const getSupabaseConfig = () => ({ url: 'http://test', isConfigured: true });
export const requireSupabase = () => fake;

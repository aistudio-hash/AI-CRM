// A stand-in Supabase client for the Team tasks browser test (the Operations Head's "Tasks you assigned" list and the task workspace): rpc() answers from
// state kept in the page (the test changes it, like an employee updating a task would), and the realtime channel hands its callbacks to the test.
const calls: { fn: string; args: any }[] = [];
(window as any).__calls = calls;
const state: any = { ops: [], detail: {}, failDetails: null };
(window as any).__state = state;
const realtime: (() => void)[] = [];
(window as any).__realtime = realtime;

const answers: Record<string, (a: any) => any> = {
  operations_tasks: () => state.ops,
  operations_task_assignees: () => [],
  task_direct_assignees: () => [],
  work_task_details: a => {
    if (state.failDetails) throw new Error(state.failDetails);
    const d = state.detail[a.p_task];
    if (!d) throw new Error('NOT_FOUND: Task not found.');
    return typeof d === 'function' ? d() : d;
  },
  work_tasks_deletable: () => [],
  work_update_my_requests: () => ({ pending: 0, responded: 0, items: [] })
};
const chain: any = {
  on: (_t: string, _c: unknown, cb: () => void) => { realtime.push(cb); return chain; },
  subscribe: () => chain
};
const empty: any = { select: () => empty, order: () => empty, limit: () => empty, eq: () => empty, then: (res: any) => Promise.resolve({ data: [], error: null }).then(res) };
const fake = {
  from: () => empty,
  rpc: async (fn: string, args: any) => {
    calls.push({ fn, args });
    if (!(fn in answers)) return { data: null, error: { message: `unexpected ${fn}` } };
    try { return { data: JSON.parse(JSON.stringify(answers[fn](args))), error: null }; } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
  },
  auth: { getSession: async () => ({ data: { session: { access_token: 'test-token' } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
  channel: () => chain, removeChannel: async () => undefined
};
export const getSupabase = () => fake;
export const getSupabaseConfig = () => ({ url: 'http://test', isConfigured: true });
export const requireSupabase = () => fake;

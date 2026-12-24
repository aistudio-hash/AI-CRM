// Stand-ins for the Sales dashboard navigation browser test: the signed-in person (window.__profile), a Supabase client whose queries
// answer "nothing yet" (the member workspace reads tables directly), and an empty bell and leave centre (they need app-level providers).
import React from 'react';

const w = window as any;
export const useAuth = () => ({ profile: w.__profile, user: { id: w.__profile.id, name: w.__profile.fullName }, logout: async () => undefined, scopes: null });

// any chain of query methods ends in { data: [], error: null }
const query = (): any => new Proxy(function () { /* callable */ }, {
  get: (_t, prop) => (prop === 'then' ? (ok: (v: unknown) => void) => ok({ data: [], error: null, count: 0 }) : () => query()),
  apply: () => query()
});
const channel = () => { const api: any = { on: () => api, subscribe: () => api, unsubscribe: () => undefined }; return api; };
const fake = {
  from: () => query(),
  rpc: async () => ({ data: null, error: null }),
  channel,
  removeChannel: async () => undefined,
  auth: {
    getSession: async () => ({ data: { session: { access_token: 'test-token', user: { id: w.__profile?.id } } } }),
    getUser: async () => ({ data: { user: { id: w.__profile?.id } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } })
  }
};
export const getSupabase = () => fake;
export const requireSupabase = () => fake;
export const getSupabaseConfig = () => ({ url: 'http://test', anonKey: 'anon', isConfigured: true });
export const supabase = fake;

export const NotificationBell: React.FC = () => <span data-testid="bell" />;
export const LeaveCenter: React.FC = () => null;
// the Notification Center page needs the live notification provider: the navigation tests only check that it is the page shown
export const NotificationsPage: React.FC = () => <div data-testid="notifications-page">Notification Center</div>;
// the app-level notification context (the Support dashboards read the unread count from it)
export const useNotifications = () => ({ notifications: [], unreadCount: 0, markAsRead: async () => undefined, markAllAsRead: async () => undefined, loading: false });
export const useNotificationSignal = () => '';

import React from 'react';
// A signed-in Sales Executive for browser harnesses that render components using useAuth (no network, no Supabase).
const me = { id: 'se-1', email: 'se@example.test', fullName: 'Sam Sales', full_name: 'Sam Sales', role: 'TEAM_MEMBER', salesSubRole: null, departmentId: 'dep', teamId: 'team', status: 'ACTIVE' };
const value: any = new Proxy({ user: me, profile: me, currentUser: me, loading: false, isAuthenticated: true, session: null }, { get: (t: any, k) => (k in t ? t[k] : () => undefined) });
export const useAuth = () => value;
export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => <>{children}</>;
export default value;

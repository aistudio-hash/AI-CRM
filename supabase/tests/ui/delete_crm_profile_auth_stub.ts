// The signed-in person for the Delete CRM browser test: the id changes per scenario (window.__uid) so the access check is asked again.
export const useAuth = () => ({ user: { id: (window as any).__uid ?? 'u-hr', role: 'hr', profile: { role: 'TEAM_MEMBER' } }, loading: false });

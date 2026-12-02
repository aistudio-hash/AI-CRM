// The signed-in HR member for the Team Members browser test (an intern manager; the fake API answers the access check).
export const useAuth = () => ({ user: { id: 'u-payal', role: 'hr', profile: { role: 'TEAM_MEMBER' } }, loading: false });

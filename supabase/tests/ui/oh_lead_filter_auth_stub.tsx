// The signed-in Operations Head for the lead filter browser test: the harness sets window.__profile before it mounts, and the department switch
// (the header's) is recorded in window.__chosen so the test can see which department the bar switched the dashboard to.
export const useAuth = () => ({
  profile: (window as any).__profile,
  user: { id: (window as any).__profile?.id },
  logout: async () => undefined,
  chooseDepartment: (id: string) => { ((window as any).__chosen = (window as any).__chosen || []).push(id); }
});

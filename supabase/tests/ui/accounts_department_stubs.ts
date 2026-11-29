// Stand-in for the app's contexts, so the real Accounts Department and Super Admin Overview components render without the app's providers.
export const useAuth = () => ({ user: (window as any).__user });
export const useDepartments = () => ({ departments: (window as any).__departments ?? [] });
export const useTabs = () => ({ openDepartment: () => undefined, tabs: [] });

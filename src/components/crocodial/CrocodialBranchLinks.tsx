import type { CrocodialAdminOverview, CrocodialDivision } from '../../../shared/contracts';

/**
 * Small helpers for Crocodial department links (a department + division served by a branch of an Admin account). The Super Admin's page picks a
 * department and division in CrocodialDepartmentView; linking, choosing the branch and switching on are separate, audited actions in the database.
 */
export type CrocodialLink = CrocodialAdminOverview['departmentLinks'][number];
export const DIVISION_OPTIONS: { value: CrocodialDivision; label: string }[] = [{ value: 'SALES', label: 'Sales' }, { value: 'SUPPORT', label: 'Support' }];
export const divisionLabel = (d: CrocodialDivision | string) => (d === 'SUPPORT' ? 'Support' : 'Sales');
export const linkName = (l: Pick<CrocodialLink, 'departmentName' | 'division'>) => `${l.departmentName} · ${divisionLabel(l.division)}`;

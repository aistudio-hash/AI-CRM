import { useEffect } from 'react';

/** The notification "HR report: ..." opens the Super Admin's HR Reviews of AI Studio page. */
export const OPEN_HR_MD_REPORTS_EVENT = 'crm:open-hr-md-reports';
export const openHrMdReports = () => window.dispatchEvent(new Event(OPEN_HR_MD_REPORTS_EVENT));
export function useOpenHrMdReportsRequest(show: () => void) {
  useEffect(() => {
    window.addEventListener(OPEN_HR_MD_REPORTS_EVENT, show);
    return () => window.removeEventListener(OPEN_HR_MD_REPORTS_EVENT, show);
  }, [show]);
}

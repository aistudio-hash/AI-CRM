import { useEffect, useState } from 'react';

/**
 * Opening the Notification Center from a tapped Sales Motivation push (stage 6): public/sw.js opens /?open=notifications, or posts
 * "open-notification-center" to a CRM window that is already open. The Telecaller and the Business Associate / Sales Executive dashboards
 * (the only places a motivation notice goes) then show their Notification Center page, which holds the Sales motivation section.
 */
export const OPEN_NOTIFICATION_CENTER_EVENT = 'crm:open-notification-center';

export const openNotificationCenter = () => window.dispatchEvent(new CustomEvent(OPEN_NOTIFICATION_CENTER_EVENT));

/** The CRM was opened from a tapped push (/?open=notifications). Read it while the dashboard first renders: the layouts clean the address after that. */
export const notificationCenterRequested = (search: string = typeof window === 'undefined' ? '' : window.location.search): boolean =>
  new URLSearchParams(search).get('open') === 'notifications';

/** A message the service worker posts to an open CRM window. True when it was this one's. */
export const handleNotificationCenterWorkerMessage = (data: unknown): boolean => {
  if ((data as { type?: string } | null)?.type !== 'open-notification-center') return false;
  openNotificationCenter();
  return true;
};

/**
 * For a dashboard that has a Notification Center page: show it when the CRM was opened from the push (once, after the first render) or when a push
 * is tapped while the CRM is open. `show` may change between renders; the request is read once.
 */
export function useOpenNotificationCenterRequest(show: () => void) {
  const [fromAddress] = useState(() => notificationCenterRequested());
  useEffect(() => { if (fromAddress) show(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => show();
    const fromWorker = (e: MessageEvent) => { handleNotificationCenterWorkerMessage(e.data); };
    window.addEventListener(OPEN_NOTIFICATION_CENTER_EVENT, on);
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    sw?.addEventListener('message', fromWorker);
    return () => { window.removeEventListener(OPEN_NOTIFICATION_CENTER_EVENT, on); sw?.removeEventListener('message', fromWorker); };
  }, [show]);
}

import { useEffect } from 'react';
import { handleSalesReportWorkerMessage, openSalesReport, takeSalesReportFromAddress } from './salesReportEvents';

/** In HR's dashboards: a tapped push about a Sales performance report opens that report. Shows nothing. */
export const SalesReportLinks: React.FC = () => {
  useEffect(() => {
    const asked = takeSalesReportFromAddress();
    // next tick: the dashboard around this one attaches its "open HR page" listener after this effect
    const timer = asked ? window.setTimeout(() => openSalesReport(asked.period), 0) : undefined;
    if (asked) {
      const q = new URLSearchParams(window.location.search);
      for (const k of ['open', 'kind', 'from']) q.delete(k);
      window.history.replaceState(window.history.state, '', window.location.pathname + (q.toString() ? `?${q}` : '') + window.location.hash);
    }
    const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    const fromWorker = (e: MessageEvent) => { handleSalesReportWorkerMessage(e.data); };
    sw?.addEventListener('message', fromWorker);
    return () => { window.clearTimeout(timer); sw?.removeEventListener('message', fromWorker); };
  }, []);
  return null;
};

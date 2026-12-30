import React, { Suspense, lazy, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { OPEN_LEAD_EVENT } from './openLeadEvents';

const CustomerQuickView = lazy(() => import('../team-member/pipeline/CustomerQuickView').then(m => ({ default: m.CustomerQuickView })));

/** Mounted once for every signed-in employee: the lead that a notification is about, in the same window as on the lists. The database decides whether the person may see it. */
export const OpenLeadHost: React.FC = () => {
  const me = useAuth().profile?.id ?? null;
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setId((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN_LEAD_EVENT, on);
    return () => window.removeEventListener(OPEN_LEAD_EVENT, on);
  }, []);
  useEffect(() => setId(null), [me]);      // another person signed in, or nobody
  if (!me || !id) return null;
  return <Suspense fallback={null}><CustomerQuickView key={id} id={id} title="Lead details" onClose={() => setId(null)} /></Suspense>;
};

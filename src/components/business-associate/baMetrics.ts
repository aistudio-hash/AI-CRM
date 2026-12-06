import { useEffect, useState } from 'react';
import type { BaDashboardMetrics } from '../../../shared/contracts';
import { businessAssociateApi } from '../../lib/api/endpoints';

/**
 * One /ba/metrics answer shared by the Sales dashboard's menu (does this Sales Executive hold hand-overs?) and its Home page, so opening
 * the dashboard does not ask twice. An answer younger than `maxAgeMs` (or still on its way) is reused; anything older is asked again.
 * Per signed-in person: another person signing in on the same browser never sees the first one's figures.
 */
let last: { userId: string; at: number; answer: Promise<BaDashboardMetrics | null> } | null = null;

export function loadBaMetrics(userId: string, maxAgeMs: number): Promise<BaDashboardMetrics | null> {
  if (last && last.userId === userId && Date.now() - last.at <= maxAgeMs) return last.answer;
  const answer = businessAssociateApi.metrics().catch(() => null);
  last = { userId, at: Date.now(), answer };
  return answer;
}

/** The metrics for this person (null until they arrive, or if they cannot be read); `enabled` false asks nothing. */
export function useBaMetrics(userId: string, enabled: boolean, maxAgeMs: number): BaDashboardMetrics | null {
  const [metrics, setMetrics] = useState<BaDashboardMetrics | null>(null);
  useEffect(() => {
    if (!enabled || !userId) return;
    let live = true;
    loadBaMetrics(userId, maxAgeMs).then(m => { if (live) setMetrics(m); });
    return () => { live = false; };
  }, [userId, enabled, maxAgeMs]);
  return metrics;
}

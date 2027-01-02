import { useCallback, useEffect, useRef } from 'react';

/**
 * For a list that is re-read whenever its filters, search or page change: answers can arrive out of order (the request for "ab" may come
 * back after the one for "abc"), and an older answer must not replace a newer one on screen.
 *
 *   const latest = useLatestRequest();
 *   const isCurrent = latest();            // when a request starts
 *   api.list(q).then(r => { if (isCurrent()) setRows(r); });
 *
 * isCurrent() is true only for the most recent request of this screen, and false once the screen has been closed.
 */
export function useLatestRequest(): () => () => boolean {
  const seq = useRef(0);
  useEffect(() => {
    // React's StrictMode closes and reopens every screen once in development: open again, or no answer would ever count
    if (seq.current < 0) seq.current = 0;
    return () => { seq.current = -1; };
  }, []);
  return useCallback(() => {
    if (seq.current < 0) return () => false;
    const mine = ++seq.current;
    return () => mine === seq.current;
  }, []);
}

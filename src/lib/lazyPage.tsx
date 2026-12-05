import React, { Suspense, lazy, type ComponentType } from 'react';

/**
 * A page of a dashboard whose code is downloaded when the page is first opened, not together with the dashboard.
 *
 *   const LeadAssign = lazyPage(() => import('./LeadAssign'), 'LeadAssign');
 *   ...
 *   {page === 'leads-assign' && <LeadAssign />}
 *
 * It is used exactly like the component it loads (same props), and shows a short "Loading" line in the page area while the code arrives
 * (the dashboard's frame and menu stay). A download that fails after a new release is handled where every other one is
 * (src/lib/chunkReload.ts). Use it for pages opened from the menu; keep the landing page and anything always on screen as a normal import.
 */
export function lazyPage<M, K extends keyof M>(load: () => Promise<M>, name: K): M[K] {
  const Page = lazy(async () => ({ default: (await load())[name] as unknown as ComponentType<Record<string, unknown>> }));
  const LazyPage = (props: Record<string, unknown>) => (
    <Suspense fallback={<div role="status" className="p-8 text-sm text-slate-500">Loading</div>}>
      <Page {...props} />
    </Suspense>
  );
  LazyPage.displayName = `lazyPage(${String(name)})`;
  return LazyPage as unknown as M[K];
}

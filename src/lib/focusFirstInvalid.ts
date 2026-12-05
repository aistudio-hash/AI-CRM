/**
 * After a form refuses to save, bring the FIRST field with a problem into view and put the cursor in it, so the person does not have to hunt
 * for the message further down the page (SALES-003). It works with what the forms already render: a control with aria-invalid="true", or the
 * error line of a field (id "<control id>-error", the `Field` component) or any element marked `data-field-error` (a group of choices, e.g.
 * the service picker). It must run after React has drawn the errors, hence the small delay.
 */
const FIRST_PROBLEM = '[aria-invalid="true"], [id$="-error"], [data-field-error]';
const FOCUSABLE = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function findFirstInvalid(root: ParentNode): HTMLElement | null {
  const hit = root.querySelector<HTMLElement>(FIRST_PROBLEM);
  if (!hit) return null;
  if (hit.getAttribute('aria-invalid') === 'true') return hit;
  // an error line: the control it belongs to (same id without "-error"), else the first control of the group it sits in, else the line itself
  const own = hit.id.endsWith('-error') ? document.getElementById(hit.id.slice(0, -'-error'.length)) : null;
  return own ?? hit.parentElement?.querySelector<HTMLElement>(FOCUSABLE) ?? hit;
}

export function focusFirstInvalid(root: ParentNode | null | undefined, delayMs = 0): void {
  if (!root || typeof window === 'undefined') return;
  window.setTimeout(() => {
    const target = findFirstInvalid(root) ?? root.querySelector<HTMLElement>('[role="alert"]');
    if (!target) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    if (typeof target.focus === 'function') target.focus({ preventScroll: true });
  }, delayMs);
}

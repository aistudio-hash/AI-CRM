import { useEffect, useState } from 'react';
import { keyboardOpen } from './chat/viewportFit';

const isTextField = (el: Element | null) => !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT'
  || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'file', 'range', 'color'].includes((el as HTMLInputElement).type))
  || (el as HTMLElement).isContentEditable);

/**
 * True while the on-screen keyboard is (probably) open: the visible area is much shorter than the page, or a text field has the focus on a
 * touch screen. The same rule as the chat (src/lib/chat/viewportFit.ts keyboardOpen). Used to take the phone tab bar out of the way so it
 * never covers a form's buttons.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    let frame = 0;
    const measure = () => {
      frame = 0;
      setOpen(keyboardOpen({ layoutHeight: window.innerHeight, viewportHeight: vv?.height ?? window.innerHeight, textFieldFocused: isTextField(document.activeElement), touch }));
    };
    // focusout fires before the next element has the focus: measure on the next frame, once
    const schedule = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    window.addEventListener('focusin', schedule);
    window.addEventListener('focusout', schedule);
    window.addEventListener('resize', schedule);
    vv?.addEventListener('resize', schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('focusin', schedule);
      window.removeEventListener('focusout', schedule);
      window.removeEventListener('resize', schedule);
      vv?.removeEventListener('resize', schedule);
    };
  }, []);
  return open;
}

/** True while a modal dialog (any element with aria-modal="true") is on the page. */
export function useModalOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const check = () => setOpen(!!document.querySelector('[aria-modal="true"]'));
    check();
    const watch = new MutationObserver(check);
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal'] });
    return () => watch.disconnect();
  }, []);
  return open;
}

import React from 'react';

const PHONE = '(max-width: 639px)';
/** Whether the screen is as narrow as a phone; follows a rotation or a resize. */
export function usePhone(): boolean {
  const [phone, setPhone] = React.useState(() => typeof matchMedia === 'function' && matchMedia(PHONE).matches);
  React.useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const q = matchMedia(PHONE); const on = () => setPhone(q.matches);
    q.addEventListener('change', on); return () => q.removeEventListener('change', on);
  }, []);
  return phone;
}

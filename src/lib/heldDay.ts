/** A completed demo is listed on the day it took place (heldAt, 20270627000100); the booked time (startsAt) never changes. Days are Indian. */
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
/** When it took place, if that was on another day than booked; else null. */
export const heldOnOtherDay = (d: { startsAt: string; heldAt?: string | null } | null | undefined): string | null =>
  d?.heldAt && DAY.format(new Date(d.heldAt)) !== DAY.format(new Date(d.startsAt)) ? d.heldAt : null;
/** The time a list sorts and groups a demo by. */
export const demoTime = (d: { startsAt: string; heldAt?: string | null }): string => heldOnOtherDay(d) ?? d.startsAt;

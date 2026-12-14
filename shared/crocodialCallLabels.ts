/**
 * How a Crocodial call is described, on screen and in the PDF (one place, so they cannot differ). Outgoing and incoming calls are as Crocodial marked them
 * ("connected" left empty is unknown, never "failed"); a missed call is missed.
 */
export const CROC_CALL_TYPE: Record<string, string> = { outgoing: 'Outgoing', incoming: 'Incoming', missed: 'Missed' };

export function crocCallStatus(c: { type: string; connected: boolean | null }): string {
  if (c.type === 'missed') return 'Missed';
  if (c.connected === null) return 'Unknown';
  return c.type === 'incoming' ? (c.connected ? 'Answered' : 'Not answered') : c.connected ? 'Connected' : 'Not connected';
}

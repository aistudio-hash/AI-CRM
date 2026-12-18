import { AppError } from '../http/errors.js';

/** The sync cursor: where the feed of changed leads (u, i) and the feed of deletions (du, di) stand. Opaque to the caller (base64url JSON); the
 *  database decides what it means, this only checks that it has the right shape, so a damaged cursor is refused instead of restarting the feed. */
export interface SyncCursor { u: string; i: string; du: string; di: number | string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isStamp = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && !Number.isNaN(Date.parse(v));

export function encodeCursor(c: SyncCursor): string {
  return Buffer.from(JSON.stringify({ u: c.u, i: c.i, du: c.du, di: String(c.di) }), 'utf8').toString('base64url');
}

export function decodeCursor(raw: string): SyncCursor {
  const bad = () => new AppError('VALIDATION_ERROR', 'The cursor is not valid. Use the next_cursor of the previous answer unchanged, or start again with updated_since.');
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw bad();
  }
  const o = value as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || !isStamp(o.u) || typeof o.i !== 'string' || !UUID.test(o.i) || !isStamp(o.du) || !/^\d{1,19}$/.test(String(o.di)) || BigInt(String(o.di)) > 9223372036854775807n) throw bad();
  return { u: o.u, i: o.i, du: o.du, di: String(o.di) };
}

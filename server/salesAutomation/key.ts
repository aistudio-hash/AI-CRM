import { createHash, randomBytes } from 'node:crypto';
import { AppError } from '../http/errors.js';

/**
 * Credentials of the external Sales Automation system (docs/SALES_AUTOMATION_API.md).
 *
 * The key is made here, shown to the Managing Director once, and only its SHA-256 hash is stored (the same model as the Google Sheet sync
 * key). A key is 256 random bits, so a plain hash is enough: there is no password to guess.
 */
export const SALES_AUTOMATION_KEY_PREFIX = 'sak_';
const KEY_PATTERN = /^sak_[A-Za-z0-9_-]{43}$/;

export const salesAutomationKeyHash = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex');

export function newSalesAutomationKey(): { key: string; hash: string; hint: string } {
  const key = `${SALES_AUTOMATION_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { key, hash: salesAutomationKeyHash(key), hint: key.slice(-4) };
}

/** The key the external system sends ("Authorization: Bearer sak_..."), checked for its shape before the database is asked.
 *  One message for every failure, so a caller learns nothing about why a key was refused. */
export function salesAutomationKeyFrom(header: string | undefined): string {
  const match = /^Bearer\s+(\S+)$/i.exec((header ?? '').trim());
  if (!match || !KEY_PATTERN.test(match[1])) throw new AppError('UNAUTHENTICATED', 'A valid integration key is required. Send it as "Authorization: Bearer <key>".');
  return match[1];
}

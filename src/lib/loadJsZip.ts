import type JSZipType from 'jszip';

/**
 * JSZip (about 97 KB) is only needed at the moment a spreadsheet is read or written, so it is fetched then, not with every dashboard
 * that contains an upload or export button. The browser keeps the downloaded chunk, so only the first use waits for it.
 */
export async function loadJsZip(): Promise<typeof JSZipType> {
  return (await import('jszip')).default;
}

import type { SpeechPack } from '../../../shared/meetAssistant/packs';

/**
 * The files of the language packs in this browser. They come from one host only, piece by piece, so that a download that broke off goes on where it stopped, and nothing is used before its checksum is
 * right. (Whisper's files are fetched and kept by Transformers.js in a cache of its own; here they are only looked up and removed.)
 */
declare const __MODEL_HOST__: string;
export const HOST = __MODEL_HOST__ || 'https://huggingface.co';
const CACHE = 'amuwa-language-packs', WHISPER = 'transformers-cache', PART = 4 * 1024 * 1024;
export const fileUrl = (p: SpeechPack, name: string) => `${HOST}/${p.repo}/resolve/main/${name}`;
const partUrl = (url: string, i: number) => `${url}?part=${i}`;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export class DownloadError extends Error {}

export async function installed(p: SpeechPack): Promise<boolean> {
  if (p.kind === 'whisper') { if (!(await caches.has(WHISPER))) return false; return (await (await caches.open(WHISPER)).keys()).some(k => k.url.includes(`/${p.repo}/`) && k.url.endsWith('.onnx')); }
  const c = await caches.open(CACHE);
  return (await Promise.all(p.files.map(f => c.match(fileUrl(p, f.name))))).every(Boolean);
}
export async function remove(p: SpeechPack): Promise<void> {
  const name = p.kind === 'whisper' ? WHISPER : CACHE;
  if (!(await caches.has(name))) return;
  const c = await caches.open(name);
  for (const k of await c.keys()) if (k.url.includes(`/${p.repo}/`)) await c.delete(k);
}
export async function read(p: SpeechPack, name: string): Promise<ArrayBuffer> {
  const r = await (await caches.open(CACHE)).match(fileUrl(p, name));
  if (!r) throw new Error('This language is not on this computer yet.');
  return r.arrayBuffer();
}
/** Room for the pack and as much again, for the moment when the pieces and the whole file are both there. */
export async function roomFor(p: SpeechPack): Promise<boolean> {
  const e = await navigator.storage?.estimate?.().catch(() => null);
  return !e?.quota || e.quota - (e.usage ?? 0) > p.megabytes * 2.2e6;
}

async function fetchFile(p: SpeechPack, name: string, sha256: string, said: (loaded: number, total: number) => void): Promise<void> {
  const c = await caches.open(CACHE), url = fileUrl(p, name);
  if (await c.match(url)) return;
  const parts: ArrayBuffer[] = [];
  let total = 0, at = 0;
  for (let i = 0; !total || at < total; i++) {
    const kept = await c.match(partUrl(url, i));
    let body: ArrayBuffer;
    if (kept) { body = await kept.arrayBuffer(); total = Number(kept.headers.get('x-total')); }
    else {
      let r: Response;
      try { r = await fetch(url, { headers: { range: `bytes=${at}-${at + PART - 1}` }, credentials: 'omit', signal: AbortSignal.timeout(120_000) }); body = await r.arrayBuffer(); }
      catch { throw new DownloadError('The download was interrupted. Retry goes on with the parts that are here.'); }
      if (r.status !== 206 && r.status !== 200) throw new DownloadError(r.status === 404 ? 'This language pack is not on the download site any more. Tell your team lead.' : `The download site answered with an error (${r.status}). Try again later.`);
      if (r.status === 200 && at > 0) { for (let k = 0; k < i; k++) await c.delete(partUrl(url, k)); throw new DownloadError('The download has to begin again. Press Retry.'); }
      total = r.status === 200 ? body.byteLength : Number(/\/(\d+)$/.exec(r.headers.get('content-range') ?? '')?.[1] ?? 0) || (body.byteLength < PART ? at + body.byteLength : 0);
      if (!body.byteLength || total > 3e9) throw new DownloadError('The download site sent an empty file. Try again later.');
      try { await c.put(partUrl(url, i), new Response(body, { headers: { 'x-total': String(total) } })); } catch { throw new DownloadError('There is not enough free space in this browser. Remove a language you do not need.'); }
    }
    parts.push(body); at += body.byteLength; said(at, total || at + PART);
  }
  const whole = new Blob(parts), sum = hex(await crypto.subtle.digest('SHA-256', await whole.arrayBuffer()));
  const clear = async () => { for (let i = 0; i < parts.length; i++) await c.delete(partUrl(url, i)); };
  if (sum !== sha256) { await clear(); throw new DownloadError('The file that arrived is not the one we checked, so it is not used. Press Retry; if it happens again, tell your team lead.'); }
  try { await c.put(url, new Response(whole)); } catch { throw new DownloadError('There is not enough free space in this browser. Remove a language you do not need.'); }
  await clear();
}
export async function download(p: SpeechPack, percent: (n: number) => void): Promise<void> {
  if (!(await installed(p)) && !(await roomFor(p))) throw new DownloadError(`There is not enough free space: this language needs about ${Math.ceil(p.megabytes * 2.2)} MB while it is downloaded.`);
  const all = p.megabytes * 1e6; let done = 0;
  // the smallest first: a wrong address shows before the long download
  for (const f of p.files) { let size = 0; await fetchFile(p, f.name, f.sha256, (n, total) => { size = total; percent(Math.min(99, Math.floor(((done + n) / Math.max(all, done + total)) * 100))); }); done += size; }
}

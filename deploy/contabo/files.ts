/**
 * Serves the built frontend (dist/) from the Node server: what Cloudflare's static assets did for the Worker (wrangler.jsonc "assets" and
 * public/_headers). Pure functions plus one file reader, so the unit test can check the path rules without starting a server.
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { SECURITY_HEADERS } from '../../worker/securityHeaders.js';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.gz': 'application/gzip',
  '.traineddata': 'application/octet-stream'
};

export const contentTypeFor = (file: string): string => TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';

/**
 * The file inside `root` that a URL path names, or null. Refuses anything that leaves `root` (.., encoded .., a NUL byte, a backslash), so
 * a crafted address can never read the server's own files. A directory answers with its index.html (wrangler "html_handling").
 */
export function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const base = path.resolve(root);
  const target = path.resolve(base, '.' + (decoded.startsWith('/') ? decoded : '/' + decoded));
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  return target;
}

/** The headers public/_headers gave the static files. */
export function staticHeaders(urlPath: string, file: string): Record<string, string> {
  const headers: Record<string, string> = { ...SECURITY_HEADERS, 'Content-Type': contentTypeFor(file) };
  if (urlPath.startsWith('/assets/')) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  else if (urlPath === '/sw.js') {
    // the service worker (attendance reminders) is always checked for a new version
    headers['Cache-Control'] = 'no-cache';
    headers['Service-Worker-Allowed'] = '/';
  } else headers['Cache-Control'] = 'public, max-age=0, must-revalidate';
  return headers;
}

/** A static file as a Response (the file, or index.html of a directory; a directory without the closing slash is redirected to it); null when there is none. */
export async function staticResponse(root: string, urlPath: string, method: string, ifNoneMatch?: string | null): Promise<Response | null> {
  let file = resolveInside(root, urlPath);
  if (!file) return null;
  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      // wrangler "html_handling": auto-trailing-slash. /documentation -> /documentation/ so the page's relative links resolve
      if (!urlPath.endsWith('/')) return new Response(null, { status: 308, headers: { Location: urlPath + '/' } });
      file = path.join(file, 'index.html');
      info = await stat(file);
    }
    if (!info.isFile()) return null;
    const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    const headers = { ...staticHeaders(urlPath, file), ETag: etag, 'Last-Modified': info.mtime.toUTCString() };
    if (ifNoneMatch && ifNoneMatch.split(',').some(t => t.trim() === etag)) return new Response(null, { status: 304, headers });
    if (method === 'HEAD') return new Response(null, { status: 200, headers: { ...headers, 'Content-Length': String(info.size) } });
    return new Response(await readFile(file), { status: 200, headers });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
    throw err;
  }
}

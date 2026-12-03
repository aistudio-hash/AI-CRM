/**
 * The CRM as one Node.js server, for the Contabo VPS (docs/DEPLOYMENT_CONTABO.md). It does what the Cloudflare Worker (worker/index.ts) does:
 * the built frontend (dist/), the whole API, and the scheduled runs. It REUSES worker/index.ts's request handler, so the API, the security
 * headers, the staging guard and the single-page-app fallback are the same code that the Worker and the tests run.
 *
 * What differs from Cloudflare, and how it is covered:
 *  - static files: served here from dist/ (deploy/contabo/files.ts) with the headers of public/_headers;
 *  - the caller's address: Cloudflare set cf-connecting-ip. Here Caddy (the only thing that can reach this server) sets X-Forwarded-For, and
 *    that address is handed to the same header handling the Worker uses. TRUST_PROXY_HEADERS=true tells server/security/clientNetwork.ts to
 *    believe it. NEVER publish this server's port to the internet: only Caddy may reach it (docker-compose.yml does not publish it);
 *  - the place of the caller (country, city) came from Cloudflare and is not available: the sign-in location stays "unavailable";
 *  - the flood limit counted by Cloudflare: the in-memory limiter of server/security/abuse.ts is used (one server, one memory);
 *  - the three crons: deploy/contabo/scheduler.ts.
 */
import { serve } from '@hono/node-server';
import type { IncomingMessage } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { handleRequest, runScheduledDispatch, runScheduledReminders, type WorkerEnv } from '../../worker/index.js';
import { startScheduler, type ScheduledJob } from './scheduler.js';
import { staticResponse } from './files.js';

// This server only ever runs behind Caddy: believe the address Caddy forwards (clientNetwork.ts), unless the operator said otherwise.
process.env.TRUST_PROXY_HEADERS ??= 'true';
process.env.CRM_ENVIRONMENT ??= 'production';

const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOST || '0.0.0.0';
const distDir = path.resolve(process.env.DIST_DIR || 'dist');

/** The frontend as the Worker's ASSETS binding: handleRequest asks it for index.html and for the Dashboard Explorer preview files. */
const assets: WorkerEnv = {
  ASSETS: {
    async fetch(request: Request): Promise<Response> {
      const res = await staticResponse(distDir, new URL(request.url).pathname, request.method, null);
      return res ?? new Response('Not found', { status: 404 });
    }
  }
};

/** The address Caddy saw: the first X-Forwarded-For entry, else the connection's own address. */
export function callerAddress(forwardedFor: string | undefined, peer: string | undefined): string | null {
  const first = forwardedFor?.split(',')[0]?.trim();
  if (first && net.isIP(first)) return first;
  const direct = peer?.replace(/^::ffff:/, '');
  return direct && net.isIP(direct) ? direct : null;
}

export async function handle(request: Request, peer?: string): Promise<Response> {
  const url = new URL(request.url);
  const p = url.pathname;
  const isApi = p === '/api' || p.startsWith('/api/');
  // Cloudflare answered a file that exists before the Worker ran; /dashboard-preview/* is the exception (it needs its own sandbox headers)
  if (!isApi && !p.startsWith('/dashboard-preview') && (request.method === 'GET' || request.method === 'HEAD')) {
    const file = await staticResponse(distDir, p, request.method, request.headers.get('if-none-match'));
    if (file) {
      const location = file.headers.get('location');
      if (location) file.headers.set('location', location + url.search);
      return file;
    }
  }
  // worker/index.ts's withPlatformHeaders reads cf-connecting-ip (and drops any x-forwarded-for / x-real-ip the caller typed), so the
  // address goes in there; a value the caller sent under that name is replaced, never believed.
  const headers = new Headers(request.headers);
  headers.delete('cf-connecting-ip');
  const ip = callerAddress(request.headers.get('x-forwarded-for') ?? undefined, peer);
  if (ip) headers.set('cf-connecting-ip', ip);
  return handleRequest(new Request(request, { headers }), assets);
}

async function runJob(job: ScheduledJob, at: Date): Promise<void> {
  if (job === 'dispatch') await runScheduledDispatch(assets);
  else await runScheduledReminders(assets, at);
}

export function start() {
  const server = serve({
    fetch: (request, info) => handle(request, (info as { incoming?: IncomingMessage } | undefined)?.incoming?.socket?.remoteAddress),
    port,
    hostname
  });
  const scheduler = startScheduler(runJob);
  console.log(`[server] CRM listening on ${hostname}:${port}, serving ${distDir}; scheduled runs ${process.env.SCHEDULED_ENABLED === 'true' ? 'ON' : 'OFF (SCHEDULED_ENABLED is not "true")'}`);
  const shutdown = (signal: string) => {
    console.log(`[server] ${signal}: stopping`);
    scheduler.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', reason => console.error('[server] unhandled rejection', reason instanceof Error ? reason.message : reason));
  return server;
}

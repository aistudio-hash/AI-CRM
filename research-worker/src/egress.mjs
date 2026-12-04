// Egress proxy: the only way out of the research browser.
// Chromium is started with --proxy-server pointing here and with its own DNS disabled, so every connection it makes (top-level pages, redirects, scripts, images, iframes,
// fetch, WebSocket, popups, workers) arrives here as a name + port. Each one is resolved ONCE, refused unless every answer is a public address on an allowed port, and then
// connected to the IP that was checked, so a name that changes its answer afterwards (DNS rebinding) cannot reach anything else. https stays end to end between the
// browser and the site (CONNECT tunnel): the proxy never sees or alters the content.
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import { isPublicIp } from './guard.mjs';

const registry = new WeakMap();
export const registerEgress = (browser, proxy) => registry.set(browser, proxy);
export const egressOf = browser => registry.get(browser);

/** Chromium flags that force every connection through the proxy and stop the browser resolving names, speaking QUIC or opening direct UDP (WebRTC) on its own. */
export const egressLaunchArgs = proxy => [
  `--proxy-server=http://127.0.0.1:${proxy.port}`,
  '--proxy-bypass-list=<-loopback>',                                  // loopback is NOT exempt: it goes through the proxy and is refused there
  '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
  '--disable-quic',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--disable-features=NetworkService:NetworkServiceSandbox',         // placeholder-free: keeps default network service behaviour explicit
].filter(a => !a.startsWith('--disable-features='));

const HOP = new Set(['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade']);

/**
 * startEgressProxy({ lookup, isAllowedIp, ports, denyHosts, connect }) -> { port, refusals, close }
 * `lookup`, `isAllowedIp` and `connect` can be replaced in tests; production uses the system resolver, the public-address rule and net.connect.
 */
export async function startEgressProxy({ lookup = dns.lookup, isAllowedIp = isPublicIp, ports = [80, 443], denyHosts = [], connect = net.connect, timeoutMs = 60_000 } = {}) {
  const refusals = [];
  const deny = new Set(denyHosts.map(h => h.toLowerCase()));
  const sockets = new Set();

  /** Returns the IP to connect to, or throws { reason, status }. */
  const decide = async (rawHost, port) => {
    const host = rawHost.replace(/^\[|\]$/g, '').toLowerCase();
    const no = (reason, status = 403) => { refusals.push({ host, port, reason, at: new Date().toISOString() }); throw Object.assign(new Error(reason), { reason, status }); };
    if (!host || host === 'localhost' || host.endsWith('.localhost') || deny.has(host)) no('not-allowed');
    if (!ports.includes(port)) no('not-allowed');
    if (net.isIP(host)) { if (!isAllowedIp(host)) no('not-allowed'); return host; }
    let answers;
    try { answers = await lookup(host, { all: true }); } catch (e) { no(e?.code === 'ENOTFOUND' || e?.code === 'ENODATA' ? 'not-found' : 'lookup-failed', 502); }
    if (!answers?.length || answers.some(a => !isAllowedIp(a.address))) no('not-allowed');
    return answers[0].address;
  };
  const refuse = (target, e) => {
    const status = e.status ?? 502;
    const head = `HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : 'Bad Gateway'}\r\nX-Egress-Refused: ${e.reason ?? 'error'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`;
    if (target.writeHead) { target.writeHead(status, { 'X-Egress-Refused': e.reason ?? 'error', Connection: 'close', 'Content-Length': 0 }); target.end(); } else { target.end(head); }
  };

  const server = http.createServer(async (req, res) => {
    let u;
    try { u = new URL(req.url); } catch { res.writeHead(400, { Connection: 'close' }); return res.end(); }
    if (u.protocol !== 'http:') { res.writeHead(400, { Connection: 'close' }); return res.end(); }
    try {
      const port = Number(u.port || 80);
      const ip = await decide(u.hostname, port);
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !HOP.has(k)));
      const agent = new http.Agent({ keepAlive: false });
      agent.createConnection = () => connect({ host: ip, port });                           // the checked IP, never the name
      const up = http.request({ host: u.hostname, port, method: req.method, path: u.pathname + u.search, headers, agent }, pr => {
        res.writeHead(pr.statusCode, Object.fromEntries(Object.entries(pr.headers).filter(([k]) => !HOP.has(k)))); pr.pipe(res);
      });
      up.setTimeout(timeoutMs, () => up.destroy());
      up.on('error', e => { if (process.env.EGRESS_DEBUG) console.error('upstream', e.message); if (!res.headersSent) { res.writeHead(502, { Connection: 'close' }); } res.end(); });
      req.pipe(up);
    } catch (e) { refuse(res, e); }
  });
  server.on('connect', async (req, client, head) => {
    client.on('error', () => {});
    let target;
    try { target = new URL(`http://${req.url}`); } catch { return client.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); }
    try {
      const port = Number(target.port || 443);
      const ip = await decide(target.hostname, port);
      const up = connect({ host: ip, port });
      sockets.add(up);
      up.setTimeout(timeoutMs, () => up.destroy());
      up.once('connect', () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); if (head?.length) up.write(head); up.pipe(client); client.pipe(up); });
      up.on('error', () => { if (!client.destroyed) client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n'); });
      client.on('close', () => up.destroy());
    } catch (e) { refuse(client, e); }
  });
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, refusals, close: () => new Promise(r => { for (const s of sockets) s.destroy(); server.close(() => r()); }) };
}

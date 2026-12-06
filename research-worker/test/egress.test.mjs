// Network-level protection. Every connection the browser makes goes through a local egress proxy that resolves each name once, refuses anything that is not a public
// http(s) destination on port 80/443, and connects to the IP it checked (so a name cannot change its answer between the check and the connection).
// "Never contacted" is proved two ways: the proxy's connect function records every connection it is asked to make, and a canary server on loopback counts any hit
// that reaches it by any other route (a browser that bypassed the proxy would hit it).
import http from 'node:http';
import net from 'node:net';
import { chromium } from 'playwright-core';
import { egressLaunchArgs, egressOf, registerEgress, startEgressProxy } from '../src/egress.mjs';
import { withGuardedPage } from '../src/page.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };

const PUBLIC_IP = '93.184.216.34';   // looks public to the real policy; the test connect() sends it to the local fixture
let canaryHits = [];
const canary = http.createServer((req, res) => { canaryHits.push(req.url); res.end('canary'); });
await new Promise(r => canary.listen(0, '127.0.0.1', r));
const F = canary.address().port;

const fixtureHits = [];
const fixture = http.createServer((req, res) => {
  fixtureHits.push({ url: req.url, mode: req.headers.accept });
  res.setHeader('content-type', 'text/html');
  if (req.url === '/redir') { res.statusCode = 302; res.setHeader('location', `http://127.0.0.1:${F}/redirected`); res.end(); }
  else if (req.url === '/redir-name') { res.statusCode = 302; res.setHeader('location', 'http://internal.test/'); res.end(); }
  else if (req.url === '/meta') res.end('<meta http-equiv="refresh" content="0;url=http://internal.test/meta"><body>x</body>');
  else if (req.url === '/attack') res.end(`<body>attack<img src="http://127.0.0.1:${F}/img"><script src="http://internal.test/x.js"></script><iframe src="http://metadata.test/"></iframe>
    <link rel="stylesheet" href="http://127.0.0.1:${F}/css"><script>
    fetch('http://127.0.0.1:${F}/fetch').catch(()=>{}); navigator.sendBeacon('http://127.0.0.1:${F}/beacon','x');
    try { new WebSocket('ws://127.0.0.1:${F}/ws'); } catch (e) {} window.open('http://127.0.0.1:${F}/popup');
    try { navigator.serviceWorker.register('/sw.js'); } catch (e) {}
    </script></body>`);
  else if (req.url === '/sw.js') res.end('self.addEventListener("fetch",e=>{})');
  else res.end('<title>fixture-ok</title><body>fixture-ok</body>');
});
await new Promise(r => fixture.listen(0, '127.0.0.1', r));
const FP = fixture.address().port;

const attempts = [];
const connect = ({ host, port }) => { attempts.push(`${host}:${port}`); return net.connect({ host: '127.0.0.1', port: host === PUBLIC_IP ? FP : 1 }); };   // a forbidden attempt would still be recorded above
let lookups = 0, flip = 0;
const NAMES = { 'allowed.test': [PUBLIC_IP], 'internal.test': ['10.0.0.5'], 'metadata.test': ['169.254.169.254'], 'mixed.test': [PUBLIC_IP, '10.0.0.5'], 'v6.test': ['::1'], 'crm.test': [PUBLIC_IP] };
const lookup = async (host) => {
  lookups++;
  if (host === 'rebind.test') return [{ address: flip++ % 2 === 0 ? PUBLIC_IP : '127.0.0.1', family: 4 }];   // answers differently on every lookup
  const a = NAMES[host]; if (!a) throw Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
  return a.map(address => ({ address, family: address.includes(':') ? 6 : 4 }));
};
const proxy = await startEgressProxy({ lookup, connect, denyHosts: ['crm.test'] });
const forbiddenAttempts = () => attempts.filter(a => !a.startsWith(PUBLIC_IP + ':'));

// ---- the proxy itself, spoken to directly (CONNECT for https, absolute-form for http)
const ask = (raw, { wait = 400 } = {}) => new Promise(resolve => {
  const s = net.connect(proxy.port, '127.0.0.1'); let out = '';
  s.on('data', d => { out += d; }); s.on('error', () => {}); s.write(raw);
  setTimeout(() => { s.destroy(); resolve(out); }, wait);
});
let r = await ask(`CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\nGET /x HTTP/1.0\r\nHost: allowed.test\r\n\r\n`);
check(/^HTTP\/1\.1 200/.test(r) && /fixture-ok/.test(r), 'an https tunnel to a public name is opened and its traffic passes', r);
check(attempts[0] === `${PUBLIC_IP}:443`, 'the connection goes to the IP that was checked, not to the name', attempts);
const before = lookups;
await ask(`CONNECT allowed.test:443 HTTP/1.1\r\nHost: allowed.test:443\r\n\r\n`);
check(lookups - before === 1, 'a name is resolved once per connection (nothing resolves it again afterwards)', lookups - before);
attempts.length = 0;
for (const target of ['internal.test:443', 'metadata.test:80', '127.0.0.1:' + F, '127.0.0.1:443', '[::1]:443', 'v6.test:443', '169.254.169.254:80', '10.1.2.3:443', '192.168.0.1:80', 'mixed.test:443', 'localhost:443', 'app.localhost:443', 'allowed.test:22', 'allowed.test:8080', 'nope.test:443', 'crm.test:443', '0.0.0.0:80', '[::ffff:127.0.0.1]:443']) {
  r = await ask(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`, { wait: 250 });
  check(/^HTTP\/1\.1 (403|502)/.test(r) && !/200 Connection/.test(r), `a tunnel to ${target} is refused`, r);
}
check(attempts.length === 0 && canaryHits.length === 0, 'none of those refused destinations was ever connected to', { attempts, canaryHits });
r = await ask(`GET http://allowed.test/ HTTP/1.1\r\nHost: allowed.test\r\nConnection: close\r\n\r\n`);
check(/^HTTP\/1\.1 200/.test(r) && /fixture-ok/.test(r), 'a plain http request to a public name is forwarded', r);
attempts.length = 0;
for (const url of ['http://internal.test/', `http://127.0.0.1:${F}/`, 'http://metadata.test/latest/meta-data/', 'http://[::1]/', 'http://localhost/', 'http://crm.test/']) {
  r = await ask(`GET ${url} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, { wait: 250 });
  check(/^HTTP\/1\.1 403/.test(r), `a plain request to ${url} is refused`, r);
}
r = await ask(`GET /relative HTTP/1.1\r\nHost: x\r\n\r\n`, { wait: 250 });
check(/^HTTP\/1\.1 400/.test(r), 'a request that is not an absolute http address is refused');
r = await ask(`GET ftp://allowed.test/ HTTP/1.1\r\nHost: x\r\n\r\n`, { wait: 250 });
check(/^HTTP\/1\.1 (400|403)/.test(r), 'an unsafe protocol is refused');
check(attempts.length === 0 && canaryHits.length === 0, 'no refused plain request reached anything', { attempts, canaryHits });
// DNS rebinding: the first answer is public and the second is loopback. The proxy asks once and connects to what it checked.
attempts.length = 0; flip = 0;
r = await ask(`GET http://rebind.test/ HTTP/1.1\r\nHost: rebind.test\r\nConnection: close\r\n\r\n`);
check(/^HTTP\/1\.1 200/.test(r) && attempts.join() === `${PUBLIC_IP}:80` && canaryHits.length === 0, 'a name that changes its answer between lookups still connects only to the address that was checked', { attempts, r: r.slice(0, 40) });
flip = 1; attempts.length = 0;
r = await ask(`GET http://rebind.test/ HTTP/1.1\r\nHost: rebind.test\r\nConnection: close\r\n\r\n`, { wait: 250 });
check(/^HTTP\/1\.1 403/.test(r) && attempts.length === 0, 'and when the answer that is checked is loopback the request is refused outright', { attempts, r: r.slice(0, 40) });

// ---- a real Chromium that can only reach the network through the proxy
const browser = await chromium.launch({ headless: true, args: egressLaunchArgs(proxy) });
registerEgress(browser, proxy);
check(egressOf(browser) === proxy, 'the browser is registered with its proxy');
const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false });
const popups = []; context.on('page', p => popups.push(p));
const page = await context.newPage();
attempts.length = 0; canaryHits = []; proxy.refusals.length = 0;
await page.goto('http://allowed.test/attack', { timeout: 15000 }).catch(() => {});
await page.waitForTimeout(2500);
check(fixtureHits.some(h => h.url === '/attack' && /signed-exchange/.test(h.mode ?? '')), "the allowed page is loaded by the browser's own network stack, as a visitor's would be", fixtureHits);
check(canaryHits.length === 0, 'image, script, stylesheet, iframe, fetch, beacon, WebSocket and popup requests to loopback never reached it', canaryHits);
check(forbiddenAttempts().length === 0, 'the proxy was never asked to connect anywhere forbidden', attempts);
check(proxy.refusals.length >= 5, 'the proxy refused those requests and recorded each refusal', proxy.refusals.map(x => x.host));
for (const [path, label] of [['/redir', 'a redirect to loopback'], ['/redir-name', 'a redirect to a name that resolves to a private address'], ['/meta', 'a meta refresh to a private name']]) {
  attempts.length = 0; canaryHits = [];
  await page.goto(`http://allowed.test${path}`, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(1200);
  check(canaryHits.length === 0 && forbiddenAttempts().length === 0, `${label} is refused before anything is contacted`, { attempts, canaryHits });
}
for (const url of [`http://127.0.0.1:${F}/direct`, `http://2130706433:${F}/decimal`, 'http://[::1]/v6', 'http://localhost/', 'http://169.254.169.254/latest/meta-data/', 'http://metadata.google.internal/', 'ftp://allowed.test/']) {
  attempts.length = 0; canaryHits = [];
  const res = await page.goto(url, { timeout: 6000 }).then(r => ({ ok: !!r && r.ok(), body: '' }), e => ({ ok: false, err: String(e.message).slice(0, 60) }));
  check(!res.ok && canaryHits.length === 0 && forbiddenAttempts().length === 0, `navigating to ${url.slice(0, 50)} fails and contacts nothing`, { res, attempts, canaryHits });
}
const sw = await page.evaluate(() => !!navigator.serviceWorker?.controller).catch(() => false);
check(sw === false, 'no service worker takes over requests');
await context.close();

// ---- the page opener in proxy mode
let out = await withGuardedPage(browser, 'http://allowed.test/', { guard: async () => {} }, async ({ page, status }) => ({ status, title: await page.title() }));
check(out.status === 200 && out.title === 'fixture-ok', 'the page opener loads a public page through the proxy');
canaryHits = [];
out = await withGuardedPage(browser, `http://127.0.0.1:${F}/`, { guard: async () => {} }, async () => 'loaded');
check(out.failed === 'This address is not allowed.' && canaryHits.length === 0, 'a refused address is reported in plain words and nothing is contacted even when the earlier check is missing', out);
out = await withGuardedPage(browser, 'http://allowed.test/redir-name', { guard: async () => {} }, async () => 'loaded');
check(out.failed === 'This address is not allowed.', 'a redirect refused by the proxy is reported as "not allowed", not as a broken page', out);
for (const bad of ['file:///C:/Windows/win.ini', 'ftp://allowed.test/', 'javascript:alert(1)', 'data:text/html,x', 'chrome://version']) {
  out = await withGuardedPage(browser, bad, { guard: async () => {} }, async () => 'loaded');
  check(out.failed === 'This address is not allowed.', `the page opener itself refuses ${bad.slice(0, 20)}, whatever guard it is given`, out);
}
out = await withGuardedPage(browser, 'http://nope.test/', { guard: async () => {} }, async () => 'loaded');
check(typeof out.failed === 'string' && out.failed !== 'This address is not allowed.', 'a name that does not exist is not called "not allowed"', out);
check(browser.contexts().length === 0, 'every browser context is closed');

await browser.close(); await proxy.close(); canary.close(); fixture.close();
console.log(`${passed} egress checks passed`);
process.exit(0);

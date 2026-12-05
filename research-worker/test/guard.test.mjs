// Address guard: the worker visits addresses typed by people and found on untrusted pages, so private and internal targets are refused before any request.
import { assertPublicUrl, isPublicIp } from '../src/guard.mjs';

let passed = 0;
const check = (ok, label, extra) => { if (!ok) { console.error('FAILED:', label, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); } passed++; console.log('ok -', label); };
const refused = async (url, lookup) => { try { await assertPublicUrl(url, { lookup }); return false; } catch (e) { return /not allowed/i.test(e.message); } };
const dnsTo = ip => async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }];

for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', 'ff02::1', '::ffff:7f00:1', '::ffff:a00:1', '::ffff:a9fe:a9fe', '::ffff:c0a8:1', '0:0:0:0:0:ffff:7f00:1', '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2002:a9fe:a9fe::', '::7f00:1', '2001:db8::1', 'fe80::1%eth0']) {
  check(isPublicIp(ip) === false, `${ip} is not public`);
}
for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '2606:2800:220:1:248:1893:25c8:1946', '::ffff:5db8:d822', '64:ff9b::5db8:d822']) check(isPublicIp(ip) === true, `${ip} is public`);

check(await refused('http://localhost/'), 'localhost is refused');
check(await refused('http://127.0.0.1:3000/'), 'a loopback address is refused');
check(await refused('http://[::1]/'), 'an IPv6 loopback is refused');
check(await refused('http://169.254.169.254/latest/meta-data/'), 'the cloud metadata address is refused');
check(await refused('file:///C:/Windows/win.ini'), 'a file address is refused');
check(await refused('ftp://example.com/'), 'an address that is not http or https is refused');
check(await refused('https://user:pass@example.com/'), 'an address with a login in it is refused');
check(await refused('https://example.com:22/'), 'an unusual port is refused');
check(await refused('https://intranet.example/', dnsTo('10.0.0.5')), 'a name that resolves to a private address is refused');
check(await refused('https://mixed.example/', async () => [{ address: '93.184.216.34', family: 4 }, { address: '192.168.0.9', family: 4 }]), 'a name with ANY private answer is refused');
const lookupFails = code => async () => { throw Object.assign(new Error(`getaddrinfo ${code} nowhere.example`), { code }); };
const why = async (url, lookup) => { try { await assertPublicUrl(url, { lookup }); return null; } catch (e) { return e; } };
let e1 = await why('https://nowhere.example/', lookupFails('ENOTFOUND'));
check(e1 && e1.name === 'AddressError' && e1.message === 'The address was not found.', 'a name that does not exist is refused and says it was not found, not that it is "not allowed"', e1?.message);
let e2 = await why('https://nowhere.example/', lookupFails('EAI_AGAIN'));
check(e2 && e2.name === 'AddressError' && /looked up right now/.test(e2.message) && !/getaddrinfo|EAI_AGAIN/.test(e2.message), 'a temporary lookup failure is refused with its own plain message, without technical text', e2?.message);
let e3 = await why('http://127.0.0.1/', undefined);
check(e3 && e3.name === 'AddressError' && e3.message === 'This address is not allowed.', 'a blocked address still says it is not allowed');
check(await refused('not a url'), 'text that is not an address is refused');
await assertPublicUrl('https://example.com/path?q=1', { lookup: dnsTo('93.184.216.34') });
check(true, 'a public address passes');
await assertPublicUrl('http://example.com:8080/', { lookup: dnsTo('93.184.216.34') }).then(() => check(false, 'port 8080 should be refused'), () => check(true, 'only ports 80 and 443 are allowed'));

console.log(`${passed} guard checks passed`);

// Address guard: only public web addresses may be visited. Checked before the first request and again for every redirect and every page request.
// shortcut: the name is resolved here and again by the browser, so a name that changes its answer between the two (DNS rebinding) is not caught;
// run the worker on a machine with no internal services to protect, or add a pinned-IP proxy before moving it to a server.
import dns from 'node:dns/promises';
import net from 'node:net';

const NOT_ALLOWED = 'This address is not allowed.';
/** Every refusal is an AddressError carrying a message that is safe to show: blocked, not found, or could not be looked up. */
const refuse = message => Object.assign(new Error(message), { name: 'AddressError' });
const PORTS = new Set(['', '80', '443']);

const inV4 = (ip, base, bits) => {
  const n = s => s.split('.').reduce((a, o) => (a << 8n) + BigInt(o), 0n);
  const mask = ((1n << 32n) - 1n) ^ ((1n << BigInt(32 - bits)) - 1n);
  return (n(ip) & mask) === (n(base) & mask);
};
const V4_BLOCKED = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]];

/** The eight 16-bit groups of an IPv6 address (any spelling: "::" runs, dotted IPv4 tail, zone id), or null. */
function v6groups(ip) {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) { const o = dotted[1].split('.').map(Number); s = s.slice(0, -dotted[1].length) + ((o[0] << 8) | o[1]).toString(16) + ':' + ((o[2] << 8) | o[3]).toString(16); }
  const [head, tail, extra] = s.split('::');
  if (extra !== undefined) return null;
  const a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const fill = tail === undefined ? [] : Array(8 - a.length - b.length).fill('0');
  const g = [...a, ...fill, ...b].map(x => parseInt(x || '0', 16));
  return g.length === 8 && g.every(x => x >= 0 && x <= 0xffff) ? g : null;
}
const v4of = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

export function isPublicIp(ip) {
  const kind = net.isIP(ip);
  if (kind === 4) return !V4_BLOCKED.some(([b, bits]) => inV4(ip, b, bits));
  if (kind === 6) {
    const g = v6groups(ip);
    if (!g) return false;
    const zero = n => g.slice(0, n).every(x => x === 0);
    if (zero(5) && g[5] === 0xffff) return isPublicIp(v4of(g[6], g[7]));                  // ::ffff:a.b.c.d, in dotted or hex spelling
    if (zero(6)) return false;                                                          // ::, ::1 and the old IPv4-compatible ::a.b.c.d
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)) return isPublicIp(v4of(g[6], g[7]));   // NAT64 64:ff9b::/96
    if (g[0] === 0x2002) return isPublicIp(v4of(g[1], g[2]));                           // 6to4 carries an IPv4 address
    if (g[0] === 0x2001 && g[1] === 0x0db8) return false;                               // documentation
    if (g[0] === 0x0100 && g.slice(1, 4).every(x => x === 0)) return false;             // discard 100::/64
    if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) return false;   // unique local, link local, site local, multicast
    return true;
  }
  return false;
}

/** Throws an AddressError ("This address is not allowed." for a blocked one) unless the address is http(s) on a normal port, has no login in it, and every IP its name resolves to is public. */
export async function assertPublicUrl(raw, { lookup = dns.lookup } = {}) {
  let u;
  try { u = new URL(raw); } catch { throw refuse(NOT_ALLOWED); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw refuse(NOT_ALLOWED);
  if (u.username || u.password || !PORTS.has(u.port)) throw refuse(NOT_ALLOWED);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host.toLowerCase() === 'localhost' || host.toLowerCase().endsWith('.localhost')) throw refuse(NOT_ALLOWED);
  if (net.isIP(host)) { if (!isPublicIp(host)) throw refuse(NOT_ALLOWED); return u; }
  let answers;
  try { answers = await lookup(host, { all: true }); } catch (e) {
    // A name that does not exist is not "blocked": say so plainly. Any other lookup failure (a DNS server that did not answer) is a temporary problem.
    throw refuse(e?.code === 'ENOTFOUND' || e?.code === 'ENODATA' ? 'The address was not found.' : 'The address could not be looked up right now.');
  }
  if (!answers.length || answers.some(a => !isPublicIp(a.address))) throw refuse(NOT_ALLOWED);
  return u;
}

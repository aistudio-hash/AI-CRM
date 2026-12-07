/**
 * The CRM's API as one local process for a load test (scripts/load/local-load.sh): the real server code (server/app.ts) on a port, talking
 * to a local PostgREST + PostgreSQL through the test gateway. Prints the port and a tokens file for scripts/load/load-test.mjs.
 * Local only: it signs its own test tokens with the local test secret and switches the per-person rate limits off for the run.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import pg from 'pg';

const SECRET = process.env.JWT_SECRET!;
const sign = (payload: Record<string, unknown>) => {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = enc({ alg: 'HS256', typ: 'JWT' });
  const body = enc({ iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 6 * 3600, ...payload });
  return `${head}.${body}.${crypto.createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url')}`;
};
process.env.SUPABASE_URL = process.env.GATEWAY_URL;
process.env.SUPABASE_ANON_KEY = sign({ role: 'anon' });
process.env.SUPABASE_SERVICE_ROLE_KEY = sign({ role: 'service_role' });
// many simulated people share a few test accounts: the per-person limits would otherwise be what is measured
process.env.RATE_LIMIT_IP_PER_MIN = '1000000';
process.env.RATE_LIMIT_USER_PER_MIN = '1000000';
process.env.API_ACCESS_LOG = 'off';

const { handleApiRequest } = await import('../../server/app.js');
const db = new pg.Pool();
const people = (await db.query(`select p.id, p.role from public.profiles p where p.status = 'ACTIVE' order by p.role, p.id limit 60`)).rows as { id: string; role: string }[];
await db.end();
writeFileSync(process.env.TOKENS_OUT!, JSON.stringify(people.map(p => ({ name: `${p.role}:${p.id.slice(0, 8)}`, token: sign({ sub: p.id, role: 'authenticated' }) }))));
const server = http.createServer((req, res) => void handleApiRequest(req, res));
server.listen(Number(process.env.API_PORT), '127.0.0.1', () => console.log(`api listening on ${process.env.API_PORT} with ${people.length} test accounts`));

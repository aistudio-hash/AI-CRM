// Sales leads bulk upload from a Google Sheet (docs/SALES_LEADS_SHEETS_UPLOAD.md): the row rules, the failed-rows CSV, the request schemas and
// the Apps Script itself (docs/sales-sheets/AmuwaCrmLeadUpload.gs), run here against a fake spreadsheet and a fake CRM.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { bulkRowsForDatabase, csvCell, failedRowsCsv, prepareBulkRows } from '../../server/salesAutomation/bulk';
import { salesLeadsBulkBodySchema, salesLeadsBulkValidateBodySchema, salesLeadsBulkImportsQuerySchema } from '../../shared/validation';

let passed = 0;
const check = (cond: unknown, msg: string, detail?: unknown) => {
  if (!cond) {
    console.error('FAILED:', msg, detail === undefined ? '' : JSON.stringify(detail).slice(0, 1200));
    process.exit(1);
  }
  passed++;
  console.log('ok -', msg);
};

const row = (o: Record<string, unknown> = {}) => ({
  row: 2, customer_name: 'Asha Rao', business_name: 'Rao Traders', mobile: '+91 98765 43211', whatsapp: '', email: '', city: '', business_address: '',
  business_category: '', lead_source: '', assigned_employee_email: '', department: '', website: '', notes: '', interested_services: '', ...o
}) as never;

// ---- the row rules (the Add Lead rules, reported against the row)
let p = prepareBulkRows([row()])[0];
check(p.problem === null && p.phone === '+91 98765 43211' && p.name === 'Asha Rao' && p.company === 'Rao Traders', 'a good row (the database stores the mobile as 10 digits)');
check(prepareBulkRows([row({ customer_name: '' })])[0].problem?.includes('Customer name is required') === true, 'no name: the row is invalid, with the reason');
check(prepareBulkRows([row({ business_name: ' ' })])[0].problem?.includes('Business name is required') === true, 'no business name: invalid');
check(/mobile/i.test(prepareBulkRows([row({ mobile: '12345' })])[0].problem ?? ''), 'a bad mobile number: invalid');
check(/mail/i.test(prepareBulkRows([row({ email: 'nope' })])[0].problem ?? ''), 'a bad e-mail: invalid');
check(prepareBulkRows([row({ email: 'ASHA@Example.com' })])[0].email === 'asha@example.com', 'an e-mail is lower-cased');
check(prepareBulkRows([row({ whatsapp: '98765 43212' })])[0].problem === null, 'a WhatsApp number with a space is accepted');
check(/whatsapp|mobile/i.test(prepareBulkRows([row({ whatsapp: 'abc' })])[0].problem ?? ''), 'a bad WhatsApp number: invalid');
check(prepareBulkRows([row({ website: 'www.rao.example.com' })])[0].problem === null && /website/i.test(prepareBulkRows([row({ website: 'not a site' })])[0].problem ?? ''), 'a website must look like a web address');
check(prepareBulkRows([row({ business_address: 'x'.repeat(501) })])[0].problem !== null, 'an address over 500 characters: invalid');
check(JSON.stringify(prepareBulkRows([row({ interested_services: 'AI_CRM; Starter Package,AI_CRM' })])[0].services) === '["AI_CRM","Starter Package"]', 'services: split on ; or , with no repeats');
check(prepareBulkRows([row({ customer_name: 'Asha\u0000 Rao\u0007' })])[0].name === 'Asha Rao', 'control characters are removed');
const db = bulkRowsForDatabase(prepareBulkRows([row({ assigned_employee_email: 'a@b.co', department: 'Sales A', website: 'rao.example.com', notes: 'hi' })]))[0] as Record<string, unknown>;
check(db.assignee === 'a@b.co' && db.department === 'Sales A' && db.website === 'rao.example.com' && db.notes === 'hi' && db.problem === null && 'leadSource' in db, 'the database call carries the names the function reads');

// ---- the failed-rows CSV
check(csvCell('=HYPERLINK("x")') === `"'=HYPERLINK(""x"")"` && csvCell('+91 9') === "'+91 9" && csvCell('-1') === "'-1" && csvCell('@a') === "'@a", 'a cell that would run as a formula is written as text');
check(csvCell('a,b') === '"a,b"' && csvCell('say "hi"') === '"say ""hi"""' && csvCell(null) === '' && csvCell(['a', 'b']) === 'a; b', 'quotes, commas, empty values and lists');
const csv = failedRowsCsv([
  { row: 2, status: 'CREATED', message: null },
  { row: 3, status: 'DUPLICATE', message: 'Already in the CRM', data: { name: 'Asha', phone: '9876543211', rawNotes: 'n1', services: ['AI_CRM', 'X'] } },
  { row: 4, status: 'INVALID', message: '=bad', data: { name: '=cmd' } }
]);
const lines = csv.replace('\uFEFF', '').trim().split('\r\n');
check(csv.startsWith('\uFEFF') && lines.length === 3 && lines[0].startsWith('Sheet Row,Result,Reason,Customer Name,Business Name,Mobile Number'), 'the CSV has a header and only the rows that were not created');
check(lines[1].startsWith('3,DUPLICATE,Already in the CRM,Asha') && lines[1].includes('n1') && lines[1].includes('AI_CRM; X'), 'a failed row keeps its values, notes and services to fix and send again');
check(lines[2].includes("'=bad") && lines[2].includes("'=cmd"), 'the CSV cannot carry a formula');

// ---- the request schemas
const ok = (s: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) => s.safeParse(v).success;
const good = { batch_id: 'sheet-0123456789', leads: [{ row: 2, customer_name: 'A', business_name: 'B', mobile: '9876543211' }] };
check(ok(salesLeadsBulkBodySchema, good) && ok(salesLeadsBulkBodySchema, { ...good, file_name: 'Leads' }), 'a request: batch_id and leads');
check(!ok(salesLeadsBulkBodySchema, { leads: good.leads }) && !ok(salesLeadsBulkBodySchema, { ...good, batch_id: 'short' }) && !ok(salesLeadsBulkBodySchema, { ...good, batch_id: 'has space here' }), 'batch_id is required, 8 to 64 safe characters');
check(!ok(salesLeadsBulkBodySchema, { ...good, leads: [] }), 'no leads: refused');
check(!ok(salesLeadsBulkBodySchema, { ...good, leads: Array.from({ length: 501 }, (_, i) => ({ row: i + 1 })) }) && ok(salesLeadsBulkBodySchema, { ...good, leads: Array.from({ length: 500 }, (_, i) => ({ row: i + 1 })) }), 'at most 500 leads');
check(!ok(salesLeadsBulkBodySchema, { ...good, leads: [{ row: 2 }, { row: 2 }] }), 'a row number twice: refused');
check(!ok(salesLeadsBulkBodySchema, { ...good, extra: 1 }) && !ok(salesLeadsBulkBodySchema, { ...good, leads: [{ row: 2, ownerId: 'x' }] }), 'unknown fields are refused: an owner or department id cannot be sent');
check(ok(salesLeadsBulkBodySchema, { ...good, leads: [{ row: 2, mobile: 9876543211 }] }), 'a number in a cell is accepted (a sheet gives numbers)');
check(ok(salesLeadsBulkValidateBodySchema, { leads: good.leads }) && !ok(salesLeadsBulkValidateBodySchema, { leads: [] }), 'the preview needs no batch_id');
check(ok(salesLeadsBulkImportsQuerySchema, { page: '2', limit: '10' }) && !ok(salesLeadsBulkImportsQuerySchema, { limit: '1000' }) && !ok(salesLeadsBulkImportsQuerySchema, { x: '1' }), 'the history query');

// ---- the Apps Script, against a fake sheet and a fake CRM -----------------------------------------------------------------------------------
const source = readFileSync('docs/sales-sheets/AmuwaCrmLeadUpload.gs', 'utf8');
const HEADERS = ['Customer Name *', 'Business Name *', 'Mobile Number *', 'WhatsApp Number', 'Email', 'City', 'Business Address', 'Business Category', 'Lead Source', 'Assigned Employee Email', 'Department', 'Website', 'Notes', 'Interested Services'];

function makeWorld(cells: string[][]) {
  const grid: string[][] = cells.map(r => r.slice());
  const bg: string[][] = [];
  const alerts: { title: string; text: string; all: string }[] = [];
  const prompts: string[] = [];
  const answers: { yes: boolean } = { yes: true };
  const requests: { method: string; url: string; headers: Record<string, string>; body: any }[] = [];
  const props: Record<string, string> = {};
  const sleeps: number[] = [];
  const fetchQueue: ((req: any) => { code: number; json: unknown }) [] = [];
  let server: (req: { method: string; path: string; body: any }) => { code: number; json: unknown } = () => ({ code: 500, json: {} });
  const width = () => Math.max(0, ...grid.map(r => r.length));
  const cell = (r: number, c: number) => (grid[r - 1] && grid[r - 1][c - 1]) ?? '';
  const put = (r: number, c: number, v: unknown) => { while (grid.length < r) grid.push([]); const row = grid[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v === null || v === undefined ? '' : String(v); };
  const range = (r: number, c: number, nr = 1, nc = 1) => {
    const self: any = {
      getDisplayValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cell(r + i, c + j))),
      getValues: () => self.getDisplayValues(),
      getBackgrounds: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (bg[r + i - 1] && bg[r + i - 1][c + j - 1]) || '#ffffff')),
      setValues: (v: unknown[][]) => { v.forEach((row, i) => row.forEach((x, j) => put(r + i, c + j, x))); return self; },
      setValue: (v: unknown) => { put(r, c, v); return self; },
      setBackgrounds: (v: string[][]) => { v.forEach((row, i) => row.forEach((x, j) => { (bg[r + i - 1] ||= [])[c + j - 1] = x; })); return self; },
      setBackground: () => self, setFontWeight: () => self, setNumberFormat: () => self
    };
    return self;
  };
  const sheet = { getLastRow: () => grid.length, getLastColumn: () => width(), getRange: range, setFrozenRows: () => undefined, getParent: () => ({ getName: () => 'Test sheet' }) };
  const ui = {
    Button: { YES: 'YES', NO: 'NO', OK: 'OK', CANCEL: 'CANCEL' }, ButtonSet: { YES_NO: 'YES_NO', OK: 'OK', OK_CANCEL: 'OK_CANCEL' },
    alert: (title: string, text?: unknown) => { alerts.push({ title, text: typeof text === 'string' ? text : '', all: `${title}\n${typeof text === 'string' ? text : ''}` }); return answers.yes ? 'YES' : 'NO'; },
    prompt: (title: string) => { prompts.push(title); return { getSelectedButton: () => 'OK', getResponseText: () => (nextPrompts.shift() ?? '') }; }
  };
  const nextPrompts: string[] = [];
  const ctx: any = {
    SpreadsheetApp: { getUi: () => ui, getActiveSpreadsheet: () => ({ getSheetByName: (n: string) => (n === 'Leads' ? sheet : null), insertSheet: () => sheet }) },
    PropertiesService: { getUserProperties: () => ({ getProperty: (k: string) => props[k] ?? null, setProperty: (k: string, v: string) => { props[k] = v; } }) },
    LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    Utilities: {
      DigestAlgorithm: { MD5: 'MD5' }, Charset: { UTF_8: 'UTF-8' },
      computeDigest: (_a: string, s: string) => Array.from(createHash('md5').update(s).digest()).map(b => (b > 127 ? b - 256 : b)),
      sleep: (ms: number) => { sleeps.push(ms); }
    },
    UrlFetchApp: {
      fetch: (url: string, opts: any) => {
        const body = opts.payload ? JSON.parse(opts.payload) : undefined;
        requests.push({ method: opts.method, url, headers: opts.headers, body });
        const path = url.replace('https://crm.example.com/api/v1/sales-automation', '');
        const next = fetchQueue.shift();
        const r = next ? next({ method: opts.method, path, body }) : server({ method: opts.method, path, body });
        return { getResponseCode: () => r.code, getContentText: () => JSON.stringify(r.json) };
      }
    },
    JSON, Math, Date, String, Number, Array, Object
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  return { ctx, grid, bg, alerts, prompts, answers, requests, props, sleeps, fetchQueue, nextPrompts, setServer: (f: typeof server) => { server = f; }, cell };
}

const KEY = `sak_${'a1B2c3D4e5'.repeat(4)}abc`;
// the fake CRM: a mobile ending 1 is new, 2 is a duplicate, 3 is invalid
const crm = (req: { method: string; path: string; body: any }) => {
  if (req.method === 'get' && req.path === '/departments') return { code: 200, json: { success: true, data: [{ department_name: 'Sales One' }] } };
  if (req.method === 'post' && (req.path === '/leads/bulk/validate' || req.path === '/leads/bulk')) {
    const dry = req.path.endsWith('validate');
    const results = req.body.leads.map((l: any) => {
      const last = String(l.mobile).slice(-1);
      return last === '1' ? { row: l.row, status: dry ? 'READY' : 'CREATED', message: null, lead_code: dry ? undefined : `CUS-${String(l.row).padStart(5, '0')}`, owner_name: 'Meera', assignment: dry ? undefined : { owner_name: 'Meera' } }
        : last === '2' ? { row: l.row, status: 'DUPLICATE', message: 'Already in the CRM: Old Lead (lead). The existing record was not changed.' }
        : { row: l.row, status: 'INVALID', message: 'Enter a 10-digit mobile number (with or without +91).' };
    });
    return { code: 200, json: { success: true, data: { dry_run: dry, results } } };
  }
  return { code: 404, json: { success: false, error: { code: 'NOT_FOUND', message: 'No such route.' } } };
};
const RES = ['CRM Status', 'CRM Message', 'CRM Lead ID'];
const sheetRows = [
  [...HEADERS, ...RES],
  ['Asha Rao', 'Rao Traders', '9876543211', '', '', 'Pune', '', '', '', '', '', '', '', '', '', '', ''],
  ['Old Lead', 'Old Co', '9876543212', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ['Bad Phone', 'Bad Co', '12343', '', '', '', '', '', '', '', '', '', '', '', '', '', ''],
  ['Already', 'Done Co', '9812345611', '', '', '', '', '', '', '', '', '', '', '', 'Created', 'Assigned to Meera', 'CUS-00001'],
  ['Kiran', 'Kiran Co', '9812345621', '', '', '', '', '', '', 'meera@example.com', 'Sales One', 'kiran.example.com', 'wants demo', 'AI_CRM', '', '', '']
];

{
  const w = makeWorld(sheetRows);
  // set up: the connection settings are asked for, validated and kept in the user's properties (not in the sheet)
  w.nextPrompts.push('https://crm.example.com/api/v1/sales-automation/', KEY);
  w.ctx.amuwaConnectionSettings();
  check(w.props.AMUWA_CRM_URL === 'https://crm.example.com/api/v1/sales-automation' && w.props.AMUWA_CRM_KEY === KEY, 'settings: the address (no trailing slash) and the key are kept in the user properties');
  w.nextPrompts.push('http://insecure.example.com', KEY);
  w.ctx.amuwaConnectionSettings();
  check(w.props.AMUWA_CRM_URL === 'https://crm.example.com/api/v1/sales-automation', 'settings: an address that is not https is refused');
  w.nextPrompts.push('https://crm.example.com/api/v1/sales-automation', 'not-a-key');
  w.ctx.amuwaConnectionSettings();
  check(w.props.AMUWA_CRM_KEY === KEY, 'settings: a value that is not a key is refused');

  w.setServer(crm);
  w.ctx.amuwaTestConnection();
  check(w.alerts.at(-1)!.all.startsWith('Connected') && w.alerts.at(-1)!.all.includes('Sales One'), 'test connection: lists the departments of the key');

  // check only: the CRM is asked, nothing is saved, the sheet shows what would happen
  w.requests.length = 0;
  w.ctx.amuwaCheckLeads();
  check(w.requests.length === 1 && w.requests[0].url.endsWith('/leads/bulk/validate'), 'check: one request to the preview endpoint, none to the upload endpoint');
  const sent = w.requests[0].body.leads;
  check(sent.length === 4 && sent.map((l: any) => l.row).join() === '2,3,5,7', 'empty rows are not sent; row numbers are the sheet rows', sent.map((l: any) => l.row));
  check(sent.some((l: any) => l.row === 6) === false, 'a row already "Created" is not sent');
  check(w.requests[0].headers.Authorization === `Bearer ${KEY}`, 'the key is sent as a Bearer token');
  check(!JSON.stringify(w.requests[0].body).includes(KEY), 'the key is not in the body');
  check(w.cell(2, 15) === 'Ready' && w.cell(3, 15) === 'Duplicate' && w.cell(5, 15) === 'Invalid' && w.cell(7, 15) === 'Ready', 'the sheet shows Ready, Duplicate and Invalid per row');
    check(w.cell(7, 16) === 'Will be assigned to Meera' && w.cell(3, 16).startsWith('Already in the CRM'), 'the message says who it would go to, and why a row is a duplicate');
  check(!w.grid.some(r => r.some(c => String(c).includes(KEY))), 'the key is nowhere in the sheet');
  check(w.alerts.at(-1)!.all.startsWith('Check finished') && w.alerts.at(-1)!.all.includes('Ready to upload: 2'), 'the check says nothing was saved and how many are ready');
  check(w.alerts.at(-1)!.all.includes('Row 3 (duplicate)') && w.alerts.at(-1)!.all.includes('Row 5 (invalid)'), 'it lists the duplicates and invalid rows with their row numbers');

  // upload, confirmed: the preview first, then the same rows with a batch id
  w.requests.length = 0;
  w.answers.yes = true;
  w.ctx.amuwaUploadLeads();
  const paths = w.requests.map(r => r.url.replace('https://crm.example.com/api/v1/sales-automation', ''));
  check(paths.join() === '/leads/bulk/validate,/leads/bulk', 'upload: the preview first, then the upload');
  const up = w.requests[1].body;
  check(/^sheet-[0-9a-f]{32}$/.test(up.batch_id) && up.leads.length === 4, 'the upload carries a batch id made from the rows');
  check(w.cell(2, 15) === 'Created' && w.cell(2, 17) === 'CUS-00002' && w.cell(7, 15) === 'Created' && w.cell(3, 15) === 'Duplicate' && w.cell(5, 15) === 'Invalid', 'the result of every row is written back');
  check(w.cell(2, 16) === 'Assigned to Meera', 'a created row says who got the lead');
  check(w.alerts.at(-1)!.all.includes('Leads created: 2') && w.alerts.at(-1)!.all.includes('Duplicates skipped: 1') && w.alerts.at(-1)!.all.includes('Invalid rows: 1'), 'the final summary');
  const firstBatch = up.batch_id;

  // the same upload again: created rows are not sent again; what is left is the same two rows -> the same batch id (the CRM replays it)
  w.requests.length = 0;
  w.ctx.amuwaUploadLeads();
  const again = w.requests.filter(r => r.url.endsWith('/leads/bulk/validate'))[0].body.leads.map((l: any) => l.row).join();
  check(again === '3,5', 'a second run sends only the rows that are not Created');
  check(w.requests.filter(r => r.url.endsWith('/leads/bulk')).length === 0, 'and uploads nothing when none is ready');

  // declined: nothing is uploaded
  const w2 = makeWorld(sheetRows);
  w2.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w2.props.AMUWA_CRM_KEY = KEY; w2.setServer(crm);
  w2.answers.yes = false;
  w2.ctx.amuwaUploadLeads();
  check(w2.requests.every(r => r.url.endsWith('/validate')) && w2.cell(2, 15) === 'Ready', 'if the person says No, nothing is uploaded');

  // the same rows always give the same batch id (a retry cannot create a lead twice)
  const w3 = makeWorld(sheetRows);
  w3.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w3.props.AMUWA_CRM_KEY = KEY; w3.setServer(crm);
  w3.ctx.amuwaUploadLeads();
  check(w3.requests[1].body.batch_id === firstBatch, 'the same rows give the same batch id');
}

{
  // chunks, retry and failures
  const many = [HEADERS];
  for (let i = 0; i < 5; i++) many.push([`Lead ${i}`, `Co ${i}`, `98765${i}0${i}01`, '', '', '', '', '', '', '', '', '', '', '']);
  const w = makeWorld(many);
  w.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w.props.AMUWA_CRM_KEY = KEY; w.setServer(crm);
  w.ctx.AMUWA_CHUNK_ROWS = 2;
  w.ctx.amuwaUploadLeads();
  const ups = w.requests.filter(r => r.url.endsWith('/leads/bulk'));
  check(ups.length === 3 && ups.map(r => r.body.leads.length).join() === '2,2,1', 'rows are sent in chunks');
  check(new Set(ups.map(r => r.body.batch_id)).size === 3, 'each chunk has its own batch id');
  check(w.cell(1, 15) === 'CRM Status' && w.cell(1, 16) === 'CRM Message' && w.cell(1, 17) === 'CRM Lead ID', 'a sheet without them gets the result columns after the template columns');
  check(w.grid.slice(1).every(r => r[14] === 'Created'), 'every chunk\'s rows are written back');

  // a server error is retried (same batch id), then succeeds
  const w4 = makeWorld(many.slice(0, 3));
  w4.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w4.props.AMUWA_CRM_KEY = KEY; w4.setServer(crm);
  w4.fetchQueue.push(() => crm({ method: 'post', path: '/leads/bulk/validate', body: { leads: [{ row: 2, mobile: '9876500011' }, { row: 3, mobile: '9876500021' }] } }));
  w4.fetchQueue.push(() => ({ code: 503, json: { success: false, error: { message: 'busy' } } }));
  w4.ctx.amuwaUploadLeads();
  const sends = w4.requests.filter(r => r.url.endsWith('/leads/bulk'));
  check(sends.length === 2 && sends[0].body.batch_id === sends[1].body.batch_id, 'a 503 is retried with the same batch id');
  check(w4.sleeps.length >= 1 && w4.grid.slice(1).every(r => r[14] === 'Created'), 'after the retry the rows are Created');

  // a refused key: a clear message, nothing written
  const w5 = makeWorld(many.slice(0, 3));
  w5.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w5.props.AMUWA_CRM_KEY = KEY;
  w5.setServer(() => ({ code: 401, json: { success: false, error: { code: 'UNAUTHENTICATED', message: 'A valid integration key is required.' } } }));
  w5.ctx.amuwaUploadLeads();
  check(w5.alerts.at(-1)!.all.includes('refused the key') && w5.requests.length === 1, 'a 401 is not retried and says what to do');

  // a key that may not upload
  const w6 = makeWorld(many.slice(0, 3));
  w6.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w6.props.AMUWA_CRM_KEY = KEY;
  w6.setServer(() => ({ code: 403, json: { success: false, error: { code: 'FORBIDDEN', message: 'This integration key may not upload leads. The Managing Director can switch lead upload on for it.' } } }));
  w6.ctx.amuwaUploadLeads();
  check(w6.alerts.at(-1)!.all.includes('may not upload leads'), 'a key that may not upload: the CRM\'s own message is shown');

  // no connection yet / a sheet without the required columns / an empty sheet
  const w7 = makeWorld(many.slice(0, 3));
  w7.ctx.amuwaUploadLeads();
  check(w7.alerts.at(-1)!.all.includes('not set up') && w7.requests.length === 0, 'no connection set: nothing is sent');
  const w8 = makeWorld([['Customer Name', 'City'], ['A', 'B']]);
  w8.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w8.props.AMUWA_CRM_KEY = KEY;
  w8.ctx.amuwaUploadLeads();
  check(w8.alerts.at(-1)!.all.includes('Business Name') && w8.alerts.at(-1)!.all.includes('Mobile Number') && w8.requests.length === 0, 'missing required columns are named, nothing is sent');
  const w9 = makeWorld([HEADERS]);
  w9.props.AMUWA_CRM_URL = 'https://crm.example.com/api/v1/sales-automation'; w9.props.AMUWA_CRM_KEY = KEY;
  w9.ctx.amuwaUploadLeads();
  check(w9.alerts.at(-1)!.all.includes('no lead rows') && w9.requests.length === 0, 'an empty sheet: nothing is sent');
}

// the script holds no secret and talks to nothing but the CRM
check(!/service_role|SUPABASE|supabase\.co|postgres|apikey/i.test(source), 'the script names no database, Supabase or service key');
check((source.match(/UrlFetchApp\.fetch\(/g) ?? []).length === 1, 'one place makes HTTP calls');
console.log(`=== ${passed} SALES LEADS BULK UNIT CHECKS PASSED ===`);

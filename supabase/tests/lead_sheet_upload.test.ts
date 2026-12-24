// Upload Leads from Google Sheets (docs/LEAD_SHEET_UPLOAD.md): the key's shape and hash, the request schema, how a sheet row becomes an Excel-upload row
// (so the one existing rule set decides), and the generated Apps Script run against a simulated Google Sheet: validation before any call, the menu, the
// stable import key written BEFORE sending, results written back, repeated uploads, failures shown with their real error, no secret but the upload key.
import { createHash } from 'node:crypto';
import { leadSheetKeyFrom, leadSheetKeyHash } from '../../server/services/LeadSheetService';
import { LEAD_SHEET_INPUT_COLUMNS, leadSheetRowToRaw, leadSheetUploadSchema } from '../../shared/leadSheet';
import { prepareLeadUploadRow } from '../../shared/leadUpload';
import { buildLeadSheetScript } from '../../src/lib/leadSheetScript';

let passed = 0;
const check = (cond: unknown, msg: string, detail?: unknown) => {
  if (!cond) { console.error('FAILED:', msg, detail === undefined ? '' : JSON.stringify(detail).slice(0, 900)); process.exit(1); }
  passed++;
  console.log('ok -', msg);
};

// ---------------------------------------------------------------- the server side
const key = `crmls_${'A'.repeat(43)}`;
check(leadSheetKeyFrom(`Bearer ${key}`) === key, 'a well-formed key is accepted');
for (const bad of [undefined, '', 'Bearer crmls_short', `Bearer crmss_${'A'.repeat(43)}`, `Bearer ${key}x`]) {
  let threw = false;
  try { leadSheetKeyFrom(bad); } catch { threw = true; }
  check(threw, `a malformed key (or the customer-sheet key) is refused before the database is asked (${String(bad).slice(0, 18)})`);
}
check(leadSheetKeyHash(key) === createHash('sha256').update(key).digest('hex'), 'only the SHA-256 hash of the key is used');

const row = (o: Record<string, unknown> = {}) => ({
  r: 2, importKey: 'a1b2c3d4e5f6a7b8', businessName: 'Asha Traders', contactPerson: 'Asha', phone: '+91 98290 12345', altPhone: '9000000001', email: 'asha@example.com',
  website: 'asha.example.com', address: '1 Main Road', city: 'Surat', state: 'Gujarat', country: 'India', industry: 'Retail', service: 'WhatsApp API',
  leadSource: 'referral', remarks: 'Wants a demo', department: 'Sales', assigneeEmail: '', teamLeadEmail: '', ...o
});
const ok = leadSheetUploadSchema.safeParse({ uploadId: '11111111-1111-4111-8111-111111111111', rows: [row()] });
check(ok.success, 'a normal upload is accepted', ok.success ? null : ok.error.issues);
const bad = (rows: unknown[], extra: Record<string, unknown> = {}) => leadSheetUploadSchema.safeParse({ uploadId: '11111111-1111-4111-8111-111111111111', rows, ...extra }).success;
check(!bad([row({ assigneeEmail: 'Asha Sales' })]), 'an employee NAME is refused: the assignee must be an e-mail');
check(!bad([row({ teamLeadEmail: 'nope' })]), 'a bad Team Lead e-mail is refused');
check(!bad([row({ importKey: 'x' })]) && !bad([row({ importKey: 'has spaces here!' })]), 'the import key must be a real key');
check(!bad([row(), row({ r: 3 })]) && !bad([row(), row({ importKey: 'zzzzzzzzzzzz' })]), 'a repeated import key or sheet row in one request is refused');
check(!bad([]) && !bad(Array.from({ length: 101 }, (_, i) => row({ r: i + 2, importKey: `key${String(i).padStart(10, '0')}` }))), 'zero rows and more than 100 rows are refused');
check(!bad([row({ serviceRole: 'x' })]) && !bad([row()], { ownerId: 'someone-else' }), 'unknown fields (an owner or department id) are refused, not trusted');

const raw = leadSheetRowToRaw(ok.success ? ok.data.rows[0] : (null as never));
const prepared = prepareLeadUploadRow(raw);
check(raw.row === 2 && raw.company === 'Asha Traders' && raw.name === 'Asha' && raw.services === 'WhatsApp API' && raw.assignee === '', 'a sheet row maps to the Excel upload row (Contact Person is the name, Business Name the company)', raw);
check(prepared.problem === null && prepared.fields?.phone === '9829012345' && prepared.fields?.leadSource === 'Referral' && prepared.fields?.city === 'Surat' && prepared.fields?.businessCategory === 'Retail', 'the Add Lead rules accept it and clean the phone and source', prepared);
check(/Alternate phone: 9000000001/.test(prepared.fields?.notes ?? '') && /Website: asha\.example\.com/.test(prepared.fields?.notes ?? '') && /State: Gujarat/.test(prepared.fields?.notes ?? '') && /Wants a demo/.test(prepared.fields?.notes ?? ''), 'the extra columns are kept in the lead notes');
check(leadSheetRowToRaw({ ...row({ contactPerson: '' }) } as never).name === 'Asha Traders', 'no Contact Person: the business name is used');
check(prepareLeadUploadRow(leadSheetRowToRaw(row({ phone: '12345' }) as never)).problem?.includes('Mobile') === true, 'a bad phone is a problem the database reports per row');
check(prepareLeadUploadRow(leadSheetRowToRaw(row({ service: '' }) as never)).problem?.includes('Interested Service') === true, 'a missing service is a problem (the CRM rule)');

// ---------------------------------------------------------------- the Apps Script, against a simulated sheet
const script = buildLeadSheetScript({ url: 'https://crm.example.test/api/v1', key, connectedBy: 'Test */ Person', date: '24 Dec 2026' });
check(script.includes('@OnlyCurrentDoc') && script.includes(key) && !script.includes('Test */'), 'the script is limited to this spreadsheet, carries the key, and a name cannot close its comment');
check(!/service_role|SERVICE_ROLE|supabase/i.test(script), 'the script holds no service-role key or Supabase address');

type V = string | number | Date | null;
const headers = [...LEAD_SHEET_INPUT_COLUMNS.map(c => c.label + (c.required ? ' *' : '')), 'Import Status', 'CRM Lead ID', 'Import Date', 'Error Message', 'CRM Import Key'];
const col = (label: string) => headers.findIndex(h => h.replace(' *', '') === label);
const makeRow = (o: Record<string, string>) => headers.map(h => o[h.replace(' *', '')] ?? '');
function makeSheet(grid: V[][]) {
  const at = (r: number, c: number) => (grid[r - 1]?.[c - 1] ?? '');
  const put = (r: number, c: number, v: V) => { while (grid.length < r) grid.push([]); while (grid[r - 1].length < c) grid[r - 1].push(''); grid[r - 1][c - 1] = v; };
  const width = () => Math.max(1, ...grid.map(r => r.length));
  const range = (r: number, c: number, nr = 1, nc = 1) => {
    const self = {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => at(r + i, c + j))),
      setValues: (vals: V[][]) => { vals.forEach((rw, i) => rw.forEach((v, j) => put(r + i, c + j, v))); return self; },
      setValue: (v: V) => { put(r, c, v); return self; },
      setFontWeight: () => self, getRow: () => r, getNumRows: () => nr
    };
    return self;
  };
  return { grid, hidden: [] as number[], getName: () => 'Leads', getLastRow: () => grid.length, getLastColumn: () => width(), getRange: range, hideColumns(c: number) { this.hidden.push(c); }, setFrozenRows: () => undefined };
}
const sheet = makeSheet([
  headers.slice(),
  makeRow({ 'Business Name': 'Asha Traders', 'Contact Person': 'Asha', 'Phone Number': '9829012345', 'Interested Service': 'WhatsApp API', 'Email': 'asha@example.com' }),
  makeRow({ 'Business Name': 'No Phone Co', 'Phone Number': '', 'Interested Service': 'WhatsApp API' }),
  makeRow({}),
  makeRow({ 'Business Name': 'Bala Stores', 'Phone Number': 9829012346 as unknown as string, 'Interested Service': 'AI Calling', 'Assigned Employee Email': 'bala.lead@amuwa.com' }),
  makeRow({ 'Business Name': 'Bad Mail Co', 'Phone Number': '9829012347', 'Interested Service': 'AI Calling', 'Email': 'not-an-email' })
]);
const alerts: string[] = [];
const sent: { url: string; method: string; auth: string; body: any }[] = [];
let uuid = 0;
let answer: (path: string, body: any) => any = () => ({ success: true, data: {} });
let httpStatus = 200;
const g: Record<string, unknown> = {
  SpreadsheetApp: {
    getUi: () => ({ alert: (m: string) => alerts.push(m), createMenu: (name: string) => { menu.name = name; const m = { addItem(label: string) { menu.items.push(label); return m; }, addSeparator: () => m, addToUi() {} }; return m; } }),
    getActiveSheet: () => sheet,
    getActiveRangeList: () => ({ getRanges: () => [sheet.getRange(5, 1, 1, 3)] })
  },
  LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
  Session: { getScriptTimeZone: () => 'UTC' },
  Utilities: { formatDate: (d: Date, _tz: string, f: string) => (f === 'yyyy-MM-dd' ? d.toISOString().slice(0, 10) : 'now'), getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}`, sleep: () => undefined },
  UrlFetchApp: {
    fetch: (url: string, o: any) => {
      const body = o.payload ? JSON.parse(o.payload) : null;
      sent.push({ url, method: o.method, auth: o.headers.Authorization, body });
      const reply = answer(url.replace('https://crm.example.test/api/v1', ''), body);
      return { getContentText: () => JSON.stringify(reply), getResponseCode: () => httpStatus };
    }
  }
};
const menu = { name: '', items: [] as string[] };
const run = new Function(...Object.keys(g), `${script}\nreturn { onOpen, crmConnect, crmValidate, crmPreview, crmUploadSelected, crmUploadAll, crmHistory, crmFailed };`)(...Object.values(g)) as Record<string, () => void>;
run.onOpen();
check(menu.name === 'Amuwa CRM' && menu.items.join('|') === 'Connect to Amuwa CRM|Validate Leads|Preview Leads|Upload Selected Rows|Upload All New Leads|Check Upload History|View Failed Rows', 'the menu has the seven items asked for', menu);

const status = (r: number) => String(sheet.grid[r - 1][col('Import Status')]);
const message = (r: number) => String(sheet.grid[r - 1][col('Error Message')]);
run.crmValidate();
check(sent.length === 0, 'Validate Leads sends nothing to the CRM');
check(status(2) === 'Ready' && status(3) === 'Invalid' && message(3).includes('Phone Number is required') && status(5) === 'Ready' && status(6) === 'Invalid' && message(6).includes('Email is not a valid'), 'validation marks each row and says why (a number typed as a number is fine)', sheet.grid.map(r => [r[col('Import Status')], r[col('Error Message')]]));
check(/Ready to upload: 2/.test(alerts.at(-1) ?? '') && /To fix: 2/.test(alerts.at(-1) ?? ''), 'the person sees how many are ready and how many to fix', alerts.at(-1));
run.crmPreview();
check(sent.length === 0 && /Ready to upload: 2/.test(alerts.at(-1) ?? '') && /Asha Traders/.test(alerts.at(-1) ?? ''), 'Preview Leads shows the first rows and sends nothing');

answer = (path, body) => {
  if (path === '/integrations/lead-sheet/upload') {
    return { success: true, data: { results: body.rows.map((x: any) => x.businessName === 'Bala Stores'
      ? { row: x.r, importKey: x.importKey, outcome: 'FAILED', leadId: null, message: 'Assigned Employee: you cannot assign leads to this employee.' }
      : { row: x.r, importKey: x.importKey, outcome: 'CREATED', leadId: `lead-${x.r}`, message: null }), summary: { created: body.rows.filter((x: any) => x.businessName !== 'Bala Stores').length, already: 0, duplicates: 0, failed: body.rows.filter((x: any) => x.businessName === 'Bala Stores').length } } };
  }
  return { success: true, data: { connectedAs: 'Asha Sales', lastUploadAt: null, totals: { uploaded: 0, successful: 0, failed: 0, duplicates: 0 }, history: [] } };
};
run.crmUploadAll();
const up = sent.filter(s => s.url.endsWith('/upload'));
check(up.length === 1 && up[0].method === 'post' && up[0].auth === `Bearer ${key}`, 'Upload All New Leads calls the CRM once, with the key', sent.map(s => s.url));
check(up[0].body.rows.map((x: any) => x.r).join() === '2,5', 'only the valid rows are sent (the row without a phone, the bad e-mail and the empty row are not)', up[0].body.rows.map((x: any) => x.r));
check(up[0].body.rows.every((x: any) => /^[0-9a-f]{32}$/.test(x.importKey)) && sheet.grid[1][col('CRM Import Key')] === up[0].body.rows[0].importKey, 'each row got a stable import key, written into the sheet', up[0].body.rows.map((x: any) => x.importKey));
check(!('ownerId' in up[0].body.rows[0]) && up[0].body.rows[1].assigneeEmail === 'bala.lead@amuwa.com' && typeof up[0].body.uploadId === 'string', 'the sheet sends the employee e-mail as a request only (no owner id)');
check(status(2) === 'Uploaded' && sheet.grid[1][col('CRM Lead ID')] === 'lead-2' && status(5) === 'Failed' && message(5).includes('you cannot assign leads'), 'the CRM Lead ID is written back; a failed row shows its real error', sheet.grid.map(r => [r[col('Import Status')], r[col('CRM Lead ID')], r[col('Error Message')]]));
check(/SUCCESS: 1 lead uploaded\./.test(alerts.at(-1) ?? '') && /FAILED: 3 leads\./.test(alerts.at(-1) ?? '') && /DUPLICATES: 0 leads\./.test(alerts.at(-1) ?? '') && /Row 5: Assigned Employee: you cannot assign leads/.test(alerts.at(-1) ?? ''), 'the summary says SUCCESS / FAILED / DUPLICATES and lists each failed row with its error', alerts.at(-1));

const keyOfRow5 = String(sheet.grid[4][col('CRM Import Key')]);
sent.length = 0;
sheet.grid[4][col('Assigned Employee Email')] = '';   // the person fixes the row
sheet.grid[2][col('Phone Number')] = '9829012399'; sheet.grid[2][col('Import Status')] = '';
run.crmUploadAll();
const again = sent.filter(s => s.url.endsWith('/upload'));
check(again.length === 1 && again[0].body.rows.map((x: any) => x.r).join() === '3,5', 'uploading again sends only rows that are not Uploaded (the Uploaded one is skipped)', again[0]?.body.rows.map((x: any) => x.r));
check(again[0].body.rows.find((x: any) => x.r === 5).importKey === keyOfRow5, 'a retried row keeps its import key, so the CRM can never create it twice');

// duplicates are written as Duplicate and not sent again by "Upload All"
answer = (path, body) => ({ success: true, data: { results: body.rows.map((x: any) => ({ row: x.r, importKey: x.importKey, outcome: 'DUPLICATE', leadId: null, message: 'Already in the CRM: Asha (lead).' })), summary: { created: 0, already: 0, duplicates: body.rows.length, failed: 0 } } });
sheet.grid[2][col('Import Status')] = ''; sent.length = 0;
run.crmUploadAll();
check(status(3) === 'Duplicate' && /DUPLICATES: 2 leads\./.test(alerts.at(-1) ?? ''), 'a duplicate is marked Duplicate and counted (rows still Failed are retried too)', alerts.at(-1));
sent.length = 0; run.crmUploadAll();
check(!sent.some(s => s.url.endsWith('/upload') && s.body.rows.some((x: any) => x.r === 3)), 'a Duplicate row is not sent again by Upload All New Leads');

// selected rows, failed rows, history, connect, and a CRM error
sent.length = 0; answer = (path, body) => path.endsWith('/upload')
  ? { success: true, data: { results: body.rows.map((x: any) => ({ row: x.r, importKey: x.importKey, outcome: 'CREATED', leadId: 'sel', message: null })), summary: { created: body.rows.length, already: 0, duplicates: 0, failed: 0 } } }
  : { success: true, data: { connectedAs: 'Asha Sales', lastUploadAt: '2026-12-24T05:00:00Z', totals: { uploaded: 9, successful: 6, failed: 2, duplicates: 1 }, history: [{ at: '2026-12-24T05:00:00Z', created: 6, duplicates: 1, failed: 2 }] } };
sheet.grid[4][col('Import Status')] = 'Failed';
run.crmUploadSelected();
check(sent.filter(s => s.url.endsWith('/upload'))[0]?.body.rows.map((x: any) => x.r).join() === '5', 'Upload Selected Rows sends only the selected rows');
run.crmConnect();
check(/Connected to Amuwa CRM as Asha Sales/.test(alerts.at(-1) ?? ''), 'Connect checks the key and says who you are connected as', alerts.at(-1));
run.crmHistory();
check(/Total leads uploaded: 6/.test(alerts.at(-1) ?? '') && /Failed: 2/.test(alerts.at(-1) ?? ''), 'Check Upload History shows the CRM totals', alerts.at(-1));
run.crmFailed();
check(/failed row/.test(alerts.at(-1) ?? '') && /Row 6 \(Bad Mail Co\)/.test(alerts.at(-1) ?? ''), 'View Failed Rows lists the failed rows with their errors', alerts.at(-1));
answer = () => ({ success: false, error: { message: 'This key is not valid any more (it was replaced or disconnected).' } });
sheet.grid[4][col('Import Status')] = '';
run.crmUploadAll();
check(/Upload stopped: This key is not valid any more/.test(alerts.at(-1) ?? ''), 'a CRM refusal is shown as it is (a replaced key says so)', alerts.at(-1));
httpStatus = 429; let rate = 0; answer = () => { rate++; return { success: false, error: { message: 'Too many requests' } }; };
run.crmConnect();
check(rate === 4 && /Not connected/.test(alerts.at(-1) ?? ''), 'a rate limit (HTTP 429) is retried three times, then reported', { rate });

console.log(`=== ${passed} LEAD SHEET UPLOAD CHECKS PASSED ===`);

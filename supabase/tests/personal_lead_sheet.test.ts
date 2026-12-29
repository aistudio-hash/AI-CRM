// Upload Leads from Google Sheets with a personal connection (docs/PERSONAL_LEAD_SHEET.md): the key's shape, the request schema, how a sheet row becomes
// an Upload Leads row, and the generated Apps Script run against a simulated Google Sheet and a simulated CRM (no network, no Google).
import { leadSheetKeyFrom, leadSheetKeyHash } from '../../server/services/LeadSheetService';
import { LEAD_SHEET_COLUMNS, LEAD_SHEET_KEY_COLUMN, LEAD_SHEET_RESULT_COLUMNS, leadSheetUploadSchema, prepareLeadSheetRow, type LeadSheetRow } from '../../shared/leadSheet';
import { buildLeadSheetScript } from '../../src/lib/leadSheetScript';

let passed = 0;
const check = (cond: unknown, msg: string, detail?: unknown) => {
  if (!cond) { console.error('FAILED:', msg, detail === undefined ? '' : JSON.stringify(detail).slice(0, 1200)); process.exit(1); }
  passed++;
  console.log('ok -', msg);
};

// ---------------------------------------------------------------- the key and the request
const key = `crmls_${'A'.repeat(43)}`;
check(leadSheetKeyFrom(`Bearer ${key}`) === key && /^[0-9a-f]{64}$/.test(leadSheetKeyHash(key)), 'a well-formed key is accepted and kept as a SHA-256 hash');
for (const bad of [undefined, '', 'Bearer crmls_short', `Bearer crmss_${'A'.repeat(43)}`, `Bearer ${key}x`]) {
  let status = 0;
  try { leadSheetKeyFrom(bad); } catch (e) { status = (e as { status?: number }).status ?? -1; }
  check(status === 401, `not a key: refused before the database is asked (${String(bad).slice(0, 20)})`, status);
}
const row = (o: Partial<Record<keyof LeadSheetRow, unknown>> = {}) => ({
  row: 2, importKey: 'abcdefgh0001', ...Object.fromEntries(LEAD_SHEET_COLUMNS.map(c => [c.key, ''])), businessName: 'Asha Traders', phone: '9829012345', ...o
});
const body = (o: Record<string, unknown> = {}) => ({ uploadId: '11111111-1111-4111-8111-111111111111', sheetName: 'Leads', rows: [row()], ...o });
const parsed = leadSheetUploadSchema.safeParse(body({ rows: [row({ phone: 9829012345 })] }));
check(parsed.success && parsed.data.rows[0].phone === '9829012345' && parsed.data.last === false && parsed.data.preview === false, 'a phone number typed as a number is accepted; not the last request and not a preview unless it says so');
for (const [name, bad] of [
  ['an owner id', body({ ownerId: 'x' })], ['an owner id in a row', body({ rows: [{ ...row(), ownerId: 'x' }] })], ['no rows', body({ rows: [] })],
  ['101 rows', body({ rows: Array.from({ length: 101 }, (_, i) => row({ row: i + 2, importKey: `abcdefgh${1000 + i}` })) })],
  ['a key used twice', body({ rows: [row(), row({ row: 3 })] })], ['a row used twice', body({ rows: [row(), row({ importKey: 'abcdefgh0002' })] })], ['a bad import key', body({ rows: [row({ importKey: 'a b' })] })]
] as const) check(!leadSheetUploadSchema.safeParse(bad).success, `the request is refused with ${name}`);

// ---------------------------------------------------------------- a sheet row with the Upload Leads rules
const prep = (o: Partial<Record<keyof LeadSheetRow, string>> = {}) => prepareLeadSheetRow(row(o) as LeadSheetRow);
let p = prep();
check(p.prepared.problem === null && p.prepared.fields?.name === 'Asha Traders' && p.prepared.fields.leadSource === 'Other' && p.prepared.services.length === 0, 'only Business Name and Phone Number are needed; an empty Contact Person is the business name', p);
p = prep({ contactPerson: 'Asha', altPhone: '+91 98290 12346', website: 'www.asha.example', state: 'Gujarat', country: 'India', address: '1 Main Road', city: 'Surat', industry: 'Retail', service: 'WhatsApp API; AI Calling', leadSource: 'referral', remarks: 'Call after 5' });
check(p.prepared.problem === null && p.prepared.fields?.name === 'Asha' && p.prepared.fields.company === 'Asha Traders' && p.prepared.fields.city === 'Surat' && p.prepared.fields.businessCategory === 'Retail'
  && p.prepared.fields.leadSource === 'Referral' && p.address === '1 Main Road' && p.prepared.services.join() === 'WhatsApp API,AI Calling', 'each column goes to its lead field', p);
check(p.prepared.fields?.notes === 'Call after 5\nAlternate phone: 9829012346\nWebsite: www.asha.example\nState: Gujarat\nCountry: India' && p.details.altPhone === '9829012346', 'the columns a lead has no field for are kept in the notes and separately', p);
for (const [o, want] of [
  [{ phone: '12345' }, /^Phone Number: /], [{ phone: '' }, /^Phone Number: /], [{ businessName: '' }, /^Business Name: Business name is required\.$/], [{ email: 'nope' }, /^Email: /],
  [{ website: 'not a site' }, /^Website: /], [{ altPhone: 'call me' }, /^Alternate Phone Number: /], [{ address: 'x'.repeat(501) }, /^Address: is too long\.$/], [{ city: 'x'.repeat(121) }, /^City: is too long\.$/],
  [{ businessName: 'Example Traders', phone: '9000000000' }, /example row/]
] as const) check(want.test(prep(o).prepared.problem ?? ''), `a wrong value names its column in the sheet: ${String(want)}`, prep(o).prepared.problem);

// ---------------------------------------------------------------- the script
const script = buildLeadSheetScript('https://crm.example.test/api/v1');
check(!/crmls_[A-Za-z0-9]{8}|service_role|supabase|eyJ/i.test(script), 'the script holds no key and no CRM secret');
check(script.includes('@OnlyCurrentDoc') && !/newTrigger|setInterval|\bonEdit\b/.test(script), 'it is limited to this spreadsheet and runs only when somebody clicks');

// a small Google Sheet: cells, ranges, prompts, user properties and the calls to the CRM
type V = string | number | Date;
const HEAD = [...LEAD_SHEET_COLUMNS.map(c => c.label + (c.required ? ' *' : '')), ...LEAD_SHEET_RESULT_COLUMNS, LEAD_SHEET_KEY_COLUMN];
const col = (label: string) => HEAD.findIndex(h => h.replace(' *', '') === label);
const line = (o: Record<string, V>) => HEAD.map(h => o[h.replace(' *', '')] ?? '');
function world(start: V[][]) {
  const w = {
    grid: start, alerts: [] as string[], sent: [] as { path: string; auth: string; body: any }[], props: {} as Record<string, string>, hidden: [] as number[], setValues: 0, menu: [] as string[],
    typed: null as string | null, selected: [[2, 1]] as [number, number][], now: Date.parse('2026-12-29T05:00:00Z'), http: 200, uuid: 0, slept: 0,
    answer: (_path: string, _body: any): any => ({}) , run: {} as Record<string, () => void>
  };
  const put = (r: number, c: number, v: V) => {
    while (w.grid.length < r) w.grid.push([]);
    while (w.grid[r - 1].length < c) w.grid[r - 1].push('');
    // as Google Sheets does: a leading apostrophe means text; without it "=..." is a formula
    w.grid[r - 1][c - 1] = typeof v === 'string' && v.startsWith("'") ? v.slice(1) : typeof v === 'string' && v.startsWith('=') ? '#FORMULA!' : v;
  };
  const range = (r: number, c: number, nr = 1, nc = 1) => {
    const self = {
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => w.grid[r - 1 + i]?.[c - 1 + j] ?? '')),
      setValues: (vals: V[][]) => {
        if (vals.length !== nr || vals.some(x => x.length !== nc)) throw new Error('The number of rows or columns does not match the range.');
        w.setValues++; vals.forEach((rw, i) => rw.forEach((v, j) => put(r + i, c + j, v))); return self;
      },
      setValue: (v: V) => { put(r, c, v); return self; }, setFontWeight: () => self, setNumberFormat: () => self, getRow: () => r, getNumRows: () => nr
    };
    return self;
  };
  const sheet = {
    getName: () => 'Leads', getLastRow: () => { let n = w.grid.length; while (n > 0 && w.grid[n - 1].every(v => v === '')) n--; return n; }, getLastColumn: () => Math.max(0, ...w.grid.map(r => r.length)),
    getRange: range, hideColumns: (c: number) => { w.hidden.push(c); }, setFrozenRows: () => undefined
  };
  const OK = 'ok';
  const ui = {
    alert: (m: string) => { w.alerts.push(m); }, ButtonSet: { OK_CANCEL: 1 }, Button: { OK },
    prompt: () => ({ getSelectedButton: () => (w.typed === null ? 'cancel' : OK), getResponseText: () => w.typed ?? '' }),
    createMenu: (name: string) => { w.menu = [name]; const m = { addItem: (l: string) => { w.menu.push(l); return m; }, addSeparator: () => m, addToUi: () => undefined }; return m; }
  };
  const g: Record<string, unknown> = {
    SpreadsheetApp: { getUi: () => ui, getActiveSheet: () => sheet, flush: () => undefined, getActiveRangeList: () => ({ getRanges: () => w.selected.map(([r, n]) => range(r, 1, n, 1)) }) },
    PropertiesService: { getUserProperties: () => ({ getProperty: (k: string) => w.props[k] ?? null, setProperty: (k: string, v: string) => { w.props[k] = v; } }) },
    LockService: { getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) }, Session: { getScriptTimeZone: () => 'UTC' },
    Utilities: { formatDate: (d: Date) => d.toISOString().slice(0, 16), getUuid: () => `00000000-0000-4000-8000-${String(++w.uuid).padStart(12, '0')}`, sleep: (ms: number) => { w.slept += ms; } },
    UrlFetchApp: { fetch: (url: string, o: any) => {
      const path = url.replace('https://crm.example.test/api/v1', ''), b = o.payload ? JSON.parse(o.payload) : null;
      w.sent.push({ path, auth: o.headers.Authorization, body: b });
      const reply = w.answer(path, b);
      return { getContentText: () => JSON.stringify(w.http === 200 ? { success: true, data: reply } : { success: false, error: { message: reply.message } }), getResponseCode: () => w.http };
    } },
    Date: class extends Date { constructor(...a: any[]) { super(...(a.length ? a : [w.now]) as [number]); } static now() { return w.now; } }
  };
  w.run = new Function(...Object.keys(g), `${script}\nreturn { onOpen, crmConnect, crmValidate, crmPreview, crmUploadSelected, crmUploadAll, crmHistory, crmFailed };`)(...Object.values(g));
  return w;
}
/** The CRM as the database answers it: a key once, a phone once. Rows of "crm.refuse" fail with that message. */
function crm(w: ReturnType<typeof world>, refuse: Record<string, string> = {}) {
  const byKey = new Map<string, { phone: string; code: string }>(), phones = new Set<string>();
  w.answer = (path, b) => {
    if (path.endsWith('/status')) return { connectedAs: 'Asha Sales', totals: { rows: 9, created: 6, failed: 2, duplicates: 1 }, history: [{ at: '2026-12-24T05:00:00Z', sheet: 'Leads', created: 6, failed: 2, duplicates: 1 }] };
    const fields = leadSheetUploadSchema.safeParse(b);
    if (!fields.success) throw new Error(`the script sent something the API refuses: ${JSON.stringify(fields.error.issues[0])}`);
    return { results: b.rows.map((x: any) => {
      const phone = String(x.phone).replace(/\D/g, '').slice(-10), before = byKey.get(x.importKey), base = { row: x.row, importKey: x.importKey };
      if (before && before.phone === phone) return { ...base, outcome: 'ALREADY', leadCode: before.code };
      const wrong = prepareLeadSheetRow(x).prepared.problem;
      if (wrong) return { ...base, outcome: 'INVALID', message: wrong };
      if (refuse[phone]) return { ...base, outcome: 'INVALID', message: refuse[phone] };
      if (phones.has(phone)) return { ...base, outcome: 'DUPLICATE', message: 'Already in the CRM.' };
      if (b.preview) return { ...base, outcome: 'READY', ownerName: 'Asha Sales' };
      phones.add(phone);
      const code = `CUS-${String(phones.size).padStart(5, '0')}`;
      byKey.set(x.importKey, { phone, code });
      return { ...base, outcome: 'CREATED', leadCode: code };
    }) };
  };
  return { byKey, phones };
}
const uploads = (w: ReturnType<typeof world>) => w.sent.filter(s => s.path.endsWith('/upload'));
const cell = (w: ReturnType<typeof world>, r: number, label: string) => String(w.grid[r - 1][col(label)] ?? '');
const last = (w: ReturnType<typeof world>) => w.alerts.at(-1) ?? '';

{ // connecting
  const w = world([]);
  crm(w);
  w.run.onOpen();
  check(w.menu.join('|') === 'Amuwa CRM|Connect to Amuwa CRM|Validate Leads|Preview Leads|Upload Selected Rows|Upload All New Leads|Check Upload History|View Failed Rows', 'the menu "Amuwa CRM" has the seven items asked for', w.menu);
  w.run.crmUploadAll();
  check(/not connected yet/.test(last(w)) && w.sent.length === 0, 'without a key nothing is sent and the person is told what to do');
  w.typed = 'hello'; w.run.crmConnect();
  check(/not an upload key/.test(last(w)) && !w.props.AMUWA_CRM_KEY, 'something else than a key is not accepted');
  check(w.grid[0].join('|') === HEAD.join('|') && w.hidden.includes(HEAD.length), 'an empty sheet gets the headings; the import key column is hidden', w.grid[0]);
  w.typed = ` ${key} `; w.run.crmConnect();
  check(/Connected to Amuwa CRM as Asha Sales/.test(last(w)) && w.props.AMUWA_CRM_KEY === key && w.sent[0].auth === `Bearer ${key}`, 'the key is checked with the CRM, then kept in the person\'s own Google properties', last(w));
  check(!JSON.stringify(w.grid).includes('crmls_'), 'the key is never written into the sheet');
  w.http = 403; w.answer = () => ({ message: 'This key is not valid any more.' }); w.typed = `crmls_${'B'.repeat(43)}`; w.run.crmConnect();
  check(last(w) === 'This key is not valid any more.' && w.props.AMUWA_CRM_KEY === key, 'a key the CRM refuses is not kept; the CRM\'s own message is shown');
}

{ // validate, preview, upload, results, correct and upload again
  const w = world([HEAD.slice(),
    line({ 'Business Name': 'Example Traders', 'Contact Person': 'Example Person', 'Phone Number': '9000000000' }),
    line({ 'Business Name': 'Asha Traders', 'Phone Number': 9829012345, Email: 'asha@example.com', State: 'Gujarat' }),
    line({ 'Business Name': 'No Phone' }), line({}),
    line({ 'Business Name': 'Bala Stores', 'Phone Number': '+91 98290 12346', 'Assigned Employee Email': 'bala@example.com' }),
    line({ 'Business Name': 'Asha Again', 'Phone Number': '9829012345' }),
    line({ 'Business Name': 'Bad Mail', 'Phone Number': '9829012347', Email: 'nope' })]);
  w.props.AMUWA_CRM_KEY = key;
  const server = crm(w, { '9829012346': '=HYPERLINK("x") you cannot assign leads to this employee.' });
  w.run.crmValidate();
  check(w.sent.length === 0 && cell(w, 3, 'Import Status') === 'Ready' && cell(w, 4, 'Import Status') === 'Invalid' && /Phone Number is required/.test(cell(w, 4, 'Error Message')) && /Email is not a valid/.test(cell(w, 8, 'Error Message'))
    && cell(w, 2, 'Import Status') === '' && cell(w, 5, 'Import Status') === '', 'Validate Leads marks each row, sends nothing, and leaves the example and empty rows alone', w.grid.map(r => r.slice(-5)));
  check(/^Ready to upload: 3 leads\.\nTo correct: 2 leads\./.test(last(w)), 'and says how many are ready and how many to correct', last(w));
  w.run.crmPreview();
  check(uploads(w).length === 1 && uploads(w)[0].body.preview === true && /nothing was saved/.test(last(w)) && /Will be uploaded: 1 lead\./.test(last(w)) && /Duplicates: 1 lead\./.test(last(w)) && /for Asha Sales/.test(last(w))
    && server.phones.size === 0 && cell(w, 3, LEAD_SHEET_KEY_COLUMN) === '', 'Preview Leads asks the CRM, shows what will happen and saves nothing', last(w));
  w.sent.length = 0;
  w.run.crmUploadAll();
  const u = uploads(w);
  check(u.length === 1 && u[0].body.rows.map((x: any) => x.row).join() === '3,6,7' && u[0].body.last === true && u[0].body.preview === false, 'Upload All New Leads sends the good rows in one request, marked as the last', u.map(x => x.body.rows.map((y: any) => y.row)));
  check(!('ownerId' in u[0].body.rows[1]) && u[0].body.rows[1].assigneeEmail === 'bala@example.com', 'the employee e-mail goes along as a request only');
  check(cell(w, 3, 'Import Status') === 'Uploaded' && cell(w, 3, 'CRM Lead ID') === 'CUS-00001' && cell(w, 3, 'Error Message') === '' && w.grid[2][col('Import Date')] instanceof Date, 'an uploaded row gets its CRM Lead ID and the date', w.grid[2].slice(-5));
  check(cell(w, 7, 'Import Status') === 'Duplicate' && cell(w, 6, 'Import Status') === 'Failed' && cell(w, 6, 'Error Message').startsWith('=HYPERLINK') && cell(w, 4, 'Import Status') === 'Failed',
    'a duplicate and a failed row show the real reason, always as text and never as a formula', w.grid.map(r => r.slice(-5)));
  check(/^SUCCESS: 1 lead uploaded\.\nFAILED: 3 leads\.\nDUPLICATES: 1 lead\./.test(last(w)) && /Row 6: /.test(last(w)) && /Row 4: Phone Number is required/.test(last(w)), 'the message counts success, failed and duplicates and lists the errors', last(w));
  const keyRow6 = cell(w, 6, LEAD_SHEET_KEY_COLUMN).split('|')[0];
  w.run.crmFailed();
  check(/^3 rows to correct/.test(last(w)) && /Row 8 \(Bad Mail\)/.test(last(w)), 'View Failed Rows lists them', last(w));
  w.grid[5][col('Phone Number')] = '9829012399'; w.sent.length = 0;
  w.run.crmUploadAll();
  check(uploads(w)[0].body.rows.map((x: any) => x.row).join() === '6' && uploads(w)[0].body.rows[0].importKey === keyRow6 && cell(w, 6, 'Import Status') === 'Uploaded', 'a corrected row is sent again with the same import key; uploaded and duplicate rows are not', uploads(w)[0]?.body);
  w.sent.length = 0; w.grid[6][col('Phone Number')] = '9829012400';
  w.run.crmUploadAll();
  check(uploads(w)[0]?.body.rows.map((x: any) => x.row).join() === '7' && cell(w, 7, 'Import Status') === 'Uploaded', 'a duplicate whose phone number was corrected is new again');

  // a copied row: the hidden key and "Uploaded" come along
  w.grid.splice(1, 0, w.grid[2].slice()); w.grid[1][col('Business Name')] = 'Copied Shop'; w.grid[1][col('Phone Number')] = '9829012500'; w.sent.length = 0;
  w.run.crmUploadAll();
  check(uploads(w)[0]?.body.rows.map((x: any) => x.phone).join() === '9829012500' && cell(w, 2, 'Import Status') === 'Uploaded' && cell(w, 2, 'CRM Lead ID') !== cell(w, 4, 'CRM Lead ID') && cell(w, 4, 'CRM Lead ID') === 'CUS-00001',
    'a copy of an uploaded row (even above it) is a new lead; the first row keeps its own ID', w.grid.map(r => r.slice(-5)));
  w.sent.length = 0; w.selected = [[2, 3]];
  w.run.crmUploadSelected();
  check(w.sent.length === 0 && /no new leads/.test(last(w)), 'Upload Selected Rows sends no row that was uploaded before');
  w.grid.push(line({ 'Business Name': 'One', 'Phone Number': '9829012601' }), line({ 'Business Name': 'Two', 'Phone Number': '9829012602' })); w.selected = [[w.grid.length, 1]];
  w.run.crmUploadSelected();
  check(uploads(w)[0].body.rows.map((x: any) => x.businessName).join() === 'Two' && cell(w, w.grid.length - 1, 'Import Status') === '', 'Upload Selected Rows sends only the selected row');
  w.run.crmHistory();
  check(/Upload history of Asha Sales/.test(last(w)) && /Uploaded: 6   Failed: 2   Duplicates: 1/.test(last(w)) && /6 uploaded, 2 failed, 1 duplicates/.test(last(w)), 'Check Upload History shows the CRM\'s totals and uploads', last(w));
}

const many = (n: number) => world([HEAD.slice(), ...Array.from({ length: n }, (_, i) => line({ 'Business Name': `Shop ${i}`, 'Phone Number': `98291${String(i).padStart(5, '0')}` }))]);
{ // a long sheet, sorted while it uploads
  const w = many(250);
  w.props.AMUWA_CRM_KEY = key;
  const server = crm(w), plain = w.answer;
  w.answer = (path, b) => { const r = plain(path, b); if (uploads(w).length === 2) w.grid = [w.grid[0], ...w.grid.slice(1).reverse()]; return r; };
  w.run.crmUploadAll();
  const u = uploads(w);
  check(u.map(x => x.body.rows.length).join() === '100,100,50' && u.map(x => x.body.last).join() === 'false,false,true' && new Set(u.map(x => x.body.uploadId)).size === 1, '250 leads are three requests of one upload; only the last one closes it');
  check(server.phones.size === 250 && w.grid.slice(1).every(r => r[col('Import Status')] === 'Uploaded' && server.byKey.get(String(r[col(LEAD_SHEET_KEY_COLUMN)]).split('|')[0])?.code === r[col('CRM Lead ID')]
    && server.byKey.get(String(r[col(LEAD_SHEET_KEY_COLUMN)]).split('|')[0])?.phone === r[col('Phone Number')]), 'the sheet was sorted meanwhile: every CRM Lead ID is still beside its own lead');
  check(w.setValues < 25, 'the results are written in blocks, not cell by cell', w.setValues);
}
{ // the network fails in the middle: retried, stopped, continued
  const w = many(150);
  w.props.AMUWA_CRM_KEY = key;
  const server = crm(w), plain = w.answer;
  let fail = 1;
  w.answer = (path, b) => { const r = plain(path, b); if (fail-- > 0) throw new Error('Address unavailable'); return r; };   // the CRM saved the rows, the answer was lost
  w.run.crmUploadAll();
  check(server.phones.size === 150 && uploads(w).length === 3 && w.slept > 0 && w.grid.slice(1).every(r => r[col('Import Status')] === 'Uploaded') && /SUCCESS: 50 leads/.test(last(w)) && /Uploaded earlier: 100 leads/.test(last(w)),
    'a lost answer: the same rows are sent again and no lead is made twice', last(w));
  const w2 = many(150);
  w2.props.AMUWA_CRM_KEY = key;
  const server2 = crm(w2), plain2 = w2.answer;
  w2.answer = (path, b) => { if (uploads(w2).length > 1) throw new Error('Address unavailable'); return plain2(path, b); };
  w2.run.crmUploadAll();
  check(uploads(w2).length === 5 && /SUCCESS: 100 leads/.test(last(w2)) && /NOT SENT YET: 50 leads\. The CRM did not answer/.test(last(w2)), 'after four tries it stops and says how many leads were not sent', last(w2));
  w2.answer = plain2; w2.sent.length = 0;
  w2.run.crmUploadAll();
  check(uploads(w2).length === 1 && uploads(w2)[0].body.rows.length === 50 && server2.phones.size === 150, 'the next click continues with the rest');
}
{ // Google's time limit
  const w = many(300);
  w.props.AMUWA_CRM_KEY = key;
  crm(w); const plain = w.answer;
  w.answer = (path, b) => { w.now += 280_000; return plain(path, b); };
  w.run.crmUploadAll();
  check(uploads(w).length === 2 && uploads(w)[1].body.last === true && /NOT SENT YET: 100 leads\. Google allows/.test(last(w)), 'close to Google\'s time limit it stops by itself, closes the upload and says to click again', last(w));
}
{ // refusals and another sheet
  const w = many(1);
  w.props.AMUWA_CRM_KEY = key; w.http = 429; w.answer = () => ({ message: 'Too many requests. Try again in a minute.' });
  w.run.crmUploadAll();
  check(uploads(w).length === 4 && /Too many requests/.test(last(w)) && cell(w, 2, 'Import Status') === '', 'a rate limit is waited for, then reported; the row stays new');
  w.http = 403; w.sent.length = 0; w.answer = () => ({ message: 'This key is not valid any more (it was replaced or disconnected).' });
  w.run.crmUploadAll();
  check(uploads(w).length === 1 && /not valid any more/.test(last(w)), 'a cancelled key is reported at once');
  const other = world([['Date', 'Amount'], ['x', 1]]);
  other.props.AMUWA_CRM_KEY = key;
  other.run.crmUploadAll();
  check(/no heading: Business Name, Phone Number/.test(last(other)) && other.sent.length === 0 && other.grid[0].length === 2, 'another tab of the spreadsheet is not touched');
  const own = world([['Phone Number', 'Remarks', 'Business Name'], ['9829012345', 'hi', 'Asha']]);
  own.props.AMUWA_CRM_KEY = key; crm(own);
  own.run.crmUploadAll();
  check(uploads(own)[0].body.rows[0].businessName === 'Asha' && uploads(own)[0].body.rows[0].remarks === 'hi' && own.grid[0].slice(3).join() === [...LEAD_SHEET_RESULT_COLUMNS, LEAD_SHEET_KEY_COLUMN].join() && own.grid[1][3] === 'Uploaded',
    'columns may be in another order or missing; the CRM\'s own columns are added');
}

console.log(`=== ${passed} PERSONAL LEAD SHEET CHECKS PASSED ===`);

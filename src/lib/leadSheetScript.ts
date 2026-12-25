import { LEAD_SHEET_INPUT_COLUMNS, LEAD_SHEET_KEY_COLUMN, LEAD_SHEET_MAX_ROWS_PER_REQUEST, LEAD_SHEET_RESULT_COLUMNS } from '../../shared/leadSheet';

/**
 * The Google Apps Script the CRM gives a Sales employee who connects their lead sheet (docs/LEAD_SHEET_UPLOAD.md). It is pasted into the sheet
 * (Extensions > Apps Script) and adds the "Amuwa CRM" menu. Nothing runs on a timer: the CRM is called only when someone clicks a menu item.
 * The script holds ONE secret: this person's upload key. It can only add leads for that person, with that person's CRM permissions; no service-role
 * key or other CRM secret is ever in it. Every row gets a hidden "CRM Import Key" the first time, so uploading again never creates a lead twice.
 * "@OnlyCurrentDoc" limits the script to this one spreadsheet.
 */
export const LEAD_SHEET_SCRIPT_VERSION = 1;

export function buildLeadSheetScript(opts: { url: string; key: string; connectedBy: string; date: string }): string {
  const q = (s: string) => JSON.stringify(s);
  const columns = LEAD_SHEET_INPUT_COLUMNS.map(c => ({ key: c.key, label: c.label, required: c.required }));
  return `/**
 * @OnlyCurrentDoc
 * Amuwa CRM - lead upload from Google Sheets (version ${LEAD_SHEET_SCRIPT_VERSION}).
 * Made by the CRM for ${opts.connectedBy.replace(/\*\//g, '')} on ${opts.date}. Leads uploaded from this sheet belong to that person and follow their CRM permissions.
 *
 * HOW TO USE: Extensions > Apps Script > replace everything with this script > Save. Reload the sheet, then use the "Amuwa CRM" menu.
 * The first time, Google asks you to allow the script to edit this sheet and to connect to the CRM: allow both.
 * Keep this script private: the key below lets this sheet add leads to the CRM for you. Lost or shared? Get a new script in the CRM
 * (Upload Leads > Google Sheets > Get a new script): the old key stops working at once.
 */
var CRM_BASE_URL = ${q(opts.url)};
var CRM_UPLOAD_KEY = ${q(opts.key)};
var CRM_SCRIPT_VERSION = ${LEAD_SHEET_SCRIPT_VERSION};
var CRM_BATCH_ROWS = ${LEAD_SHEET_MAX_ROWS_PER_REQUEST};
var CRM_COLUMNS = ${JSON.stringify(columns)};
var CRM_RESULT_COLUMNS = ${JSON.stringify(LEAD_SHEET_RESULT_COLUMNS)};
var CRM_KEY_COLUMN = ${q(LEAD_SHEET_KEY_COLUMN)};

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Amuwa CRM')
    .addItem('Connect to Amuwa CRM', 'crmConnect')
    .addSeparator()
    .addItem('Validate Leads', 'crmValidate')
    .addItem('Preview Leads', 'crmPreview')
    .addSeparator()
    .addItem('Upload Selected Rows', 'crmUploadSelected')
    .addItem('Upload All New Leads', 'crmUploadAll')
    .addSeparator()
    .addItem('Check Upload History', 'crmHistory')
    .addItem('View Failed Rows', 'crmFailed')
    .addToUi();
}

// ------------------------------------------------------------------ the sheet
function crmNorm_(v) { return String(v == null ? '' : v).replace(/\\*/g, '').replace(/\\s+/g, ' ').trim().toLowerCase(); }
function crmCell_(v) {
  if (v === '' || v == null) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (typeof v === 'number') return isFinite(v) ? String(v) : '';
  return String(v).replace(/^\\s+|\\s+$/g, '').slice(0, 2000);
}
// Finds the columns by their headings (so you may reorder them) and adds the missing import columns. An empty sheet gets the official headings.
function crmLayout_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var empty = sheet.getLastRow() === 0 || (sheet.getLastRow() === 1 && sheet.getRange(1, 1, 1, lastCol).getValues()[0].every(function (c) { return c === ''; }));
  if (empty) {
    var all = CRM_COLUMNS.map(function (c) { return c.label + (c.required ? ' *' : ''); }).concat(CRM_RESULT_COLUMNS, [CRM_KEY_COLUMN]);
    sheet.getRange(1, 1, 1, all.length).setValues([all]).setFontWeight('bold');
    sheet.hideColumns(all.length);
    sheet.setFrozenRows(1);
    lastCol = all.length;
  }
  var head = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(crmNorm_);
  var at = {}, missing = [];
  CRM_COLUMNS.forEach(function (c) {
    var i = head.indexOf(crmNorm_(c.label));
    if (i < 0 && c.key === 'businessName') i = head.indexOf('company name');
    if (i >= 0) at[c.key] = i; else if (c.required) missing.push(c.label);
  });
  if (missing.length) throw new Error('These headings are missing in row 1: ' + missing.join(', ') + '. Use the Amuwa CRM template.');
  var width = lastCol;
  CRM_RESULT_COLUMNS.concat([CRM_KEY_COLUMN]).forEach(function (label) {
    var i = head.indexOf(crmNorm_(label));
    if (i < 0) {
      i = width++;
      sheet.getRange(1, i + 1).setValue(label).setFontWeight('bold');
      if (label === CRM_KEY_COLUMN) sheet.hideColumns(i + 1);
    }
    at[label] = i;
  });
  return at;
}
function crmRows_(sheet, at) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var width = Math.max(sheet.getLastColumn(), 1);
  var values = sheet.getRange(2, 1, last - 1, width).getValues();
  var rows = [];
  values.forEach(function (v, k) {
    var data = {};
    CRM_COLUMNS.forEach(function (c) { data[c.key] = at[c.key] == null ? '' : crmCell_(v[at[c.key]]); });
    var filled = CRM_COLUMNS.some(function (c) { return c.key !== 'department' && data[c.key] !== ''; });
    if (!filled) return;
    rows.push({
      r: k + 2, data: data,
      status: crmCell_(v[at['Import Status']]), leadId: crmCell_(v[at['CRM Lead ID']]), error: crmCell_(v[at['Error Message']]),
      importKey: crmCell_(v[at[CRM_KEY_COLUMN]])
    });
  });
  return rows;
}
function crmProblem_(d) {
  var p = [];
  if (!d.businessName) p.push('Business Name is required.');
  var digits = String(d.phone).replace(/\\D/g, '');
  if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
  else if (digits.length === 11 && digits.charAt(0) === '0') digits = digits.slice(1);
  if (!d.phone) p.push('Phone Number is required.');
  else if (!/^[6-9][0-9]{9}$/.test(digits)) p.push('Phone Number must be a 10-digit Indian mobile number.');
  if (!d.service) p.push('Interested Service is required.');
  ['email', 'assigneeEmail', 'teamLeadEmail'].forEach(function (f) {
    if (d[f] && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(d[f])) p.push((f === 'email' ? 'Email' : f === 'assigneeEmail' ? 'Assigned Employee Email' : 'Assigned Team Lead Email') + ' is not a valid e-mail address.');
  });
  return p.join(' ');
}
function crmWrite_(sheet, at, r, status, leadId, error) {
  sheet.getRange(r, at['Import Status'] + 1).setValue(status);
  if (leadId !== null) sheet.getRange(r, at['CRM Lead ID'] + 1).setValue(leadId);
  sheet.getRange(r, at['Import Date'] + 1).setValue(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd-MMM-yyyy HH:mm'));
  sheet.getRange(r, at['Error Message'] + 1).setValue(error || '');
}

// ------------------------------------------------------------------ the CRM
function crmCall_(method, path, body) {
  var tries = 0;
  while (true) {
    var res = UrlFetchApp.fetch(CRM_BASE_URL + path, {
      method: method, contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + CRM_UPLOAD_KEY },
      payload: body ? JSON.stringify(body) : undefined
    });
    if (res.getResponseCode() === 429 && tries < 3) { tries++; Utilities.sleep(5000 * tries); continue; }
    var out = null;
    try { out = JSON.parse(res.getContentText()); } catch (e) { out = null; }
    if (!out || !out.success) {
      throw new Error(out && out.error && out.error.message ? out.error.message : 'The CRM did not answer (HTTP ' + res.getResponseCode() + '). Try again in a minute.');
    }
    return out.data;
  }
}

// ------------------------------------------------------------------ menu items
function crmConnect() {
  var ui = SpreadsheetApp.getUi();
  try {
    crmLayout_(SpreadsheetApp.getActiveSheet());
    var c = crmCall_('get', '/integrations/lead-sheet/status');
    ui.alert('Connected to Amuwa CRM as ' + c.connectedAs + '.\\n\\nLeads uploaded: ' + c.totals.successful + '   Duplicates: ' + c.totals.duplicates + '   Failed: ' + c.totals.failed + '\\nLast upload: ' + (c.lastUploadAt || 'none yet'));
  } catch (e) { ui.alert('Not connected: ' + e.message); }
}
function crmValidate_(silent) {
  var sheet = SpreadsheetApp.getActiveSheet();
  var at = crmLayout_(sheet);
  var rows = crmRows_(sheet, at), ok = 0, bad = 0, lines = [];
  rows.forEach(function (x) {
    if (x.status === 'Uploaded') return;
    var p = crmProblem_(x.data);
    if (p) { bad++; crmWrite_(sheet, at, x.r, 'Invalid', null, p); if (lines.length < 15) lines.push('Row ' + x.r + ': ' + p); }
    else { ok++; if (x.status !== 'Duplicate') crmWrite_(sheet, at, x.r, 'Ready', null, ''); }
  });
  if (!silent) SpreadsheetApp.getUi().alert('Validation done.\\n\\nReady to upload: ' + ok + '\\nTo fix: ' + bad + (lines.length ? '\\n\\n' + lines.join('\\n') : '') + '\\n\\nSee the Import Status and Error Message columns.');
  return { ok: ok, bad: bad };
}
function crmValidate() { try { crmValidate_(false); } catch (e) { SpreadsheetApp.getUi().alert(e.message); } }
function crmPreview() {
  var ui = SpreadsheetApp.getUi();
  try {
    var sheet = SpreadsheetApp.getActiveSheet(), at = crmLayout_(sheet);
    var rows = crmRows_(sheet, at).filter(function (x) { return x.status !== 'Uploaded'; });
    var ready = rows.filter(function (x) { return !crmProblem_(x.data); });
    var lines = ready.slice(0, 10).map(function (x) { return 'Row ' + x.r + ': ' + x.data.businessName + ' - ' + x.data.phone + (x.data.assigneeEmail ? ' -> ' + x.data.assigneeEmail : ''); });
    ui.alert('Preview (nothing is sent).\\n\\nNew rows: ' + rows.length + '\\nReady to upload: ' + ready.length + '\\nWith problems: ' + (rows.length - ready.length) + (lines.length ? '\\n\\nFirst rows:\\n' + lines.join('\\n') : ''));
  } catch (e) { ui.alert(e.message); }
}
function crmUploadSelected() {
  var ranges = SpreadsheetApp.getActiveRangeList() ? SpreadsheetApp.getActiveRangeList().getRanges() : [];
  var wanted = {};
  ranges.forEach(function (rg) { for (var i = 0; i < rg.getNumRows(); i++) wanted[rg.getRow() + i] = true; });
  crmUpload_(function (x) { return wanted[x.r] === true; }, true);
}
function crmUploadAll() { crmUpload_(function (x) { return x.status !== 'Uploaded' && x.status !== 'Duplicate'; }, false); }
function crmUpload_(pick, includeDuplicates) {
  var ui = SpreadsheetApp.getUi();
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(2000)) { ui.alert('An upload is already running. Wait for it to finish.'); return; }
  try {
    var sheet = SpreadsheetApp.getActiveSheet(), at = crmLayout_(sheet);
    var rows = crmRows_(sheet, at).filter(pick);
    if (!rows.length) { ui.alert('There are no new leads to upload.'); return; }
    var send = [], problems = [];
    rows.forEach(function (x) {
      var p = crmProblem_(x.data);
      if (p) { problems.push(x); crmWrite_(sheet, at, x.r, 'Invalid', null, p); return; }
      if (!x.importKey) {   // the key is written BEFORE sending, so a retry (or a second click) always sends the same key
        x.importKey = Utilities.getUuid().replace(/-/g, '');
        sheet.getRange(x.r, at[CRM_KEY_COLUMN] + 1).setValue(x.importKey);
      }
      send.push(x);
    });
    var uploadId = Utilities.getUuid(), total = { created: 0, already: 0, duplicates: 0, failed: problems.length };
    var failures = problems.map(function (x) { return 'Row ' + x.r + ': ' + crmProblem_(x.data); });
    for (var b = 0; b < send.length; b += CRM_BATCH_ROWS) {
      var part = send.slice(b, b + CRM_BATCH_ROWS);
      var out;
      try {
        out = crmCall_('post', '/integrations/lead-sheet/upload', {
          uploadId: uploadId, sheetName: sheet.getName(), scriptVersion: CRM_SCRIPT_VERSION,
          rows: part.map(function (x) { var o = { r: x.r, importKey: x.importKey }; for (var k in x.data) o[k] = x.data[k]; return o; })
        });
      } catch (e) {
        ui.alert('Upload stopped: ' + e.message + (b > 0 ? '\\n\\nThe rows before this batch were uploaded.' : '') + '\\n\\nNothing was uploaded twice: click Upload All New Leads again to continue.');
        return;
      }
      out.results.forEach(function (res) {
        if (res.outcome === 'CREATED' || res.outcome === 'ALREADY') { crmWrite_(sheet, at, res.row, 'Uploaded', res.leadId || '', ''); }
        else if (res.outcome === 'DUPLICATE') { crmWrite_(sheet, at, res.row, 'Duplicate', '', res.message || 'Already in the CRM.'); }
        else { crmWrite_(sheet, at, res.row, 'Failed', '', res.message || 'The row could not be saved.'); failures.push('Row ' + res.row + ': ' + (res.message || 'The row could not be saved.')); }
      });
      total.created += out.summary.created; total.already += out.summary.already; total.duplicates += out.summary.duplicates; total.failed += out.summary.failed;
    }
    var dupLines = [];
    ui.alert('SUCCESS: ' + total.created + ' lead' + (total.created === 1 ? '' : 's') + ' uploaded.' + (total.already ? ' (' + total.already + ' were already uploaded earlier.)' : '') +
      '\\nFAILED: ' + total.failed + ' lead' + (total.failed === 1 ? '' : 's') + '.\\nDUPLICATES: ' + total.duplicates + ' lead' + (total.duplicates === 1 ? '' : 's') + '.' +
      (failures.length ? '\\n\\nFailed rows:\\n' + failures.slice(0, 15).join('\\n') + (failures.length > 15 ? '\\n... and ' + (failures.length - 15) + ' more (menu: View Failed Rows)' : '') : '') +
      '\\n\\nEach row\\'s result is in the Import Status, CRM Lead ID and Error Message columns.');
  } catch (e) {
    ui.alert(e.message);
  } finally {
    lock.releaseLock();
  }
}
function crmHistory() {
  var ui = SpreadsheetApp.getUi();
  try {
    var c = crmCall_('get', '/integrations/lead-sheet/status');
    var lines = c.history.slice(0, 10).map(function (h) { return h.at.slice(0, 16).replace('T', ' ') + ' UTC: ' + h.created + ' uploaded, ' + h.duplicates + ' duplicate, ' + h.failed + ' failed'; });
    ui.alert('Upload history (' + c.connectedAs + ')\\n\\nTotal leads uploaded: ' + c.totals.successful + '\\nDuplicates: ' + c.totals.duplicates + '\\nFailed: ' + c.totals.failed + '\\n\\n' + (lines.length ? lines.join('\\n') : 'No uploads yet.'));
  } catch (e) { ui.alert(e.message); }
}
function crmFailed() {
  var ui = SpreadsheetApp.getUi();
  try {
    var sheet = SpreadsheetApp.getActiveSheet(), at = crmLayout_(sheet);
    var bad = crmRows_(sheet, at).filter(function (x) { return x.status === 'Failed' || x.status === 'Invalid'; });
    if (!bad.length) { ui.alert('There are no failed rows.'); return; }
    ui.alert(bad.length + ' failed row' + (bad.length === 1 ? '' : 's') + ':\\n\\n' + bad.slice(0, 25).map(function (x) { return 'Row ' + x.r + ' (' + x.data.businessName + '): ' + x.error; }).join('\\n') +
      (bad.length > 25 ? '\\n... and ' + (bad.length - 25) + ' more.' : '') + '\\n\\nFix them in the sheet, then click Upload All New Leads again.');
  } catch (e) { ui.alert(e.message); }
}
`;
}

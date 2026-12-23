/**
 * Amuwa CRM - upload leads from this Google Sheet.   (script version 1)
 *
 * @OnlyCurrentDoc
 *
 * What it does: adds the menu "Amuwa CRM". "Upload leads" reads the rows of the "Leads" tab, asks the CRM to CHECK them (nothing is saved),
 * shows what would happen (new, duplicate, invalid), and only after you confirm sends them. The result of every row is written back into the
 * sheet (columns "CRM Status", "CRM Message", "CRM Lead ID").
 *
 * What it never does: it talks ONLY to the CRM's Sales Automation API (HTTPS) with an integration key. It never connects to the database and
 * holds no database or service key. The key is kept in YOUR user properties (not in the sheet, not in this code); nobody who only opens the
 * sheet can read it. Which department a lead goes to, and who owns it, is decided and checked by the CRM, never by this sheet.
 *
 * Set up: see docs/SALES_LEADS_SHEETS_UPLOAD.md. In short: Extensions > Apps Script > paste this file > Save > reload the sheet >
 * Amuwa CRM > Connection settings (paste the CRM address and the key the Managing Director gave you) > Set up the "Leads" tab.
 */

var AMUWA_SCRIPT_VERSION = 1;
var AMUWA_SHEET_NAME = 'Leads';
var AMUWA_CHUNK_ROWS = 200;        // rows per request (the CRM accepts up to 500)
var AMUWA_MAX_ROWS = 5000;         // rows per upload run
var AMUWA_RETRIES = 3;

// The columns of the template, in order. "key" is the name the API reads; "header" is what row 1 of the sheet says.
var AMUWA_COLUMNS = [
  { header: 'Customer Name', key: 'customer_name', required: true },
  { header: 'Business Name', key: 'business_name', required: true },
  { header: 'Mobile Number', key: 'mobile', required: true },
  { header: 'WhatsApp Number', key: 'whatsapp' },
  { header: 'Email', key: 'email' },
  { header: 'City', key: 'city' },
  { header: 'Business Address', key: 'business_address' },
  { header: 'Business Category', key: 'business_category' },
  { header: 'Lead Source', key: 'lead_source' },
  { header: 'Assigned Employee Email', key: 'assigned_employee_email' },
  { header: 'Department', key: 'department' },
  { header: 'Website', key: 'website' },
  { header: 'Notes', key: 'notes' },
  { header: 'Interested Services', key: 'interested_services' }
];
var AMUWA_RESULT_HEADERS = ['CRM Status', 'CRM Message', 'CRM Lead ID'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Amuwa CRM')
    .addItem('Upload leads', 'amuwaUploadLeads')
    .addItem('Check leads only (nothing is saved)', 'amuwaCheckLeads')
    .addSeparator()
    .addItem('Set up the "Leads" tab', 'amuwaSetupTemplate')
    .addItem('Connection settings', 'amuwaConnectionSettings')
    .addItem('Test the connection', 'amuwaTestConnection')
    .addItem('Show recent uploads', 'amuwaShowHistory')
    .addToUi();
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// settings
// ---------------------------------------------------------------------------------------------------------------------------------------
function amuwaSettings_() {
  var p = PropertiesService.getUserProperties();
  return { url: (p.getProperty('AMUWA_CRM_URL') || '').replace(/\/+$/, ''), key: p.getProperty('AMUWA_CRM_KEY') || '' };
}

function amuwaConnectionSettings() {
  var ui = SpreadsheetApp.getUi();
  var cur = amuwaSettings_();
  var r1 = ui.prompt('Connection settings (1 of 2)',
    'The CRM address for the Sales Automation API, for example\nhttps://your-crm.example.com/api/v1/sales-automation\n\nCurrent: ' + (cur.url || 'not set'), ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  var url = String(r1.getResponseText() || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^\s]+$/.test(url)) { ui.alert('The address must start with https:// and have no spaces. Nothing was saved.'); return; }
  var r2 = ui.prompt('Connection settings (2 of 2)',
    'The integration key the Managing Director gave you (it starts with sak_).\nIt is kept in your own Google account settings, not in the sheet.' + (cur.key ? '\n\nA key is already saved: leave this empty to keep it.' : ''), ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  var key = String(r2.getResponseText() || '').trim();
  if (!key && !cur.key) { ui.alert('A key is needed. Nothing was saved.'); return; }
  if (key && !/^sak_[A-Za-z0-9_-]{20,}$/.test(key)) { ui.alert('That does not look like an integration key (it starts with sak_). Nothing was saved.'); return; }
  var p = PropertiesService.getUserProperties();
  p.setProperty('AMUWA_CRM_URL', url);
  if (key) p.setProperty('AMUWA_CRM_KEY', key);
  ui.alert('Saved. Use "Test the connection" to check it.');
}

function amuwaTestConnection() {
  var ui = SpreadsheetApp.getUi();
  try {
    var r = amuwaCall_('GET', '/departments');
    var names = (r.data || []).map(function (d) { return d.department_name; });
    ui.alert('Connected.\n\nThis key can upload leads into: ' + (names.length ? names.join(', ') : 'no department') +
      '\n\nIf "Upload leads" says this key may not upload leads, ask the Managing Director to allow lead upload for it.');
  } catch (e) {
    ui.alert('Not connected.\n\n' + e.message);
  }
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// the HTTP call (only place that talks to the CRM)
// ---------------------------------------------------------------------------------------------------------------------------------------
function amuwaCall_(method, path, body) {
  var s = amuwaSettings_();
  if (!s.url || !s.key) throw new Error('The connection is not set up. Use Amuwa CRM > Connection settings.');
  var options = { method: method.toLowerCase(), headers: { Authorization: 'Bearer ' + s.key, Accept: 'application/json' }, muteHttpExceptions: true, followRedirects: false };
  if (body !== undefined) { options.contentType = 'application/json'; options.payload = JSON.stringify(body); }
  var last = null;
  for (var attempt = 0; attempt < AMUWA_RETRIES; attempt++) {
    var res;
    try {
      res = UrlFetchApp.fetch(s.url + path, options);
    } catch (err) {
      last = new Error('The CRM could not be reached (' + String(err && err.message || err).slice(0, 120) + ').');
      Utilities.sleep(1000 * Math.pow(2, attempt));
      continue;
    }
    var code = res.getResponseCode();
    var json = null;
    try { json = JSON.parse(res.getContentText()); } catch (ignored) { json = null; }
    if (code >= 200 && code < 300 && json && json.success) return json;
    var msg = json && json.error && json.error.message ? json.error.message : 'The CRM answered with status ' + code + '.';
    if (code === 401) throw new Error('The CRM refused the key. Check the key in Connection settings (it may have been replaced or switched off).');
    if (code === 403) throw new Error(msg);
    // a retry is safe: the same batch is answered with the first result and creates nothing twice
    if (code === 429 || code >= 500) { last = new Error(msg); Utilities.sleep(1000 * Math.pow(2, attempt)); continue; }
    throw new Error(msg);
  }
  throw last || new Error('The CRM did not answer.');
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// the sheet
// ---------------------------------------------------------------------------------------------------------------------------------------
function amuwaNorm_(v) { return String(v == null ? '' : v).replace(/\*/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }

function amuwaSetupTemplate() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(AMUWA_SHEET_NAME);
  if (sh && sh.getLastRow() > 1) { ui.alert('The "' + AMUWA_SHEET_NAME + '" tab already has data. Nothing was changed.'); return; }
  if (!sh) sh = ss.insertSheet(AMUWA_SHEET_NAME);
  var headers = AMUWA_COLUMNS.map(function (c) { return c.header + (c.required ? ' *' : ''); }).concat(AMUWA_RESULT_HEADERS);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#eef2ff');
  sh.setFrozenRows(1);
  sh.getRange(1, 3, 1000, 2).setNumberFormat('@');   // mobile numbers stay text (no 9.0E+9, no lost zeros)
  sh.getRange(1, headers.length - 2, 1, 3).setBackground('#f1f5f9');
  ui.alert('The "' + AMUWA_SHEET_NAME + '" tab is ready. Fill one lead per row from row 2. * = required.\n\n' +
    'Assigned Employee Email: an active employee of the department. Leave it empty to keep the lead with the Department Head.\n' +
    'Department: its name or short name; leave empty if your key covers one department. Interested Services: optional, separate several with ;');
}

/** Finds the tab, the header row and each column by its heading (the order of the columns does not matter). */
function amuwaReadSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(AMUWA_SHEET_NAME);
  if (!sh) throw new Error('There is no "' + AMUWA_SHEET_NAME + '" tab. Use Amuwa CRM > Set up the "' + AMUWA_SHEET_NAME + '" tab.');
  var lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) throw new Error('The "' + AMUWA_SHEET_NAME + '" tab has no lead rows yet.');
  var head = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(amuwaNorm_);
  var idx = {};
  AMUWA_COLUMNS.forEach(function (c) { var i = head.indexOf(amuwaNorm_(c.header)); if (i >= 0) idx[c.key] = i; });
  var missing = AMUWA_COLUMNS.filter(function (c) { return c.required && idx[c.key] === undefined; }).map(function (c) { return c.header; });
  if (missing.length) throw new Error('Row 1 of the "' + AMUWA_SHEET_NAME + '" tab is missing: ' + missing.join(', ') + '.');
  var res = {};
  AMUWA_RESULT_HEADERS.forEach(function (h, n) {
    var i = head.indexOf(amuwaNorm_(h));
    if (i < 0) { i = sh.getLastColumn(); sh.getRange(1, i + 1).setValue(h).setFontWeight('bold').setBackground('#f1f5f9'); head.push(amuwaNorm_(h)); }
    res[n] = i;
  });
  var width = Math.max(sh.getLastColumn(), lastCol);
  var values = sh.getRange(2, 1, lastRow - 1, width).getDisplayValues();
  return { sheet: sh, idx: idx, res: res, values: values };
}

/** The rows to send: not empty, not already created. "row" is the row number in the sheet. */
function amuwaCollectRows_(data) {
  var rows = [];
  for (var r = 0; r < data.values.length; r++) {
    var line = data.values[r];
    var rec = { row: r + 2 };
    var any = false;
    AMUWA_COLUMNS.forEach(function (c) {
      var v = data.idx[c.key] === undefined ? '' : String(line[data.idx[c.key]] == null ? '' : line[data.idx[c.key]]).trim();
      rec[c.key] = v;
      if (v) any = true;
    });
    if (!any) continue;                                              // an empty row
    if (String(line[data.res[0]] || '').trim().toLowerCase() === 'created') continue;   // already in the CRM: never sent again
    rows.push(rec);
  }
  return rows;
}

function amuwaChunks_(rows) {
  var out = [];
  for (var i = 0; i < rows.length; i += AMUWA_CHUNK_ROWS) out.push(rows.slice(i, i + AMUWA_CHUNK_ROWS));
  return out;
}

/** The same rows always give the same batch id, so sending a chunk again (a retry, a second click) can never create a lead twice. */
function amuwaBatchId_(chunk) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(chunk), Utilities.Charset.UTF_8);
  var hex = digest.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  return 'sheet-' + hex;
}

function amuwaWriteResults_(data, results) {
  // three column writes per call (not three per row): a 5000-row sheet must finish inside Google's time limit
  var sh = data.sheet, n = data.values.length;
  var cols = [data.res[0] + 1, data.res[1] + 1, data.res[2] + 1];
  var status = sh.getRange(2, cols[0], n, 1).getValues();
  var message = sh.getRange(2, cols[1], n, 1).getValues();
  var leadId = sh.getRange(2, cols[2], n, 1).getValues();
  var colours = sh.getRange(2, cols[0], n, 1).getBackgrounds();
  var label = { CREATED: 'Created', READY: 'Ready', DUPLICATE: 'Duplicate', INVALID: 'Invalid', FAILED: 'Failed' };
  var colour = { CREATED: '#dcfce7', READY: '#e0f2fe', DUPLICATE: '#fef9c3', INVALID: '#fee2e2', FAILED: '#fee2e2' };
  results.forEach(function (x) {
    var k = Number(x.row) - 2;
    if (!(k >= 0 && k < n)) return;
    var msg = x.message || '';
    if (x.status === 'CREATED' && x.assignment && x.assignment.owner_name) msg = 'Assigned to ' + x.assignment.owner_name;
    if (x.status === 'READY' && x.owner_name) msg = 'Will be assigned to ' + x.owner_name;
    status[k][0] = label[x.status] || x.status;
    colours[k][0] = colour[x.status] || '#ffffff';
    message[k][0] = String(msg).slice(0, 500);
    leadId[k][0] = x.lead_code || x.lead_id || '';
  });
  sh.getRange(2, cols[0], n, 1).setValues(status).setBackgrounds(colours);
  sh.getRange(2, cols[1], n, 1).setValues(message);
  sh.getRange(2, cols[2], n, 1).setValues(leadId);
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// check / upload
// ---------------------------------------------------------------------------------------------------------------------------------------
function amuwaCheckLeads() { amuwaRun_(false); }
function amuwaUploadLeads() { amuwaRun_(true); }

function amuwaCount_(results) {
  var c = { CREATED: 0, READY: 0, DUPLICATE: 0, INVALID: 0, FAILED: 0 };
  results.forEach(function (x) { if (c[x.status] !== undefined) c[x.status]++; });
  return c;
}

function amuwaProblems_(results, limit) {
  var lines = [];
  results.forEach(function (x) {
    if (lines.length < limit && (x.status === 'DUPLICATE' || x.status === 'INVALID' || x.status === 'FAILED')) {
      lines.push('Row ' + x.row + ' (' + (x.status === 'DUPLICATE' ? 'duplicate' : x.status === 'INVALID' ? 'invalid' : 'failed') + '): ' + String(x.message || '').slice(0, 140));
    }
  });
  return lines;
}

function amuwaRun_(send) {
  var ui = SpreadsheetApp.getUi();
  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(30000)) { ui.alert('Another upload of this sheet is running. Wait for it to finish, then try again.'); return; }
  try {
    var data = amuwaReadSheet_();
    var rows = amuwaCollectRows_(data);
    if (!rows.length) { ui.alert('There are no new lead rows to ' + (send ? 'upload' : 'check') + '. (Rows already "Created" are never sent again.)'); return; }
    if (rows.length > AMUWA_MAX_ROWS) { ui.alert('The sheet has ' + rows.length + ' new rows. Upload at most ' + AMUWA_MAX_ROWS + ' at a time: move the rest to another sheet.'); return; }
    var chunks = amuwaChunks_(rows);

    // 1. the CRM checks every row; nothing is saved
    var preview = [];
    for (var i = 0; i < chunks.length; i++) {
      var pr = amuwaCall_('POST', '/leads/bulk/validate', { file_name: data.sheet.getParent().getName(), leads: chunks[i] });
      preview = preview.concat(pr.data.results);
    }
    amuwaWriteResults_(data, preview);
    var pc = amuwaCount_(preview);
    var summary = 'Rows checked: ' + preview.length + '\nReady to upload: ' + pc.READY + '\nDuplicates (already in the CRM or twice in the sheet; they will be skipped): ' + pc.DUPLICATE +
      '\nInvalid (fix them in the sheet): ' + pc.INVALID;
    var problems = amuwaProblems_(preview, 8);
    if (problems.length) summary += '\n\n' + problems.join('\n') + (pc.DUPLICATE + pc.INVALID > problems.length ? '\n... and more: see the "CRM Message" column.' : '');
    if (!send) { ui.alert('Check finished. Nothing was saved.\n\n' + summary); return; }
    if (pc.READY === 0) { ui.alert('Nothing to upload.\n\n' + summary); return; }

    // 2. the person confirms
    var ok = ui.alert('Upload ' + pc.READY + ' lead' + (pc.READY === 1 ? '' : 's') + ' to the CRM?', summary + '\n\nDuplicate and invalid rows are skipped.', ui.ButtonSet.YES_NO);
    if (ok !== ui.Button.YES) { ui.alert('Cancelled. Nothing was uploaded.'); return; }

    // 3. send; every chunk has its own batch id made from its rows
    var all = [];
    var failedChunks = 0;
    var ids = [];
    for (var j = 0; j < chunks.length; j++) {
      try {
        var id = amuwaBatchId_(chunks[j]);
        var r = amuwaCall_('POST', '/leads/bulk', { batch_id: id, file_name: data.sheet.getParent().getName(), leads: chunks[j] });
        ids.push(id);
        all = all.concat(r.data.results);
        amuwaWriteResults_(data, r.data.results);
      } catch (e) {
        failedChunks++;
        chunks[j].forEach(function (row) { all.push({ row: row.row, status: 'FAILED', message: 'Not sent: ' + e.message }); });
        amuwaWriteResults_(data, chunks[j].map(function (row) { return { row: row.row, status: 'FAILED', message: 'Not sent: ' + e.message }; }));
      }
    }
    var rc = amuwaCount_(all);
    PropertiesService.getUserProperties().setProperty('AMUWA_LAST_RUN', JSON.stringify({ at: new Date().toISOString(), created: rc.CREATED, duplicates: rc.DUPLICATE, invalid: rc.INVALID, failed: rc.FAILED, batches: ids.length }));
    var done = 'Leads created: ' + rc.CREATED + '\nDuplicates skipped: ' + rc.DUPLICATE + '\nInvalid rows: ' + rc.INVALID + '\nNot saved (failed): ' + rc.FAILED;
    if (failedChunks) done += '\n\n' + failedChunks + ' part(s) could not be sent. Run "Upload leads" again: rows already created are never sent twice.';
    done += '\n\nThe result of every row is in the "CRM Status" and "CRM Message" columns. Fix the rows that are not "Created" and upload again.';
    ui.alert('Upload finished.\n\n' + done);
  } catch (e) {
    ui.alert('Nothing more was done.\n\n' + e.message);
  } finally {
    lock.releaseLock();
  }
}

function amuwaShowHistory() {
  var ui = SpreadsheetApp.getUi();
  try {
    var r = amuwaCall_('GET', '/leads/bulk?limit=10');
    var items = r.data || [];
    if (!items.length) { ui.alert('No uploads yet.'); return; }
    ui.alert('Recent uploads (newest first)', items.map(function (x) {
      return String(x.created_at).slice(0, 16).replace('T', ' ') + '  ' + (x.department_name || 'no department') + ': ' + x.created + ' created, ' + x.duplicates + ' duplicate, ' +
        (x.invalid + x.failed) + ' not created  [' + String(x.import_id).slice(0, 8) + ']';
    }).join('\n') + '\n\nThe CRM keeps the rows that were not created. The failed-rows file of an upload: GET /leads/bulk/{import_id}?format=csv', ui.ButtonSet.OK);
  } catch (e) {
    ui.alert(e.message);
  }
}

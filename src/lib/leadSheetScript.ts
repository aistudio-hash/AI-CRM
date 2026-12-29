import { LEAD_SHEET_COLUMNS, LEAD_SHEET_KEY_COLUMN, LEAD_SHEET_REQUEST_ROWS, LEAD_SHEET_RESULT_COLUMNS } from '../../shared/leadSheet';

/**
 * The Google Apps Script of Upload Leads (docs/PERSONAL_LEAD_SHEET.md). A Sales employee pastes it once into their sheet (Extensions > Apps Script);
 * it adds the "Amuwa CRM" menu. The CRM is called only when someone clicks a menu item: there is no timer.
 * There is NO key in it: "Connect to Amuwa CRM" asks for the person's key and keeps it in their own Google user properties, so a shared or copied
 * sheet never carries it. "@OnlyCurrentDoc" limits the script to this one spreadsheet.
 */
export const LEAD_SHEET_SCRIPT_VERSION = 1;

export function buildLeadSheetScript(apiBase: string): string {
  const q = (v: unknown) => JSON.stringify(v);
  return `/**
 * @OnlyCurrentDoc
 * Amuwa CRM - upload leads from Google Sheets (version ${LEAD_SHEET_SCRIPT_VERSION}).
 *
 * 1. In your Google Sheet: Extensions > Apps Script. Delete what is there, paste this whole text, click Save.
 * 2. Reload the sheet. The menu "Amuwa CRM" appears (it can take a few seconds).
 * 3. Amuwa CRM > Connect to Amuwa CRM, and paste your key from the CRM (Upload Leads > Get my key).
 *    The first time, Google asks you to allow the script to edit this sheet and to connect to the CRM: allow both.
 * Never write your key into the sheet or into this script.
 */
var CRM_URL = ${q(apiBase)};
var CRM_REQUEST_ROWS = ${LEAD_SHEET_REQUEST_ROWS};
var CRM_COLUMNS = ${q(LEAD_SHEET_COLUMNS.map(c => ({ key: c.key, label: c.label, required: c.required })))};
var CRM_RESULTS = ${q(LEAD_SHEET_RESULT_COLUMNS)};
var CRM_KEY_COLUMN = ${q(LEAD_SHEET_KEY_COLUMN)};
var CRM_STOP_AFTER_MS = 4.5 * 60 * 1000;   // Google stops a script after 6 minutes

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

// ---------------------------------------------------------------- the sheet
function crmHeading_(v) { return String(v == null ? '' : v).replace(/\\(.*?\\)|\\*/g, '').replace(/\\s+/g, ' ').trim().toLowerCase(); }
function crmText_(v) {
  if (v === '' || v == null) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (typeof v === 'number') return isFinite(v) ? String(v) : '';
  return String(v).trim().slice(0, 5000);
}
function crmPhone_(v) {
  var d = String(v).replace(/\\D/g, '');
  if (d.length === 12 && d.indexOf('91') === 0) return d.slice(2);
  if (d.length === 11 && d.charAt(0) === '0') return d.slice(1);
  return d;
}
// Finds each column by its heading (you may reorder them) and adds the CRM's own columns when they are missing. An empty sheet gets all headings.
function crmColumns_(sheet) {
  if (sheet.getLastRow() === 0) {
    var all = CRM_COLUMNS.map(function (c) { return c.label + (c.required ? ' *' : ''); }).concat(CRM_RESULTS, [CRM_KEY_COLUMN]);
    sheet.getRange(1, 1, 1, all.length).setValues([all]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    sheet.hideColumns(all.length);
  }
  var width = sheet.getLastColumn();
  var head = sheet.getRange(1, 1, 1, width).getValues()[0].map(crmHeading_);
  var at = {}, missing = [];
  CRM_COLUMNS.forEach(function (c) {
    var i = head.indexOf(crmHeading_(c.label));
    if (i >= 0) at[c.key] = i; else if (c.required) missing.push(c.label);
  });
  if (missing.length) throw new Error('Row 1 of this sheet has no heading: ' + missing.join(', ') + '.\\n\\nOpen the sheet with your leads, or use the Amuwa CRM template.');
  CRM_RESULTS.concat([CRM_KEY_COLUMN]).forEach(function (label) {
    var i = head.indexOf(crmHeading_(label));
    if (i < 0) {
      i = width++;
      sheet.getRange(1, i + 1).setValue(label).setFontWeight('bold');
      if (label === CRM_KEY_COLUMN) sheet.hideColumns(i + 1);
    }
    at[label] = i;
  });
  return at;
}
// The filled rows. The hidden column holds "import key|phone number": the phone tells a copied or changed row from the one that was uploaded.
function crmRows_(sheet, at) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var rows = [], count = {};
  sheet.getRange(2, 1, last - 1, sheet.getLastColumn()).getValues().forEach(function (v, n) {
    var data = {}, filled = false;
    CRM_COLUMNS.forEach(function (c) { data[c.key] = at[c.key] == null ? '' : crmText_(v[at[c.key]]); if (data[c.key]) filled = true; });
    if (!filled || (data.businessName === 'Example Traders' && crmPhone_(data.phone) === '9000000000')) return;
    var mark = crmText_(v[at[CRM_KEY_COLUMN]]).split('|');
    var x = { row: n + 2, data: data, status: crmText_(v[at['Import Status']]), error: crmText_(v[at['Error Message']]), key: mark[0], sentPhone: mark[1] || '' };
    if (x.key) count[x.key] = (count[x.key] || 0) + 1;
    rows.push(x);
  });
  var kept = {};
  // a copied row brings the key and the "Uploaded" of the first one along: the row whose phone was uploaded keeps them, the others are new leads
  rows.forEach(function (x) { if (x.key && count[x.key] > 1 && !kept[x.key] && x.sentPhone === crmPhone_(x.data.phone)) kept[x.key] = x.row; });
  rows.forEach(function (x) {
    if (!x.key || count[x.key] < 2) return;
    if (!kept[x.key]) kept[x.key] = x.row;
    if (kept[x.key] !== x.row) { x.key = ''; x.status = ''; x.error = ''; }
  });
  // a duplicate whose phone number was corrected is new again
  rows.forEach(function (x) { if (x.status === 'Duplicate' && x.sentPhone !== crmPhone_(x.data.phone)) x.status = ''; });
  return rows;
}
function crmProblem_(d) {
  var p = [], mail = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
  if (!d.businessName) p.push('Business Name is required.');
  if (!d.phone) p.push('Phone Number is required.');
  else if (!/^[6-9][0-9]{9}$/.test(crmPhone_(d.phone))) p.push('Phone Number must be a 10-digit Indian mobile number.');
  if (d.email && !mail.test(d.email)) p.push('Email is not a valid e-mail address.');
  if (d.assigneeEmail && !mail.test(d.assigneeEmail)) p.push('Assigned Employee Email is not a valid e-mail address.');
  if (d.teamLeadEmail && !mail.test(d.teamLeadEmail)) p.push('Assigned Team Lead Email is not a valid e-mail address.');
  return p.join(' ');
}
// Text only: a value that starts like a formula is written as plain text.
function crmPlain_(v) { return /^[=+@-]/.test(String(v)) ? "'" + v : v; }
// Writes whole pieces of a column at once (one call per cell is very slow). changes: { row: { heading: value } }
function crmWrite_(sheet, at, changes) {
  var rows = Object.keys(changes).map(Number);
  if (!rows.length) return;
  var first = Math.min.apply(null, rows), last = Math.max.apply(null, rows), n = last - first + 1;
  CRM_RESULTS.concat([CRM_KEY_COLUMN]).forEach(function (label) {
    if (!rows.some(function (r) { return changes[r][label] !== undefined; })) return;
    var range = sheet.getRange(first, at[label] + 1, n, 1), values = range.getValues();
    values = values.map(function (v, i) {
      var c = changes[first + i];
      return [c && c[label] !== undefined ? crmPlain_(c[label]) : (typeof v[0] === 'string' ? crmPlain_(v[0]) : v[0])];
    });
    range.setValues(values);
    if (label === 'Import Date') range.setNumberFormat('dd-mmm-yyyy hh:mm');
  });
}
function crmResult_(status, leadCode, error) { return { 'Import Status': status, 'CRM Lead ID': leadCode || '', 'Import Date': new Date(), 'Error Message': error || '' }; }

// ---------------------------------------------------------------- the CRM
function crmKey_() {
  var key = PropertiesService.getUserProperties().getProperty('AMUWA_CRM_KEY');
  if (!key) throw new Error('This sheet is not connected yet. Click Amuwa CRM > Connect to Amuwa CRM and paste your key.');
  return key;
}
function crmCall_(method, path, body, key) {
  for (var attempt = 1; ; attempt++) {
    var code = 0, out = null;
    try {
      var res = UrlFetchApp.fetch(CRM_URL + path, {
        method: method, contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + (key || crmKey_()) },
        payload: body ? JSON.stringify(body) : undefined
      });
      code = res.getResponseCode();
      try { out = JSON.parse(res.getContentText()); } catch (e) { out = null; }
    } catch (e) {
      if (/not connected yet/.test(e.message)) throw e;
    }
    if (out && out.success) return out.data;
    // busy, or the answer was lost: ask again. The same rows carry the same keys, so nothing is added twice.
    if (attempt < 4 && (code === 0 || code === 409 || code === 429 || code >= 502)) { Utilities.sleep(4000 * attempt); continue; }
    throw new Error(out && out.error && out.error.message ? out.error.message : 'The CRM did not answer. Check your internet connection and try again in a minute.');
  }
}
function crmBody_(part, uploadId, sheet, last, preview) {
  return { uploadId: uploadId, sheetName: sheet.getName().slice(0, 100), last: last, preview: preview, rows: part.map(function (x) {
    var o = { row: x.row, importKey: x.key };
    for (var k in x.data) o[k] = x.data[k];
    return o;
  }) };
}
function crmLeads_(n) { return n + (n === 1 ? ' lead' : ' leads'); }
function crmList_(lines, max) { return lines.slice(0, max).join('\\n') + (lines.length > max ? '\\n... and ' + (lines.length - max) + ' more.' : ''); }
function crmRun_(work) { try { work(SpreadsheetApp.getUi()); } catch (e) { SpreadsheetApp.getUi().alert(e.message); } }

// ---------------------------------------------------------------- the menu
function crmConnect() {
  crmRun_(function (ui) {
    crmColumns_(SpreadsheetApp.getActiveSheet());
    var saved = PropertiesService.getUserProperties().getProperty('AMUWA_CRM_KEY');
    var answer = ui.prompt('Connect to Amuwa CRM', 'Paste your key from the CRM (Upload Leads > Get my key).' + (saved ? '\\nLeave it empty to test the key you already entered.' : ''), ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK) return;
    var key = answer.getResponseText().trim() || saved;
    if (!key) { ui.alert('No key was entered.'); return; }
    if (!/^crmls_[A-Za-z0-9_-]{43}$/.test(key)) { ui.alert('This is not an upload key. It starts with crmls_: copy it again from the CRM.'); return; }
    var c = crmCall_('get', '/integrations/lead-sheet/status', null, key);
    PropertiesService.getUserProperties().setProperty('AMUWA_CRM_KEY', key);
    ui.alert('Connected to Amuwa CRM as ' + c.connectedAs + '.\\n\\nLeads you upload from this sheet are saved with your CRM permissions.');
  });
}
function crmValidate() {
  crmRun_(function (ui) {
    var sheet = SpreadsheetApp.getActiveSheet(), at = crmColumns_(sheet), ok = 0, lines = [], changes = {};
    crmRows_(sheet, at).forEach(function (x) {
      if (x.status === 'Uploaded' || x.status === 'Duplicate') return;
      var p = crmProblem_(x.data);
      if (p) lines.push('Row ' + x.row + ': ' + p); else ok++;
      changes[x.row] = { 'Import Status': p ? 'Invalid' : 'Ready', 'Error Message': p };
    });
    crmWrite_(sheet, at, changes);
    ui.alert('Ready to upload: ' + crmLeads_(ok) + '.\\nTo correct: ' + crmLeads_(lines.length) + '.' + (lines.length ? '\\n\\n' + crmList_(lines, 15) : ''));
  });
}
function crmPreview() {
  crmRun_(function (ui) {
    var sheet = SpreadsheetApp.getActiveSheet(), at = crmColumns_(sheet);
    var rows = crmRows_(sheet, at).filter(function (x) { return x.status !== 'Uploaded' && x.status !== 'Duplicate'; });
    if (!rows.length) { ui.alert('There are no new leads.'); return; }
    var part = rows.slice(0, 5 * CRM_REQUEST_ROWS), ready = [], wrong = [], dup = 0, seen = {}, byRow = {};
    part.forEach(function (x) { byRow[x.row] = x; if (!x.key) x.key = Utilities.getUuid().replace(/-/g, ''); });
    for (var b = 0; b < part.length; b += CRM_REQUEST_ROWS) {
      crmCall_('post', '/integrations/lead-sheet/upload', crmBody_(part.slice(b, b + CRM_REQUEST_ROWS), Utilities.getUuid(), sheet, false, true)).results.forEach(function (r) {
        var x = byRow[r.row], phone = crmPhone_(x.data.phone);
        if (r.outcome === 'READY' && !seen[phone]) { seen[phone] = true; ready.push('Row ' + r.row + ': ' + x.data.businessName + ', for ' + r.ownerName); }
        else if (r.outcome === 'READY' || r.outcome === 'DUPLICATE' || r.outcome === 'ALREADY') dup++;
        else wrong.push('Row ' + r.row + ': ' + r.message);
      });
    }
    ui.alert('Preview: nothing was saved.' + (rows.length > part.length ? ' (The first ' + part.length + ' of ' + rows.length + ' new rows.)' : '') +
      '\\n\\nWill be uploaded: ' + crmLeads_(ready.length) + '.\\nDuplicates: ' + crmLeads_(dup) + '.\\nTo correct: ' + crmLeads_(wrong.length) + '.' +
      (ready.length ? '\\n\\n' + crmList_(ready, 8) : '') + (wrong.length ? '\\n\\nTo correct:\\n' + crmList_(wrong, 8) : ''));
  });
}
function crmUploadSelected() {
  var list = SpreadsheetApp.getActiveRangeList(), wanted = {};
  (list ? list.getRanges() : []).forEach(function (g) { for (var i = 0; i < g.getNumRows(); i++) wanted[g.getRow() + i] = true; });
  crmUpload_(function (x) { return wanted[x.row] && x.status !== 'Uploaded'; }, 'The selected rows have no new leads. Click on the rows you want to upload, then try again.');
}
function crmUploadAll() { crmUpload_(function (x) { return x.status !== 'Uploaded' && x.status !== 'Duplicate'; }, 'There are no new leads to upload.'); }
function crmUpload_(pick, nothing) {
  crmRun_(function (ui) {
    var lock = LockService.getDocumentLock(), started = Date.now();
    if (!lock.tryLock(2000)) { ui.alert('An upload from this sheet is already running. Wait until it has finished.'); return; }
    try {
      crmKey_();
      var sheet = SpreadsheetApp.getActiveSheet(), at = crmColumns_(sheet);
      var rows = crmRows_(sheet, at).filter(pick);
      if (!rows.length) { ui.alert(nothing); return; }
      var send = [], failures = [], changes = {}, total = { created: 0, already: 0, duplicates: 0 };
      rows.forEach(function (x) {
        var p = crmProblem_(x.data);
        if (p) { failures.push('Row ' + x.row + ': ' + p); changes[x.row] = crmResult_('Failed', '', p); return; }
        if (!x.key) x.key = Utilities.getUuid().replace(/-/g, '');
        changes[x.row] = {};
        changes[x.row][CRM_KEY_COLUMN] = x.key + '|' + crmPhone_(x.data.phone);
        send.push(x);
      });
      crmWrite_(sheet, at, changes);   // the keys are in the sheet BEFORE anything is sent: a second click can never add a lead twice
      SpreadsheetApp.flush();
      var uploadId = Utilities.getUuid(), done = 0, stopped = '';
      while (done < send.length) {
        var part = send.slice(done, done + CRM_REQUEST_ROWS), late = Date.now() - started > CRM_STOP_AFTER_MS, out;
        try {
          out = crmCall_('post', '/integrations/lead-sheet/upload', crmBody_(part, uploadId, sheet, late || done + part.length >= send.length, false));
        } catch (e) { stopped = e.message; break; }
        crmSave_(sheet, at, out.results, part, total, failures);
        done += part.length;
        if (late && done < send.length) { stopped = 'Google allows a script to run for a few minutes only.'; break; }
      }
      ui.alert('SUCCESS: ' + crmLeads_(total.created) + ' uploaded.' + '\\nFAILED: ' + crmLeads_(failures.length) + '.\\nDUPLICATES: ' + crmLeads_(total.duplicates) + '.' +
        (total.already ? '\\nUploaded earlier: ' + crmLeads_(total.already) + ' (not added again).' : '') +
        (stopped ? '\\n\\nNOT SENT YET: ' + crmLeads_(send.length - done) + '. ' + stopped + '\\nClick Upload All New Leads again to continue: nothing is added twice.' : '') +
        (failures.length ? '\\n\\n' + crmList_(failures, 15) : ''));
    } finally { lock.releaseLock(); }
  });
}
// The results go to the rows by their key, not by their number: somebody may have sorted the sheet or added a row meanwhile.
function crmSave_(sheet, at, results, part, total, failures) {
  var place = {}, changes = {}, last = sheet.getLastRow();
  sheet.getRange(2, at[CRM_KEY_COLUMN] + 1, Math.max(last - 1, 1), 1).getValues().forEach(function (v, i) { place[String(v[0]).split('|')[0]] = i + 2; });
  results.forEach(function (r) {
    var row = place[r.importKey], result;
    if (r.outcome === 'CREATED') { total.created++; result = crmResult_('Uploaded', r.leadCode, ''); }
    else if (r.outcome === 'ALREADY') { total.already++; result = crmResult_('Uploaded', r.leadCode, r.leadCode ? '' : r.message); }
    else if (r.outcome === 'DUPLICATE') { total.duplicates++; result = crmResult_('Duplicate', '', r.message); }
    else { failures.push('Row ' + (row || r.row) + ': ' + r.message); result = crmResult_('Failed', '', r.message); }
    if (row) changes[row] = result;
  });
  crmWrite_(sheet, at, changes);
}
function crmHistory() {
  crmRun_(function (ui) {
    var c = crmCall_('get', '/integrations/lead-sheet/status');
    var lines = c.history.map(function (h) {
      return Utilities.formatDate(new Date(h.at), Session.getScriptTimeZone(), 'dd MMM yyyy HH:mm') + ' (' + h.sheet + '): ' + h.created + ' uploaded, ' + h.failed + ' failed, ' + h.duplicates + ' duplicates';
    });
    ui.alert('Upload history of ' + c.connectedAs + '\\n\\nUploaded: ' + c.totals.created + '   Failed: ' + c.totals.failed + '   Duplicates: ' + c.totals.duplicates + '\\n\\n' + (lines.length ? crmList_(lines, 15) : 'No uploads yet.'));
  });
}
function crmFailed() {
  crmRun_(function (ui) {
    var sheet = SpreadsheetApp.getActiveSheet(), at = crmColumns_(sheet);
    var bad = crmRows_(sheet, at).filter(function (x) { return x.status === 'Failed' || x.status === 'Invalid'; });
    if (!bad.length) { ui.alert('There are no failed rows.'); return; }
    ui.alert(bad.length + (bad.length === 1 ? ' row' : ' rows') + ' to correct:\\n\\n' + crmList_(bad.map(function (x) { return 'Row ' + x.row + ' (' + (x.data.businessName || 'no business name') + '): ' + x.error; }), 25) +
      '\\n\\nCorrect them in the sheet, then click Upload All New Leads.');
  });
}
`;
}

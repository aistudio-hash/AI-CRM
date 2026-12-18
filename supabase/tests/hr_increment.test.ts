/**
 * Increment Letter (no database): the arithmetic and the checks on the salary amounts, the wording rules (no hand-typed amounts or dates), the request
 * schema, and the PDF drawn on the company letterhead with the authorized signature and stamp. Run: npm run test:unit
 * Set INCREMENT_PDF_OUT=<file> to keep the PDF of the example letter for a look.
 */
import fs from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import {
  computeIncrement, DEFAULT_INCREMENT_CONTENT, incrementTemplate, incrementValues, incrementWordingProblems, salaryOnRecord
} from '../../shared/hrIncrement.js';
import { hrDocRequestSchema, hrIncrementFieldsSchema } from '../../shared/validation.js';
import { HrDocumentService } from '../../server/services/HrDocumentService.js';
import { renderOfferTemplatePdf } from '../../server/hrDocuments/offerTemplate.js';
import { INCREMENT_LAYOUT, INCREMENT_LETTERHEAD_BASE64, INCREMENT_SIGNATURE_PNG_BASE64, INCREMENT_SIGNATURE_SIZE } from '../../server/hrDocuments/incrementAssets.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++;
  console.log(`ok - ${label}`);
}

// ---- arithmetic
const r1 = computeIncrement(20000, 2500);
check(r1.ok && r1.figures.revised === 22500 && r1.figures.percentText === '12.5', 'revised = previous + increment; 2500 on 20000 is 12.5%', r1);
const r2 = computeIncrement(18000, 2000);
check(r2.ok && r2.figures.percentText === '11.11' && r2.figures.revised === 20000, '2000 on 18000 is 11.11%', r2);
const r3 = computeIncrement(30000, 3000);
check(r3.ok && r3.figures.percentText === '10', 'a whole percentage has no decimals', r3);
const r4 = computeIncrement(3, 1);
check(r4.ok && r4.figures.percentText === '33.33', 'rounding is to two decimals', r4);
const r5 = computeIncrement(200, 1);
check(r5.ok && r5.figures.percentText === '0.5', 'half a percent', r5);
check(!computeIncrement(0, 100).ok && !computeIncrement(1000, 0).ok && !computeIncrement(1000, -5).ok && !computeIncrement(1000.5, 10).ok && !computeIncrement(NaN, 10).ok
  && !computeIncrement('1000', 10).ok && !computeIncrement(99_99_99_999, 1).ok, 'zero, negative, fractional, non-numeric and too-large amounts are refused');
check(salaryOnRecord('₹18,000/- per month (Fixed)') === 18000 && salaryOnRecord('25000') === 25000 && salaryOnRecord('') === null && salaryOnRecord(null) === null && salaryOnRecord('as per policy') === null,
  'the salary on the HR record is read when it is a figure, otherwise "not available"');

// ---- wording
check(incrementWordingProblems(DEFAULT_INCREMENT_CONTENT).length === 0, 'the standard wording is accepted');
check(incrementWordingProblems({ ...DEFAULT_INCREMENT_CONTENT, closing: ['Your salary is now ₹25,000.'] }).length > 0, 'a rupee amount typed into the wording is refused');
check(incrementWordingProblems({ ...DEFAULT_INCREMENT_CONTENT, closing: ['Effective from 1 April 2026.'] }).length > 0, 'a year typed into the wording is refused');
check(incrementWordingProblems({ ...DEFAULT_INCREMENT_CONTENT, closing: ['Dear {nmae}'] }).length > 0, 'an unknown placeholder is refused');
check(incrementWordingProblems({ ...DEFAULT_INCREMENT_CONTENT, closing: ['Half **bold'] }).length > 0, 'an unclosed bold marker is refused');

// ---- request schema
const fields = { letterDate: '2026-08-13', incrementEffectiveDate: '2026-09-01', previousMonthlySalary: 20000, incrementAmount: 2500 };
check(hrIncrementFieldsSchema.safeParse(fields).success, 'valid values are accepted');
check(!hrIncrementFieldsSchema.safeParse({ ...fields, revisedMonthlySalary: 1 }).success && !hrIncrementFieldsSchema.safeParse({ ...fields, employeeName: 'X Y' }).success,
  'the browser cannot send the revised salary or the employee details (the server computes / reads them)');
check(!hrIncrementFieldsSchema.safeParse({ ...fields, incrementAmount: 0 }).success && !hrIncrementFieldsSchema.safeParse({ ...fields, previousMonthlySalary: '20000' }).success
  && !hrIncrementFieldsSchema.safeParse({ ...fields, incrementEffectiveDate: '2026-02-30' }).success && !hrIncrementFieldsSchema.safeParse({ ...fields, remarks: 'a {b} **c**' }).success,
  'zero increment, text amounts, impossible dates and markup in the remarks are refused');
check(hrDocRequestSchema.safeParse({ type: 'INCREMENT', employeeKey: 'HR:abc', fields }).success, 'an INCREMENT request is accepted by the letter request schema');

// ---- the PDF
const figures = (computeIncrement(20000, 2500) as Extract<ReturnType<typeof computeIncrement>, { ok: true }>).figures;
const print = (over: Partial<Parameters<typeof incrementValues>[0]> = {}, remarks: string | null = null, department: string | null = 'Sales') => {
  const i = { employeeName: 'Priya Sharma', employeeId: 'AMW-0042', designation: 'Business Development Executive', department, letterDate: '2026-08-13', effectiveDate: '2026-09-01', figures, remarks, ...over };
  return renderOfferTemplatePdf({
    content: incrementTemplate(DEFAULT_INCREMENT_CONTENT, !!department, !!remarks), values: incrementValues(i),
    letterhead: { bytes: Buffer.from(INCREMENT_LETTERHEAD_BASE64, 'base64'), layout: INCREMENT_LAYOUT }, documentTitle: 'Increment Letter', letterDateIso: i.letterDate, omitPageNumberOnSinglePage: true,
    signatureImage: { png: Buffer.from(INCREMENT_SIGNATURE_PNG_BASE64, 'base64'), width: 90, height: Math.round((90 * INCREMENT_SIGNATURE_SIZE.height) / INCREMENT_SIGNATURE_SIZE.width) }
  });
};
const a = await print(), b = await print();
if (process.env.INCREMENT_PDF_OUT) fs.writeFileSync(process.env.INCREMENT_PDF_OUT, a);
check(Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0, 'the same values give the same bytes (preview = stored file)');
const doc = await PDFDocument.load(a);
check(doc.getPageCount() === 1 && Math.round(doc.getPage(0).getWidth()) === 596 && Math.round(doc.getPage(0).getHeight()) === 842, 'the letter is one A4 page');
check(doc.getTitle() === 'Increment Letter', 'the file properties carry no sample person');
check(Buffer.compare(Buffer.from(a), Buffer.from(await print({ figures: (computeIncrement(20000, 2600) as typeof r1 & { ok: true }).figures }))) !== 0, 'another amount gives another file');
const long = await PDFDocument.load(await print({}, 'Revised after the half-yearly performance review and approved by the management. '.repeat(3).trim()));
check(long.getPageCount() <= 2, 'long remarks flow onto a second page without error', long.getPageCount());
let refused = '';
try { await print({ employeeName: 'Priya श' }); } catch (e) { refused = (e as Error).message; }
check(/cannot be printed/.test(refused), 'a value the printing font cannot show is refused, never replaced by a question mark', refused);


// ---- the service: the server uses the HR record, computes the figures itself, and stores what it printed (stub repository and storage; no database)
const record = (over: Record<string, unknown> = {}) => ({
  employee: { key: 'HR:E1', code: 'AMW-0042', name: 'Priya Sharma', email: null, department: 'Sales', designation: 'Business Development Executive', joiningDate: '2024-05-04',
    lastWorkingDate: null, status: 'Full-Time', separated: false, monthlySalary: '₹20,000/- per month', workingHours: null, ...over },
  problems: [], ready: true, today: '2026-08-13'
});
let asked: string[] = [];
let recorded: { type: string; fields: Record<string, unknown>; fileName: string } | null = null;
const make = (rec = record()) => new HrDocumentService(
  { prefill: async (_k: string, t: string) => { asked.push(t); return rec; }, record: async (i: typeof recorded & object) => { recorded = i; return { id: 'doc-1', type: 'INCREMENT', employeeName: 'x' }; } } as never,
  { storeGenerated: async (_b: string, _p: string, bytes: Uint8Array) => ({ provider: 'SUPABASE', reference: 'r', etag: null, size: bytes.length }), remove: async () => undefined } as never
);
const body = (f: Record<string, unknown> = {}) => ({ type: 'INCREMENT', employeeKey: 'HR:E1', fields: { ...fields, ...f } });
const pv = await make().preview(body());
check(asked[0] === 'OFFER' && pv.fileName === 'Increment-Letter-Priya-Sharma-2026-08-13.pdf' && (await PDFDocument.load(Buffer.from(pv.pdfBase64, 'base64'))).getPageCount() === 1,
  'the service previews an Increment Letter for the employee of the HR record (eligibility asked as for an Offer Letter)');
const gen = await make().generate(body({ remarks: 'Approved by the management.' }));
const stored = (recorded as unknown as { fields: Record<string, unknown> }).fields;
check(gen.id === 'doc-1' && stored.revisedMonthlySalary === 22500 && stored.incrementPercent === 12.5 && stored.employeeName === 'Priya Sharma' && stored.employeeId === 'AMW-0042'
  && stored.designation === 'Business Development Executive' && stored.salaryOnRecord === 20000 && stored.remarks === 'Approved by the management.', 'the stored letter keeps the computed figures and the HR record\'s employee details', stored);
let err = '';
try { await make().generate(body({ incrementEffectiveDate: '2024-01-01' })); } catch (e) { err = (e as Error).message; }
check(/before the joining date/.test(err), 'an effective date before the joining date on record is refused by the server', err);
err = '';
try { await make(record({ designation: null })).preview(body()); } catch (e) { err = (e as Error).message; }
check(/no designation/.test(err), 'a record without a designation blocks the letter with a clear message', err);
err = '';
try { await make().preview(body({ incrementAmount: -1 })); } catch (e) { err = (e as Error).message; }
check(err !== '', 'an invalid amount is refused by the server too', err);
err = '';
try { await make().preview({ type: 'INCREMENT', employeeKey: 'HR:E1', fields: { ...fields, revisedMonthlySalary: 99999 } }); } catch (e) { err = (e as Error).message; }
check(err !== '', 'a revised salary sent by the browser is refused (the server computes it)', err);
const noDept = await make(record({ department: null })).preview(body());
check(!!noDept.pdfBase64, 'a record without a department still gives a letter (the department line is left out)');

console.log(`=== ${passed} HR INCREMENT LETTER CHECKS PASSED ===`);
process.exit(0);

/**
 * "Add Team Member" from a selected candidate (no database): how the application's details become the Employee Requests form's starting values.
 * The database function (hr_candidate_employee_prefill) is tested in recruiter_workflow_test.sql and the API in api_integration.test.ts.
 * Run: npm run test:unit
 */
import { prefillToForm, takePendingCandidate } from '../../src/components/employees/candidatePrefill.js';
import type { CareerEmployeePrefill } from '../../shared/contracts.js';

let passed = 0;
function check(cond: unknown, label: string, extra?: unknown) {
  if (!cond) {
    console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra));
    process.exit(1);
  }
  passed++;
  console.log(`ok - ${label}`);
}

const base: CareerEmployeePrefill = {
  applicationId: '11111111-1111-4111-8111-111111111111', stage: 'SELECTED',
  fullName: '  Riya Candidate ', email: ' Riya.Candidate@Example.COM ', contactNumber: '98476 503-55',
  designation: 'Telecaller', departmentId: 'dept-sales', department: 'Sales', joiningDate: '2031-02-03', offerStatus: 'ACCEPTED',
};

let v = prefillToForm(base, ['dept-hr', 'dept-sales']);
check(v.fullName === 'Riya Candidate', 'the name is trimmed');
check(v.email === 'riya.candidate@example.com', 'the e-mail is trimmed and lower case');
check(v.contactNumber === '9847650355', 'spaces and dashes are taken out of the phone number');
check(v.joiningDate === '2031-02-03', 'the offer\'s joining date is kept');
check(v.departmentId === 'dept-sales', 'the department is selected when HR may pick it');

v = prefillToForm(base, ['dept-hr']);
check(v.departmentId === null, 'the department stays empty when HR may not pick it in this form (never forced)');

v = prefillToForm({ ...base, joiningDate: null, departmentId: null }, ['dept-sales']);
check(v.joiningDate === '' && v.departmentId === null, 'no offer and no department: the fields stay empty');

v = prefillToForm({ ...base, joiningDate: '03/02/2031' }, ['dept-sales']);
check(v.joiningDate === '', 'a date that is not YYYY-MM-DD is not put in the date field');

v = prefillToForm({ ...base, fullName: '', email: '', contactNumber: '' }, []);
check(v.fullName === '' && v.email === '' && v.contactNumber === '', 'missing details stay empty, nothing is invented');

// the waiting request is taken once
check(takePendingCandidate() === null, 'nothing waits until a screen asks for it');

console.log(`=== ${passed} checks passed ===`);

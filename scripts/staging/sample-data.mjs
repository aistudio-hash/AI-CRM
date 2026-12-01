/**
 * Made-up customers and leads for the TESTING environment (docs/TESTING_ENVIRONMENT.md). Every record is marked "[SAMPLE]", every e-mail is
 * @example.com (a domain that never receives mail) and the data is the same on every run, so seed-sample-data.mjs can skip what exists.
 * The mobile numbers are made up; on staging nothing is ever sent to a number that is not on the testers' list.
 */
const FIRST = ['Aarav', 'Priya', 'Rohan', 'Ananya', 'Vikram', 'Sneha', 'Arjun', 'Kavya', 'Rahul', 'Meera', 'Karan', 'Isha', 'Aditya', 'Pooja', 'Nikhil',
  'Divya', 'Siddharth', 'Neha', 'Varun', 'Riya'];
const LAST = ['Sharma', 'Patel', 'Iyer', 'Reddy', 'Nair', 'Gupta', 'Mehta', 'Joshi', 'Kulkarni', 'Singh', 'Das', 'Rao'];
const BUSINESS = ['Traders', 'Textiles', 'Jewellers', 'Foods', 'Electronics', 'Pharma', 'Motors', 'Interiors', 'Opticals', 'Sweets'];
const CITIES = ['Mumbai', 'Pune', 'Bengaluru', 'Hyderabad', 'Chennai', 'Ahmedabad', 'Jaipur', 'Kolkata', 'Delhi', 'Indore'];
const LEAD_STATUSES = ['NEW', 'CONTACTED', 'INTERESTED', 'READY_TO_BUY'];
const SOURCES = ['Website', 'Referral', 'Instagram', 'Walk-in', 'Exhibition'];

/** A made-up 10-digit mobile number the CRM accepts (starts 6-9, varied digits, not a counting run), the n-th of a fixed sequence. */
function mobile(n) {
  const ten = String(7_000_000_000 + ((n * 7_919_351 + 1_234_567) % 2_999_999_999));
  return `+91 ${ten.slice(0, 5)} ${ten.slice(5)}`;
}
const person = n => `${FIRST[n % FIRST.length]} ${LAST[(n * 7) % LAST.length]}`;
const business = n => `${LAST[(n * 5) % LAST.length]} ${BUSINESS[n % BUSINESS.length]}`;

export function sampleCustomers() {
  return Array.from({ length: 30 }, (_, i) => {
    const n = i + 1;
    return {
      name: `[SAMPLE] ${person(n)}`,
      company: `${business(n)} (sample)`,
      email: `sample.customer.${n}@example.com`,
      phone: mobile(n),
      segment: ['RETAIL', 'WHOLESALE', 'CORPORATE', 'OTHER'][n % 4],
      status: ['ACTIVE', 'ACTIVE', 'PROSPECT', 'INACTIVE'][n % 4],
      notes: 'Made-up record for testing (staging only).'
    };
  });
}

/** `services`: service codes this CRM offers (seed-sample-data.mjs reads them from /pipeline/services). */
export function sampleLeads(services) {
  const pick = services.length ? services : ['WHATSAPP_API'];
  return Array.from({ length: 40 }, (_, i) => {
    const n = i + 101;
    return {
      name: `[SAMPLE] ${person(n)}`,
      company: `${business(n)} (sample)`,
      phone: mobile(n),
      email: `sample.lead.${n}@example.com`,
      city: CITIES[n % CITIES.length],
      leadSource: SOURCES[n % SOURCES.length],
      leadStatus: LEAD_STATUSES[n % LEAD_STATUSES.length],
      services: [pick[n % pick.length]],
      notes: 'Made-up lead for testing (staging only).'
    };
  });
}

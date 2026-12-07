// AI Studio Phase 7c, without a database: the words for the person's ticket work in a daily report
// (which updates and what a reader gets are the database's: supabase/tests/ai_studio_report_tickets_test.sql).
import { ticketCountText, ticketStatusText } from '../../src/components/ai-studio/reportEntryText.js';

let passed = 0;
const check = (ok: unknown, name: string, extra?: unknown) => {
  if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); }
  passed++;
  console.log('ok -', name);
};

check(ticketCountText(1, 1) === '1 ticket update on 1 ticket' && ticketCountText(3, 2) === '3 ticket updates on 2 tickets', 'the counts, singular and plural');
check(ticketStatusText('PENDING', 'IN_PROGRESS') === 'Pending → In progress' && ticketStatusText('TESTING', 'RESOLVED') === 'Testing → Resolved', 'a status change');
check(ticketStatusText('TESTING', 'TESTING') === 'Testing' && ticketStatusText(null, 'NEEDS_INFO') === 'Pending information', 'no change: where it stands');
check(ticketStatusText(null, null) === '' && ticketStatusText(undefined, undefined) === '', 'no status recorded: nothing');
check(ticketStatusText('PENDING', 'SOMETHING_NEW') === 'Pending → SOMETHING_NEW', 'an unknown status as it is');

console.log(`=== AI STUDIO REPORT TICKETS TESTS PASSED (${passed}) ===`);

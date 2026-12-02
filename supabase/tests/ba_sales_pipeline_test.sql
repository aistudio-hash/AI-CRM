-- =============================================================================
-- Business Associate sales pipeline (migration 20270327000100): the Assigned Leads filters and their counts, "Log contact", the stage guard,
-- the new stages in the automatic moves, the Home numbers and "needs attention", and the Team Lead's reassignment with a reason.
-- Runs after the Business Associate suite (uses tc_a, ba_a, ba_b, th_wab, th_wbx and its helpers test.lead / test.bac / test.svcs).
-- =============================================================================
\set ON_ERROR_STOP 1
\set QUIET 1
\echo '--- business associate sales pipeline'
set role authenticated;

\echo '   a fresh hot lead handed over to BA Alpha'
select test.login('tc_a');
select telecaller_lead_save(null, jsonb_build_object('name','Pipe Hot','company','Pipe Hot Co','phone','9811239901','leadSource','Referral'), test.svcs(1), 'HOT', 'INTERESTED');
select test.check((telecaller_lead_convert(test.lead('Pipe Hot'), test.id('ba_a'), null) ->> 'assigneeName') = 'BA Alpha', 'the lead is handed over to BA Alpha');

\echo '   filters'
select test.login('ba_a');
select test.check((select bool_or(x ->> 'name' = 'Pipe Hot') from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'HOT') -> 'items') x), 'Hot: the new hot lead is in it');
select test.check(not coalesce((select bool_or(x ->> 'name' = 'Pipe Hot') from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'COLD') -> 'items') x), false), 'Cold: it is not');
select test.check((select bool_or(x ->> 'name' = 'Pipe Hot') from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'CONTACT_PENDING') -> 'items') x), 'Contact pending: never contacted');
select test.check((select bool_or(x ->> 'name' = 'Pipe Hot') from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'RESEARCH_PENDING') -> 'items') x), 'Research pending: no research yet');
select test.check((select (x ->> 'leadTemperature') = 'HOT' and (x ->> 'converted')::boolean = false and x ->> 'lastContactedAt' is null and x ->> 'researchedAt' is null
                     from jsonb_array_elements(ba_contacts_list('pipe hot') -> 'items') x), 'the row carries the temperature, not converted, not contacted, no research');
select test.check(((ba_contacts_list(null, null, 1, 1, 'HOT') -> 'filterCounts' ->> 'HOT')::int = (ba_contacts_list(null, null, 1, 100, 'HOT') ->> 'total')::int),
  'a filter''s count equals the number of rows it shows');
select test.check(((ba_contacts_list() -> 'filterCounts' ->> 'ALL')::int = (ba_contacts_list() ->> 'total')::int), 'All: the count is the total');
select test.must_fail($$select ba_contacts_list(null, null, 1, 20, 'WARM_ISH')$$, 'an unknown filter is refused', 'Unknown filter');
select test.check((ba_contacts_list(null, 'CONTACTED') ->> 'total') is not null, 'a new stage is accepted as a stage filter');

\echo '   log contact'
select test.must_fail($$select ba_contact_log(test.bac('Pipe Hot'), 'PIGEON', null)$$, 'an unknown channel is refused', 'how you contacted');
select test.check((ba_contact_log(test.bac('Pipe Hot'), 'CALL', 'Owner wants a demo next week') ->> 'stage') = 'CONTACTED', 'logging a call moves a new lead to Contacted');
select test.check((ba_contact_get(test.bac('Pipe Hot')) ->> 'lastContactedAt') is not null, 'and sets the last-contacted date');
select test.check((select bool_or(e ->> 'kind' = 'CONTACT' and e ->> 'note' like 'Contacted by Call.%') from jsonb_array_elements(ba_contact_get(test.bac('Pipe Hot')) -> 'events') e), 'the contact is in the history');
select test.check(not coalesce((select bool_or(x ->> 'name' = 'Pipe Hot') from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'CONTACT_PENDING') -> 'items') x), false), 'it leaves Contact pending');
select test.login('ba_b');
select test.must_fail($$select ba_contact_log(test.bac('Pipe Hot'), 'CALL', null)$$, 'another Business Associate cannot log on it', 'not found');
select test.login('tc_a');
select test.must_fail($$select ba_contact_log(test.bac('Pipe Hot'), 'CALL', null)$$, 'nor can the Telecaller', 'FORBIDDEN');

\echo '   the stage guard'
select test.login('ba_a');
select test.must_fail($$select ba_contact_update(test.bac('Pipe Hot'), '{"stage":"DEMO_SCHEDULED"}')$$, 'Demo scheduled needs a booked demo', 'Schedule the demo first');
select test.must_fail($$select ba_contact_update(test.bac('Pipe Hot'), '{"stage":"DEMO_COMPLETED"}')$$, 'Demo completed needs a completed demo', 'demo completed first');
select test.must_fail($$select ba_contact_update(test.bac('Pipe Hot'), '{"stage":"QUOTATION_SENT"}')$$, 'Quotation sent needs a final quotation', 'Finalise a quotation');
select test.must_fail($$select ba_contact_update(test.bac('Pipe Hot'), '{"stage":"CONVERSION_SUBMITTED"}')$$, 'Conversion submitted needs the lead sent to Accounts', 'Send the lead to Accounts');
select test.must_fail($$select ba_contact_update(test.bac('Pipe Hot'), '{"stage":"CONVERTED"}')$$, 'Converted is not a stage anyone sets', 'Unknown stage');
select test.check((ba_contact_update(test.bac('Pipe Hot'), '{"stage":"DEMO_PROPOSED"}') ->> 'stage') = 'DEMO_PROPOSED', 'a stage without a fact behind it can be set');
reset role;
-- the automatic moves (a booked demo) name In progress; Demo proposed counts as In progress there
select test.check(private.ba_advance(test.bac('Pipe Hot'), 'DEMO_SCHEDULED', array['NEW', 'IN_PROGRESS', 'QUOTATION_PENDING']), 'a booked demo moves a Demo proposed lead to Demo scheduled');
select test.check(not private.ba_advance(test.bac('Pipe Hot'), 'IN_PROGRESS', array['NEW']), 'a move from other stages leaves it alone');
update ba_contacts set stage = 'LOST' where id = test.bac('Pipe Hot');
select test.check(not private.ba_advance(test.bac('Pipe Hot'), 'IN_PROGRESS'), 'nothing moves a Lost lead automatically');
update ba_contacts set stage = 'CONTACTED', next_follow_up = private.hr_today() - 1 where id = test.bac('Pipe Hot');
-- a converted lead's stage is frozen
update customers set lifecycle_stage = 'CUSTOMER' where id = test.lead('Pipe Hot');
set role authenticated;
select test.login('ba_a');
select test.must_fail($$select ba_contact_update(test.bac('Pipe Hot'), '{"stage":"NEGOTIATION"}')$$, 'a converted client''s stage can no longer change', 'already been converted');
select test.check((select bool_or(x ->> 'name' = 'Pipe Hot' and (x ->> 'converted')::boolean) from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'CONVERTED') -> 'items') x), 'Converted: it is in the filter');
select test.check(not coalesce((select bool_or(x ->> 'name' = 'Pipe Hot') from jsonb_array_elements(ba_contacts_list(null, null, 1, 100, 'FOLLOW_UP') -> 'items') x), false), 'a converted client needs no follow-up');
reset role;
update customers set lifecycle_stage = 'LEAD' where id = test.lead('Pipe Hot');
set role authenticated;

\echo '   home'
select test.login('ba_a');
select test.check((ba_home() -> 'filterCounts' ->> 'HOT')::int = (ba_contacts_list(null, null, 1, 1, 'HOT') ->> 'total')::int, 'Home: Hot is counted by the same rule as the list');
select test.check((ba_home() ->> 'convertedContacts') is not null and (ba_home() ->> 'todaysDemos') is not null and (ba_home() ->> 'quotationsSent') is not null, 'Home: the sales numbers are there');
select test.check((select bool_or(p ->> 'contactId' = test.bac('Pipe Hot')::text and p ->> 'kind' = 'FOLLOW_UP_OVERDUE' and p ->> 'reason' like 'Follow-up overdue since%')
                     from jsonb_array_elements(ba_home() -> 'priority') p), 'Needs attention: the overdue follow-up, with its reason');
select test.check((select count(*) = count(distinct p ->> 'contactId') and count(*) <= 10 from jsonb_array_elements(ba_home() -> 'priority') p), 'Needs attention: one row per lead, at most ten');
select test.login('ba_b');
select test.check(not coalesce((select bool_or(p ->> 'contactId' = test.bac('Pipe Hot')::text) from jsonb_array_elements(ba_home() -> 'priority') p), false), 'another BA never sees it');

\echo '   reassignment by the Team Lead'
select test.login('ba_a');
select test.must_fail($$select ba_contact_reassign(test.bac('Pipe Hot'), test.id('ba_b'), null)$$, 'a Business Associate cannot reassign', 'FORBIDDEN');
select test.login('th_wbx');
select test.must_fail($$select ba_contact_reassign(test.bac('Pipe Hot'), test.id('ba_b'), null)$$, 'a Team Lead of another team cannot', 'not found');
select test.login('th_wab');
select test.must_fail($$select ba_contact_reassign(test.bac('Pipe Hot'), test.id('ba_x'), null)$$, 'nor give it to a BA of another department', 'Business Associate of the department');
select test.must_fail($$select ba_contact_reassign(test.bac('Pipe Hot'), test.id('ba_b'), repeat('x', 501))$$, 'a reason over 500 characters is refused', 'too long');
select test.check((ba_contact_reassign(test.bac('Pipe Hot'), test.id('ba_b'), 'BA Alpha is on leave') ->> 'assignedTo') = test.id('ba_b')::text, 'the Team Lead reassigns within their team');
reset role;
select test.check((select count(*) = 1 from ba_contact_events where contact_id = test.bac('Pipe Hot') and kind = 'REASSIGNED' and note like '%Reason: BA Alpha is on leave'), 'the reason is in the history');
select test.check((select count(*) = 1 from audit_logs where action = 'BA_CONTACT_REASSIGNED' and entity_id = test.bac('Pipe Hot') and metadata ->> 'reason' = 'BA Alpha is on leave'), 'and in the audit log');
set role authenticated;
select test.login('ba_b');
select test.check((ba_contact_get(test.bac('Pipe Hot')) ->> 'name') = 'Pipe Hot', 'BA Beta now has it');
select test.login('ba_a');
select test.must_fail($$select ba_contact_get(test.bac('Pipe Hot'))$$, 'and BA Alpha no longer does', 'not found');
select test.login('dh_wab');
select test.check((ba_contact_reassign(test.bac('Pipe Hot'), test.id('ba_a')) ->> 'assignedTo') = test.id('ba_a')::text, 'the Department Head still reassigns, without a reason (the old two arguments)');
reset role;

\echo '   the Telecaller hands over without choosing: a Business Associate of the department gets it'
set role authenticated;
select test.login('tc_a');
select telecaller_lead_save(null, jsonb_build_object('name','Pipe Auto','company','Pipe Auto Co','phone','9811239902','leadSource','Referral'), test.svcs(1), 'COLD', 'INTERESTED');
select test.check((telecaller_lead_convert(test.lead('Pipe Auto'), null, null) ->> 'assignedTo')::uuid in (test.id('ba_a'), test.id('ba_b')), 'no BA chosen: one of the department is picked');

\echo '   My Demos and the Business Associate see the same demo'
select test.login('ba_a');
select test.check(((ba_demo_save(null, test.bac('Pipe Hot'), jsonb_build_object('title', 'Pipe demo', 'startsAt', (now() + interval '9 days 3 hours')::text,
  'endsAt', (now() + interval '9 days 4 hours')::text, 'mode', 'ONLINE', 'location', 'Google Meet', 'meetingLink', 'https://meet.example.com/pipe')) ->> 'id') is not null), 'the BA schedules a demo');
select test.login('tc_a');
select test.check((select (x ->> 'status') = 'SCHEDULED' and (x ->> 'temperature') = 'HOT' and (x -> 'businessAssociate' ->> 'id')::uuid = test.id('ba_a')
                          and (x ->> 'meetingLink') = 'https://meet.example.com/pipe' and (x ->> 'bookedVia') is distinct from 'PIPELINE'
                     from jsonb_array_elements(demo_bookings_mine(0, 100) -> 'items') x where x ->> 'title' = 'Pipe demo'),
  'My Demos: the demo the BA scheduled for the handed-over lead, with Hot, the BA and the Meet link');
reset role;
select test.check((select count(*) = 1 from notifications where recipient_id = test.id('tc_a') and type = 'BA_DEMO_UPDATED' and entity_id = (select id from ba_demos where title = 'Pipe demo') and title = 'Demo scheduled for your lead'), 'the Telecaller is told');
set role authenticated;
select test.login('ba_a');
select ba_demo_save((select id from ba_demos where title = 'Pipe demo'), test.bac('Pipe Hot'), jsonb_build_object('title', 'Pipe demo', 'startsAt', (now() + interval '10 days 3 hours')::text,
  'endsAt', (now() + interval '10 days 4 hours')::text, 'mode', 'ONLINE', 'location', 'Google Meet', 'meetingLink', 'https://meet.example.com/pipe'));
select test.login('tc_a');
select test.check((select (x ->> 'status') = 'RESCHEDULED' and (x ->> 'rescheduleCount')::int = 1 from jsonb_array_elements(demo_bookings_mine(0, 100) -> 'items') x where x ->> 'title' = 'Pipe demo'),
  'My Demos: the BA''s reschedule shows');
select test.login('ba_a');
select ba_demo_status((select id from ba_demos where title = 'Pipe demo'), 'CANCELLED', 'Client travelling', null);
select test.login('tc_a');
select test.check((select (x ->> 'status') = 'CANCELLED' from jsonb_array_elements(demo_bookings_mine(0, 100) -> 'items') x where x ->> 'title' = 'Pipe demo'), 'My Demos: the cancellation shows');
reset role;
select test.check((select count(*) = 3 from notifications where recipient_id = test.id('tc_a') and type = 'BA_DEMO_UPDATED' and entity_id = (select id from ba_demos where title = 'Pipe demo')), 'the Telecaller is told of the move and the cancellation too');
select test.check((select count(*) = 0 from notifications where recipient_id = test.id('ba_a') and type = 'BA_DEMO_UPDATED' and entity_id = (select id from ba_demos where title = 'Pipe demo')), 'the BA is not told of their own changes');
set role authenticated;
select test.login('tc_b');
select test.check(not coalesce((select bool_or(x ->> 'title' = 'Pipe demo') from jsonb_array_elements(demo_bookings_mine(0, 100) -> 'items') x), false), 'another Telecaller never sees it');
select test.login('ba_a');
select test.check((ba_contact_get(test.bac('Pipe Hot')) ? 'telecallerFollowUpAt'), 'the BA sees the Telecaller''s follow-up date field');
reset role;
\echo '--- business associate sales pipeline: passed'

# Careers WhatsApp for every step

Owner decision, 24 Dec 2026: candidates and partners get a WhatsApp message at each step, beside the e-mail. Migration `20270615000100_career_step_whatsapp.sql`.
The one welcome message at sign-up is separate (`CAREERS_WELCOME_WHATSAPP.md`).

| Template (approved in WhatsApp Manager, English) | When | Variables |
| --- | --- | --- |
| `amuwa_application_received` | a candidate applies | first name, job |
| `amuwa_test_ready` | an online test or training test is sent | first name, job |
| `amuwa_interview_update` | an interview is suggested, booked or cancelled | first name, job |
| `amuwa_call_scheduled` | HR plans a call | first name, job, day and time (India) |
| `amuwa_application_update` | stage, hold, decision, document, offer, training, placement | first name, job |
| `amuwa_partner_enquiry` | a partner request arrives | first name |
| `amuwa_partner_update` | its status changes (once per status) | first name |

* **How:** triggers on `career_events` and `partner_requests` queue one row in `career_step_whatsapp`; the server sends right after the request
  (`runCareerStepWhatsApp`, `server/careers/stepWhatsapp.ts`), the 5-minute run sends retries (10 and 30 minutes, then FAILED). Two waiting
  "update" messages about one application are one.
* **Only approved templates:** `CAREERS_WHATSAPP_TEMPLATES` on the Worker, comma separated or `all`. Not set: nothing is sent. A message that waited
  over 24 hours is dropped, so switching a template on never sends old news.
* **Sender, mode and who may receive:** as the welcome's WhatsApp API route (`WHATSAPP_API_URL`, `WHATSAPP_PHONE_NUMBER_ID`, `WhatsApp_Access_Token`;
  `AUTOMATION_MODE_CAREERS_WELCOME_WHATSAPP`, else `AUTOMATION_MODE`; the staging guard; `AUTOMATION_TEST_RECIPIENTS`).
* **Never in the way:** a problem in the queue only warns; the candidate's or HR's action is saved. No valid mobile number: no message.
* **Consent:** the careers site's sign-up agreement, Privacy Policy and partner form say that updates are sent on WhatsApp. That wording must be live
  before the templates are switched on.
* **Tests:** `career_step_whatsapp.test.ts`, `career_step_whatsapp_test.sql`.

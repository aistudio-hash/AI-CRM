# HR: Intern management (Payal Chinchghare only)

Migration `supabase/migrations/20270320000100_hr_intern_management.sql` (safe to run twice).

This feature adds intern management to the HR dashboard for **only the HR members named for it**. The migration names Payal Chinchghare. Every
other HR member, the Super Admin, Department Heads and Team Leads keep exactly what they had: their Staff directory, profile panel and
Internship Reviews page are unchanged, and the database refuses them the new functions.

## Who may use it

* `public.hr_intern_managers` is the list; `private.is_intern_manager()` checks it on every new database function: the caller must be on the list, and
  an active member of the HR department, and not an HR Recruiter.
* The migration adds the single active HR member named "Payal Chinchghare" (spacing and letter case ignored). If no such person, or more than one,
  is found, it adds nobody and prints a notice.
* Only the Super Admin can change the list: `POST /api/v1/hr/internships/managers { profileId, allowed }` (`hr_intern_manager_set`), and see it with
  `GET /api/v1/hr/internships/managers`.
* Hiding the screens is not what protects anything: a refused call is `403 FORBIDDEN`.

## What exists and is reused

| Need | Reused |
| --- | --- |
| Employment type Intern / Employee | The HR record's status (`hr_employees.status`: `Intern`, or `Full-Time` / `Training / Probation`), read through `private.hr_mail_employees()`. The employee status before Intern is kept in `hr_employees.data.statusBeforeIntern` and restored when the person is changed back. An account with no HR record gets one, with the same id the Staff screen uses. No second employee record or account is created. |
| The internship | The existing internship review cycle (`hr_probation_cycles`, `cycle_type = 'INTERNSHIP'`, from `20270312000500`): the same record as the Department Head / CEO evaluations and the T-10 / T-4 reminders. |
| Extension | `private.rv_extend`: the same record moves to its next round, the original due date is kept, and the history goes to `hr_review_extensions`. |
| Completion | `private.rv_internship_outcome('COMPLETE')`: status `COMPLETED`, and the account is not changed. |
| E-mails | The HR e-mail queue `hr_email_events`, which gives unique keys, retries, dry-run / test mode and the delivery status, plus the existing dispatcher and Resend. |

## What is new

On the cycle:

* `dates_set_at` / `dates_set_by`: HR confirmed the dates.
* `due_date_manual`.
* `intern_review_status` (Pending / Reviewed / Completed) and `intern_review_notes`.
* `withdrawn_at`: set when the person is changed back to Employee.
* `pre_intern_end`: set when an untouched confirmation cycle of the same start date became the internship. Changing back to Employee restores that
  cycle with its own dates.

Elsewhere:

* `hr_internship_log` keeps every action with who and when.
* Five new e-mail kinds.

## Screens

* **HR & Operations > Staff:**
  * a department dropdown (All Departments and every department in the database) above the list;
  * each row shows the department, designation, employment type and joining date;
  * the person's profile has **Intern / Employee** beside the existing buttons. For an intern, Intern / Employee replaces *Make permanent employee*.
* **Internship Reviews** (the same sidebar entry):
  * **Interns** tab:
    * cards that filter by status;
    * filters: department, internship status, review status, joining date range, due date range and name;
    * columns: Intern Name, Department, Joining Date, Due Date, Internship Status, Review Status, and the actions View, Edit Dates, Review and Mark Completed;
    * one intern's panel: their details, the dates, extending, the review notes and status, completion, the history, and each e-mail with its
      delivery status.
  * **Review cycles** tab: the existing evaluation list, unchanged.

## Rules

* **Dates**
  * HR chooses the joining date. It is also saved where the HR records keep the person's joining date (the Add-Member details, and the HR
    record), so every HR screen shows the same date, and the daily planner never closes the internship as "joining date changed".
  * The suggested due date is 3 months after the joining date. It uses the `crm_settings` key `hr.internship_months`, or the person's own
    `internshipMonths`, and the last day of the month when that day is missing.
  * HR can choose any other date, which shortens or lengthens the internship. A due date set by hand is kept when the joining date changes.
  * The due date cannot be earlier than the joining date. The joining date must be within the last two years or the next year, and the due date within
    two years of the joining date.
* **Status** (India calendar, from the saved dates):

  | Status | When |
  | --- | --- |
  | Dates not set | No internship record yet. |
  | Upcoming | The joining date is in the future. |
  | Ongoing | It has started and the due date has not been reached. |
  | Due | Today is the due date. |
  | Overdue | The due date has passed and it is not completed. |
  | Completed | Marked completed. |
  | Changed to Employee | Shown only when that filter is chosen. |

  Nothing is overdue merely because 3 months passed since the account was created.
* **Extension:** a later due date for an internship that has started is an extension, on the same record. The status is recalculated at once, and the
  queued reminders for the old date are cancelled.
* **Intern to Employee:** the person leaves the active list. Their internship stays on record (dates, notes, history) and is shown under *Changed to
  Employee*. Choosing Intern again reopens the same internship.
* Nothing changes the person's account, login, role, department, team, reporting line or permissions, and HR cannot change their own type.

## E-mails (Resend, through the existing HR queue)

| E-mail | To | When |
| --- | --- | --- |
| Internship dates (`INTERNSHIP_ASSIGNED`) | the intern and the HR recipients | HR saves new dates |
| Due soon (`INTERNSHIP_DUE_SOON`) | the intern | 7 to 1 days before the due date |
| Overdue (`INTERNSHIP_OVERDUE`) | the intern | the due date has passed |
| Extended (`INTERNSHIP_EXTENDED`) | the intern and the HR recipients | an extension |
| Completed (`INTERNSHIP_COMPLETED`) | the intern and the HR recipients | Mark Completed |

* **Recipients:**
  * The intern's e-mail address comes from their record.
  * The HR recipients are those of the existing configuration, `private.hr_notify_recipients()`: active HR members plus the `crm_settings` key
    `hr.notify_emails`.
  * Nothing is hard-coded.
* **HR's own reminders:** the due and overdue reminders to HR stay the existing T-10 / T-4 review reminders and the weekly overdue reminder, so HR
  gets no second copy. The weekly overdue reminder now uses internship wording for an internship.
* **No duplicates:**
  * Each e-mail has a unique key that includes its dates, so it is queued once, however often the page is opened or the scheduler runs.
  * An extension plans new e-mails for the new date, and completion stops the reminders.
  * Every e-mail keeps its status and timestamps (queued, sent, failed).
* **When they are sent:**
  * After saving dates, an extension or a completion, the server sends the queue at once.
  * The due-soon and overdue e-mails are planned by `public.hr_internship_schedule_emails`, which the scheduler runs after `hr_schedule_emails`
    (`/api/v1/internal/automations/dispatch`, Vercel Cron 09:00 and 10:30 IST).
  * Only internships whose dates HR confirmed get these e-mails.
* **Resend configuration:** nothing new. The server uses the existing `EMAIL_PROVIDER=resend`, `EMAIL_API_KEY`, `EMAIL_FROM` / `EMAIL_FROM_HR` and
  `AUTOMATION_MODE=live`. In `dry_run`, e-mails are prepared and listed as "Prepared (sending is off)".

## API

All calls are made as the signed-in user, and the database checks them.

| Route | What |
| --- | --- |
| `GET /hr/internships/access` | `{ allowed }` |
| `GET /hr/internships` | the list (filters: `departmentId`, `internshipStatus`, `reviewStatus`, `joiningFrom`, `joiningTo`, `dueFrom`, `dueTo`, `q`) |
| `GET /hr/internships/:key` | one internship, with its history, extensions and e-mails (`key`: the account id, or `HR:<record id>`) |
| `POST /hr/internships/type` | `{ employeeKey, type: INTERN \| EMPLOYEE }` |
| `POST /hr/internships/dates` | `{ employeeKey, joiningDate, dueDate?, reason? }` |
| `POST /hr/internships/:key/extend` | `{ newDueDate, reason }` |
| `POST /hr/internships/:key/review` | `{ reviewStatus: PENDING \| REVIEWED, notes? }` |
| `POST /hr/internships/:key/complete` | `{ notes? }` |
| `GET / POST /hr/internships/managers` | the Super Admin's list |

## Deploying

1. Run the migration. If its notice says nobody was added (Payal's name is spelled differently in the CRM), the Super Admin adds her with
   `POST /api/v1/hr/internships/managers`, or in the SQL editor:

   ```sql
   insert into public.hr_intern_managers (profile_id) select id from public.profiles where email = '<her e-mail>' on conflict do nothing;
   ```

2. Deploy the app. Before the migration, the app still works: the access check fails, so nobody sees the new controls, and the scheduler skips the
   missing planner.

## Tests

* `supabase/tests/hr_intern_management_test.sql` covers:
  * who may use it (other HR, the Super Admin and a Team Lead are refused);
  * Intern / Employee, including an untouched confirmation cycle becoming the internship and back;
  * the dates: default, manual and validation;
  * overdue from the saved date;
  * the e-mails once each;
  * extension, review and completion;
  * the filters;
  * back to Employee with the history kept;
  * the Super Admin's list.
* `supabase/tests/intern_management.test.ts` (unit) covers the due-date rule, the schemas and the e-mail texts.
* The API checks (block "intern management API") cover every route and the 403 / 422 cases. The e-mails are checked as they reach a stand-in Resend
  server: sent at once, and the overdue e-mail sent once however often the scheduler runs.

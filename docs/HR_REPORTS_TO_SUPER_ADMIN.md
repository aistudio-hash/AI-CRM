# HR reports to the Super Admin

Migration `20270719000100_hr_reports_to_super_admin.sql`.

* **HR > Submit Reports to Super Admin** (`src/components/hr/mdReports/SubmitReports.tsx`): the named HR member sends an Excel (.xlsx, .xls), CSV or PDF
  file up to 10 MB, or a Google Sheet link, with a title and an optional note. Below it: what they sent and whether it was opened.
* **Super Admin > HR Reviews of AI Studio** (`src/components/superadmin/HrAiStudioReviews.tsx`): every report, newest first, New until it is opened.
  Sending also gives every active Super Admin a notification that opens this page.

**Who sends:** only people in `hr_report_senders` who are active HR members. The migration adds the one active HR member called Simran Kumari (nobody when
none or several match; it says so). To add another: `insert into public.hr_report_senders (profile_id) values ('<id>');`. The menu entry is only a
convenience: every function checks the caller. A sender reads their own reports, the Super Admin all of them, nobody else any.

**Files** are private (bucket `hr-md-reports`), uploaded with a signed single-use link, checked by size and first bytes, and opened through a 2-minute
link. A report is sent only after its file was checked. Sent reports are never changed or deleted. **A Google Sheet stays in Google Drive:** the CRM
keeps the link only, so the sender must share the sheet with the Super Admin's Google account.

**Before the migration is run** the HR menu entry stays hidden and the Super Admin's page says it is not switched on yet.

Tests: `hr_md_reports_test.sql`, the "HR report API" block of `api_integration.test.ts`, `ui_hr_md_reports.test.mjs`, `hr_nav.test.ts`,
`super_admin_nav.test.ts`.

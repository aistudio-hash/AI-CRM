# Attendance: office geofence, work from home, hybrid and field duty — audit and plan

Status: **PLAN; phase 2 (office register, mode OFF) merged; phase 3 (work arrangements) built on branch `claude/attendance-policies`, see §27.** Written 6 December 2026 from a
read-only audit of `staging` at `2ceb773`. No migration, setting, deployment or production record was touched. Every statement below is marked:

* **[verified]** read in the code or the latest migration (file and line given);
* **[decision]** proposed here, to be confirmed by the owner (§24 lists the questions);
* **[unknown]** cannot be known from the repository (live data, devices, server). It must not be stated as fact.

Readers who continue this work: read §0 and §25 (progress) first. When this document and the code disagree, the code and the latest
migration are right; fix this document (`AGENTS.md` §10).

---

## 0. Summary

**What exists [verified].**
* Punch In / Punch Out / lunch with a required device location, server time, idempotent requests, reminders, corrections, HR's register,
  team views, a statement and export.
* Location is checked only for **precision**: accuracy within `attendance_settings.max_location_accuracy_m`, 1000 m by default.
* There is no office, no radius, no distance calculation and no work arrangement anywhere in the schema.
* The biometric endpoint cannot prove presence at an office: one shared secret, the employee's e-mail only, no device, no in/out
  direction, and it never creates a punch.

**What is proposed [decision].**
* Six additive tables: offices, employee policies, allowed offices, hybrid days, remote/field authorisations, punch attempts. Plus new
  nullable columns on `attendance_events` and `attendance_correction_requests`.
* One private resolver, `private.attendance_policy_for(profile, day)`, that every write path calls.
* A server-side haversine check inside the existing `attendance_punch_in` / `attendance_punch_out`. These are the only write paths, so a
  direct RPC call cannot get around the check.
* A three-position switch: **OFF → SHADOW → ENFORCE**. Enforcement applies only to employees whose policy is marked for enforcement.
* Rollback is one setting. It deletes nothing.

**What must not happen [decision, from the brief].**
* No invented coordinates. No unverified office used for enforcement. Unconfigured employees are never blocked or marked absent.
* No continuous tracking. No payroll change. No production migration or deployment without the owner.

---

## 1. Current attendance architecture (audit)

### 1.1 Write path: the browser calls the database directly [verified]

Punch In, Punch Out and lunch **do not pass through the Hono API**. `src/lib/attendance.ts:143-157` calls `getSupabase().rpc(...)`
for `attendance_punch_in`, `attendance_punch_out` and `attendance_lunch`. So:

* There is no Zod schema, no `shared/contracts.ts` type and no Worker rate limit on punches.
* All validation is plpgsql. **This is also the right place for the geofence.** The tables have no grants, so a `security definer`
  function is the only way to write a punch. A check inside it cannot be bypassed by calling PostgREST or the API.

The current functions:

| Function | Latest definition | Notes |
| --- | --- | --- |
| `public.attendance_punch_in(p_location_status text, p_lat numeric, p_lng numeric, p_accuracy integer, p_request uuid)` | `20261230000700_attendance_location_required_register.sql:201-225` | Validates the location **before** the "already punched in today" check. Advisory lock `attendance:<id>`. One PUNCH_IN a day; a repeat returns the day. Calls `private.purge_attendance_locations()`. Audit `ATTENDANCE_PUNCH_IN`. |
| `public.attendance_punch_out(same 5 args)` | `…0700:227-260` | Needs today's PUNCH_IN. Fresh location. Idempotent on `client_request_id`. A second Punch Out within 60 s is ignored. Closes an open lunch. Append-only, and the latest Punch Out wins. |
| `public.attendance_punch_out_confirmed(…, p_early_reason text)` | `20270205000200_team_attendance_corrections.sql:284-314` | Delegates to `attendance_punch_out` (line 304), so a check there covers it. Not called by the app. |
| `public.attendance_lunch(p_action)` | `20261230000400_attendance_punch_lunch.sql:248-281` | No location. |
| `private.attendance_me()` | `…0400:166-177` | Active profile; refuses the Super Admin ("Attendance is recorded by employees"). |
| `private.attendance_required_location(...)` / `private.attendance_location(...)` | `…0700:40-57`, `…0400:96-114` | lat −90..90, lng −180..180, not (0,0), accuracy 0..100000 and ≤ `max_location_accuracy_m`; rounds to 6 decimals. |
| `private.max_location_accuracy()` | `…0700:33-37` | `coalesce(setting, 1000)`. |
| `public.attendance_correction_request / _decide / _cancel / attendance_corrections` | `20270205000200:372-570` | Kinds `RESUME_DAY`, `SET_PUNCH_OUT`, `SET_PUNCH_IN`. An approval inserts an event with `location_status 'UNAVAILABLE'` and `recorded_by` = the approver. |
| `public.record_biometric_punch(p_email, p_punched_at)` | `20261027000100_hr_attendance_leave_workflow.sql:166-185` | Service role only. Sets `attendance_records.biometric_login_at` only. |
| `public.hr_record_punch(profile, 'RM'\|'BIOMETRIC', at)` | `20261027000100:188-215` | HR manual entry of `rm_login_at` / `biometric_login_at` only. It never creates a punch event. |

### 1.2 Tables [verified]

All have RLS on, no policies and no grants; access is only through functions.

* **`attendance_records`**: one row per person and office day. Columns `rm_login_at`, `biometric_login_at`, `punch_in_at`,
  `punch_out_at` (the effective punches). `UNIQUE(profile_id, attendance_date)`.
* **`attendance_events`**: append-only PUNCH_IN / PUNCH_OUT.
  * Columns: `occurred_at` (server `now()`); `latitude` / `longitude numeric(9,6)`; `accuracy_m int`; `location_status`
    (CAPTURED | DENIED | UNAVAILABLE | TIMEOUT | UNSUPPORTED | PURGED); `client_request_id` (unique per person); `recorded_by`;
    `note`; and `place_name` / `place_attempts` / `place_resolved_at` (reverse geocoding).
  * Constraint `attendance_events_location_check`: CAPTURED needs coordinates; every other status needs all three location fields null.
* **`attendance_lunches`**: one open lunch per person.
* **`attendance_settings`**: a single row. Includes `max_location_accuracy_m` 1000 (CHECK 10..10000),
  `location_retention_days` 90, lunch 45 min, the reminder times and days, `absent_after_minutes` 60, `correction_window_days` 30.
* **`attendance_correction_requests`**: the existing regularisation table (`original`, `applied`, `decided_by/at`,
  `decision_note`, one PENDING request per day).
* **`office_holidays`**, **`attendance_reminder_prefs`** (per-person day start), **`attendance_reminder_log`**,
  **`attendance_export_log`**, and `employee_personal_details.biometric_id`.

### 1.3 Rules that must be preserved [verified]

* **Office day:** `private.office_today()` (Asia/Kolkata).
* **Punches:** one Punch In a day. Repeatable Punch Out, with the latest one effective. 60-second dedupe. Server time only.
* **Late and absent:** late after 10:30 (`private.attendance_late_minutes`). Absent after day start + 60 min.
* **Unchanged by sign-in:** CRM sign-in and sign-out never punch (`record_rm_login`, `record_crm_logout`).
* **Location retention:** coordinates are erased after 90 days by `private.purge_attendance_locations()`, on every Punch In and
  daily through pg_cron if it is installed. The punch time stays and the status becomes `PURGED`.
* **Who sees locations** (`docs/ATTENDANCE_PUNCH.md` "Who sees what"):
  * HR staff (`private.is_hr_staff()`, which excludes recruiters) and the Super Admin, through `hr_attendance_register`.
  * Each read is audited as `ATTENDANCE_LOCATIONS_VIEWED`.
  * Team views (`attendance_team_overview`) return no location.
* **The geofence slot already exists:** `hr_attendance_register` already returns `'geofence', null` (`…0700:315-316`). The register screen
  shows "No office location or radius is configured…" when it is null (`src/components/attendance/AttendancePage.tsx:386`).
  `supabase/tests/attendance_register_test.sql:150-152` asserts it is null, and must be updated when this is filled.
* **No payroll:** there is no payroll, salary calculation or loss-of-pay anywhere (`20270207000100_employee_wallet.sql:10-11`:
  "the CRM has no payroll yet"). The statement and export read attendance through the day engine `private.att_day_rows`
  (`20270312000100_employee_review_cycles.sql:84`). **Payroll is therefore out of scope, and nothing here changes a figure
  without approval.**

### 1.4 Frontend capture [verified]

`captureLocation()` (`src/lib/attendance.ts:78-121`):

* `watchPosition` with `enableHighAccuracy: true, maximumAge: 0, timeout: 20000`, and a hard stop at 21 s.
* A reading ≤ 100 m (`PRECISE_M`) stops at once. Otherwise it waits up to 3 s for a better reading.
* Permission denied, timeout and unsupported map to clear messages. It never uses an IP position.

The client also refuses a reading over `maxAccuracyM` (`AttendancePage.tsx:161`). The distance from the office is never computed
anywhere.

### 1.5 Screens [verified]

* **`AttendancePage`** (tabs gated at `AttendancePage.tsx:448-499`): Mine, Today's overview, Register, Team, Corrections, Lunch,
  Reminders, Notification health.
* **`TeamAttendance`**: managers. No location.
* **`TodayOverview`**: HR and the Super Admin.
* **`HeadAttendancePage`**: the Department Head.
* **`AttendanceStatement`** (HR): XLSX and CSV, five report types. Attendance Source is always `'CRM'`
  (`20270312000200_attendance_statement.sql:143`). The RAW_PUNCHES "Location" column shows only `location_status`.
* **Legacy "Attendance Register"** (`HRDepartmentPanel.tsx:724`): RM login versus biometric, with its own CSV. The label "Biometric &
  System Login Sync Active" at line 727 is hard-coded and claims a sync that does not run.
* **No settings screen** exists for accuracy, lunch, retention or late rules (SQL only). The one exception is Reminders → company
  defaults, for HR.

### 1.6 Field visits [verified]

`docs/FIELD_VISIT.md`, `lead_visits`, `lead_visit_assignments`, `lead_visit_locations`, `lead_visit_photos`.

* A Sales Department Head **assigns a lead** for a visit (`sales_visit_assign`). The employee schedules, starts and completes it.
  There is no approval step for a visit itself.
* Completion needs a location and at least one photo. Live location is opt-in, in the open tab only.
* `private.is_field_visit_employee(p)` defines who uses Field Visit.
* **Field visits do not touch attendance at all.** No attendance reference exists in that code.

### 1.7 Known weak points found during the audit [verified unless marked]

| # | Finding | Effect on this plan |
| --- | --- | --- |
| A1 | Punches bypass the API, so there is no Worker rate limit on them. | Throttle in the database (§14). |
| A2 | `attendance_punch_in` validates the location **before** the "already punched in" check. | With a geofence, a second click from outside the office would raise an error instead of returning the existing Punch In. The new code must return the existing day first. |
| A3 | `attendance_punch_in` does not check `p_request` reuse before inserting. A reused id skips the event (`on conflict do nothing`) but still sets `punch_in_at` (reading of the code, not tested). | Fix in the same migration: an existing `client_request_id` returns the day, as Punch Out already does. |
| A4 | A Punch Out after midnight IST lands on the next office day and fails with "Punch in first" (reading of the code). | Unchanged. Overnight shifts are not supported (`docs/ATTENDANCE_MANAGEMENT.md`). Regularisation covers it. |
| A5 | The legacy HR register label claims a biometric sync is active. | Correct the label in Phase 8 (it is misleading today). |
| A6 | Whether `pg_cron` is installed in production. **[unknown]** | The purge runs on every Punch In anyway. |
| A7 | The live values of `attendance_settings` (for example whether HR lowered the 1000 m). **[unknown]** | Read them on the testing database before the pilot. |

---

## 2. Biometric capability assessment

**What the endpoint does [verified]:** `server/app.ts:414-428`, `POST /api/v1/integrations/biometric/punch`.

| Property | Today | Good enough as office evidence? |
| --- | --- | --- |
| Device authentication | One shared bearer secret, `BIOMETRIC_INGEST_SECRET` (comma list, ≥16 characters, timing-safe compare). | **No.** Every device and the gateway share it, so a leak lets anyone post for anyone. |
| Device-to-office mapping | None. No device table. | **No.** |
| Employee identification | E-mail (`biometricPunchSchema`, `shared/validation.ts:1397-1400`). `employee_personal_details.biometric_id` exists but the endpoint does not use it. | Weak. Devices identify people by enrolment number, not e-mail. |
| Timestamp | `punchedAt` is sent by the caller and trusted, and the earliest time of the day wins. | **No.** A forged earlier time wins, and there is no skew check. |
| Replay protection | None (no nonce or timestamp window). "Earliest wins" makes it idempotent, not replay-safe. | **No.** |
| Direction (in / out) | None. Only `biometric_login_at`, the first of the day. | **No Punch Out support.** |
| Effect on attendance | It writes `attendance_records.biometric_login_at` and an HR gap notification. It never writes `punch_in_at` or `attendance_events`, so it does not appear in status, team views, the overview or the statement. | Not used. |
| Raw biometrics | None stored (good). | Keep it that way. |
| Deployment | `docs/hr-dashboard-upgrade.md:17` says `biometric_login_at` "exists but is never filled"; line 104 says nothing is imported. Whether a device or gateway is installed, and whether the secret is set: **[unknown]**. | Treat it as not deployed. |

**Recommendation [decision].**
* Do **not** use the current endpoint for geofence evidence.
* If the offices have, or will buy, devices that can push events (ZKTeco ADMS-style push, or a small on-site gateway that pulls the device
  log), build **Biometric v2** in a later phase. It is not part of the first rollout.
* Biometric v2 design:
  * a `biometric_devices` table: device id, `office_id`, hashed per-device secret, active flag, last seen;
  * HMAC-signed requests with a timestamp and nonce (±5 min window, nonce stored 24 h);
  * employee matched by `biometric_id`;
  * one event per device log id (unique), with direction when the device reports it;
  * the device time kept as `device_time`, with the server receive time beside it;
  * events land in `attendance_events` as method `BIOMETRIC_DEVICE`, with an "accepted as office evidence" rule.
* Questions for the owner (§24): device make and model, whether devices exist at Ulwe and Pune, push or pull, and whether faces or
  fingers stay on the device (they must).

---

## 3. Multi-office architecture

### 3.1 Office locations [decision]

New table `public.office_locations`:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid PK | |
| `code` | text, unique, `^[A-Z][A-Z0-9_]{1,19}$` | `ULWE`, `PUNE`. |
| `name` | text, 2..120 | "Amuwa Ulwe Head Office", "Digitree Pune Office". |
| `address` | text, ≤ 500 | The full address, as given. |
| `latitude` / `longitude` | numeric(9,6), **nullable** | Null until a pin is set. Never seeded with invented values. |
| `radius_m` | int, default 100, CHECK 25..1000 | |
| `max_uncertainty_m` | int, default 50, CHECK 10..200 | The largest accuracy accepted for automatic verification. |
| `preferred_accuracy_m` | int, default 30 | The client keeps listening until it gets this (a hint, not a rule). |
| `pin_status` | text | `UNSET` → `PENDING_VERIFICATION` → `VERIFIED`. Any change of coordinates or radius returns it to `PENDING_VERIFICATION`. |
| `pin_set_by`, `pin_set_at`, `pin_method` | | `pin_method` is `ON_SITE_CAPTURE` or `MAP_ADJUSTED`. |
| `verified_by`, `verified_at` | | `verified_by` must differ from `pin_set_by` (four-eyes). |
| `active` | bool, default false | Only a `VERIFIED` office can be active. |
| `effective_from` / `effective_to` | date | |
| `created_by`, `updated_by`, `created_at`, `updated_at` | | |

Supporting rules:

* `office_location_history`: an append-only snapshot of every change (old and new values, who, when, why). The audit log also gets
  `OFFICE_LOCATION_CREATED`, `_PIN_SET`, `_VERIFIED`, `_ACTIVATED`, `_DEACTIVATED` and `_RADIUS_CHANGED`.
* Seed only `ULWE` and `PUNE` with their name and address, `latitude`/`longitude` null, `pin_status UNSET`, `active false`
  (`on conflict (code) do nothing`).
* A new office is an insert through the settings screen, with no code change.
* **Historical safety:** each punch stores the office's coordinates and radius as they were (§19). Editing an office later never changes
  a past result.

### 3.2 Department is not workplace [decision]

* A person's department (`profiles.department_id`, for example Digitree Infotech, slug `digitree`) stays as it is.
* The workplace is separate: `employee_attendance_policies.primary_office_id` plus `employee_allowed_offices`.
* Digitree is a department, not a company ([verified]: `20261006000700_seed_reference_data.sql:14`).
* **Nobody is mapped automatically.** Bulk assignment (§18) only proposes "Digitree → PUNE". HR confirms each row.

---

## 4. Verified coordinate collection procedure [decision]

The pin is taken on site, then cross-checked, then confirmed by a second person. **No coordinate goes in from memory, a listing or a
guess.**

1. **On site.** An authorised person (HR leadership or the Super Admin) stands at the office entrance on a phone, with location set to
   precise, and presses **Capture current location** on Settings → Office Locations.
   * The screen takes 5 readings over about 30 seconds and shows each reading's accuracy.
   * It keeps only readings ≤ 20 m and proposes their accuracy-weighted mean.
   * If fewer than 3 readings reach ≤ 20 m, it asks the person to step outside or near a window and try again.
2. **Map check.** The proposed pin is shown on the map (OpenStreetMap tiles, as the register already uses). The person can drag the pin
   to the building's footprint (`pin_method MAP_ADJUSTED`). Both the captured and the adjusted points are kept in the history.
3. **Second person verifies.** Someone other than the person who set the pin opens it, checks it on the map against the address, and
   presses **Verify**. Ideally they also stand inside the office and see "within N m".
4. **Activate.** Only then can the office be switched on. Activation is a separate, audited action.
5. **Practical test before enforcement.** Each office gets 20+ test punches in SHADOW mode (§23): from desks on the office floor, by the
   windows, at the entrance, and 150 m away. Ulwe is on the 11th floor of a tower, where indoor GPS is often poor, and laptops locate
   by Wi-Fi.
6. **Re-verify** if the office moves, if the pin is edited, or if the shadow data show a systematic offset (for example the median distance
   of genuine office punches is above 40 m).

---

## 5. Employee attendance policies [decision]

### 5.1 Work arrangements

| Arrangement | Meaning | Location rule at Punch In / Punch Out |
| --- | --- | --- |
| `OFFICE` | Works from one office. | Within the geofence of the primary office. |
| `MULTI_OFFICE` | Works from any of several approved offices. | Within any allowed office (the nearest one is used). |
| `HYBRID` | Office on some weekdays, remote on others. | That day's mode decides (§10). |
| `REMOTE` | Permanent work from home. | No office check. Coordinates **not stored** unless the policy says `remote_location_verification` (§8). |
| `FIELD` | Works mainly at customers (Field Sales). | Location captured and stored. No office check **only** under a field authorisation for the day (§11); otherwise the office rule. |
| `UNCONFIGURED` (absence of a policy) | Nobody has set a policy yet. | Exactly today's behaviour: location required, precision only. Never blocked, never marked absent. |

Temporary work from home and business travel are **date-range authorisations** on top of the person's normal policy (§9, §11). They
are not arrangements.

### 5.2 Tables

**`employee_attendance_policies`** is versioned: a new row per change, and old rows are never edited after their start date.

| Column | Notes |
| --- | --- |
| `id` uuid, `profile_id` | |
| `arrangement` | `OFFICE`, `MULTI_OFFICE`, `HYBRID`, `REMOTE` or `FIELD`. |
| `primary_office_id` | Required for OFFICE, MULTI_OFFICE and HYBRID; optional for FIELD (their home office); null for REMOTE. |
| `enforcement` | `SHADOW` (default) or `ENFORCE`. The pilot switch per employee. |
| `remote_location_verification` | bool, default false. Only with an approved policy (§8). |
| `field_punch_out_allowed` | bool, default false. Lets FIELD people punch out at a customer **without** a per-day authorisation (see §11). |
| `effective_from` | date, not null. |
| `effective_to` | date, null = open. |
| `version` | int. |
| `reason` | text, required. |
| `created_by`, `created_at` | |

Constraints and indexes:
* Exclusion constraint (`btree_gist`) or a checked function: **no overlapping ranges per person**. `btree_gist` is a standard PostgreSQL
  extension, but whether self-hosted Supabase allows it is **[unknown]**. If it does not, the writing function locks the person and checks.
* Index `(profile_id, effective_from desc)`.

**`employee_allowed_offices`** `(policy_id, office_id)` PK: the extra offices of a MULTI_OFFICE or HYBRID policy.

**`employee_hybrid_days`** `(policy_id, iso_dow 1..7, mode OFFICE|REMOTE)` PK: the weekly pattern. A missing weekday means OFFICE.

**`attendance_authorisations`** holds date-specific exceptions in one table, so overlaps are checked in one place:

| Column | Notes |
| --- | --- |
| `id`, `profile_id` | |
| `kind` | `WFH`, `FIELD_DUTY`, `BUSINESS_TRAVEL` or `OFFICE_DAY` (a hybrid person coming in on a remote day). |
| `from_date`, `to_date` | Inclusive; at most 31 days per request. |
| `scope` | `FULL_DAY`, `START_ONLY` (Punch In away) or `END_ONLY` (Punch Out away). Used for field duty. |
| `office_id` | Optional: a temporary business location, as an office row with `active` and a pin. |
| `lead_visit_id` / `lead_visit_assignment_id` | Optional link to the field visit that justifies field duty. |
| `reason` | 5..1000 characters. |
| `status` | `PENDING_MANAGER`, `PENDING_HR`, `APPROVED`, `REJECTED`, `CANCELLED` or `REVOKED`. |
| decision fields | `manager_decided_by/at/note`, `hr_decided_by/at/note`. |
| `client_request_id` | Unique per person. |
| `created_by` | The employee, or the manager who granted it directly. |

Constraints and indexes:
* At most one APPROVED or PENDING authorisation of the same kind covering a given date per person, checked under a lock by the submit
  and approve functions.
* Index `(profile_id, from_date, to_date) where status = 'APPROVED'`.
* Index `(status, created_at)` for the approval queues.

Timeline table **`attendance_authorisation_events`**, as `leave_request_events` does for leave.

### 5.3 Policy resolution (server only)

`private.attendance_policy_for(p_profile uuid, p_day date) returns record` (one query, a few index lookups). It works in this order:

1. The **approved authorisation** covering `p_day`:
   * `WFH` → mode REMOTE;
   * `FIELD_DUTY` / `BUSINESS_TRAVEL` → mode FIELD with its scope;
   * `OFFICE_DAY` → mode OFFICE.
2. Otherwise the **policy** effective on `p_day`:
   * HYBRID uses that weekday's mode;
   * FIELD without an authorisation uses mode OFFICE at the home office (no automatic exemption, as the brief requires);
   * no office, or an office that is not VERIFIED and active, gives mode `UNCONFIGURED`.
3. Otherwise **UNCONFIGURED**.

It returns `mode`, `policy_id`, `policy_version`, `authorisation_id`, the list of allowed offices as snapshots (id, code, lat, lng,
radius, max_uncertainty), `enforcement`, `remote_location_verification` and `scope`.

**Employees never choose the mode.** The punch functions take no mode parameter.

---

## 6. Geofence algorithm and GPS uncertainty [decision]

### 6.1 Distance

* `private.geo_distance_m(lat1, lng1, lat2, lng2) returns numeric`: the **haversine** formula with mean Earth radius 6,371,008.8 m,
  `immutable`, in SQL. It needs no PostGIS or extension and makes no external call.
* The error at 100 m scale is a few centimetres, below what GPS can resolve. Stored coordinates are `numeric(9,6)`, about 0.11 m.
* The browser never sends a distance. If it computes one for display, the server ignores it.

### 6.2 Verdict

Let `d` = distance to the **nearest** allowed office, `a` = reported accuracy, `R` = `radius_m` (100) and `U` = `max_uncertainty_m`
(50).

The conditions are tested **in this order** (built in `private.geofence_verdict`, migration 20270411000100, and `src/lib/officeGeo.ts`):

| Verdict | Condition | Meaning |
| --- | --- | --- |
| `OUTSIDE` | `d − a > R` | Even giving you the full uncertainty, you are outside. Checked first, so a reading that is far away **and** imprecise (d = 300, a = 80) is `OUTSIDE`, not `LOW_ACCURACY`. |
| `LOW_ACCURACY` | `a > U` | Too imprecise to decide (for example a laptop on Wi-Fi at 80 m). |
| `WITHIN` | `d + a ≤ R` (and `a ≤ U`, from the row above) | Even at the edge of the uncertainty circle you are inside. The exact boundary (`d + a = R`) passes. |
| `UNCERTAIN` | Otherwise | The uncertainty circle crosses the boundary (for example `d` = 70, `a` = 40: anywhere from 30 m to 110 m). |

Examples with R = 100 and U = 50:

| d | a | Verdict |
| --- | --- | --- |
| 20 | 15 | WITHIN |
| 60 | 40 | WITHIN (exactly 100) |
| 60 | 45 | UNCERTAIN |
| 160 | 30 | OUTSIDE |
| 10 | 65 | LOW_ACCURACY |
| 300 | 80 | OUTSIDE |

* The 100 m boundary **never stretches** to absorb poor GPS.
* Only `WITHIN` is accepted automatically.

### 6.3 What happens on each verdict

| Mode / verdict | SHADOW (default and pilot) | ENFORCE |
| --- | --- | --- |
| OFFICE, `WITHIN` | Punch recorded, `verification = VERIFIED_OFFICE`. | Same. |
| OFFICE, `OUTSIDE` | Punch recorded, `verification = SHADOW_OUTSIDE` (flag for the shadow report only; nobody is told off). | **Refused**: "You are outside the permitted 100-metre radius of <office>." The attempt is stored. The screen offers retry and regularisation. |
| OFFICE, `LOW_ACCURACY` / `UNCERTAIN` | Recorded, flagged `SHADOW_LOW_ACCURACY` / `SHADOW_UNCERTAIN`. | **Refused** with the reason. The client re-reads location once automatically. The screen offers "Retry", "Step near a window / outside", and **Request regularisation**. Never auto-accepted. |
| REMOTE (approved) | Recorded, `VERIFIED_REMOTE_POLICY`, no coordinates stored (unless `remote_location_verification`). | Same. |
| FIELD with an authorisation in scope | Recorded with location (required, precision ≤ `max_location_accuracy_m`), `VERIFIED_FIELD_AUTHORISATION`, linked to the authorisation. | Same. |
| UNCONFIGURED | Recorded exactly as today, `verification = NOT_CONFIGURED`. | Same: **never refused** for lack of a policy. |

A refused attempt never creates an `attendance_events` row, so it never counts as a punch, an absence or a deduction.

### 6.4 Client capture

`captureLocation()` changes for office mode only:
* `enableHighAccuracy`, `maximumAge: 0`, 20 s timeout.
* It keeps listening until a reading is ≤ `preferred_accuracy_m` (30), or for 8 s after the first reading ≤ 50, keeping the best.
* One reading per press. **No background capture**, no `watchPosition` left running after the punch.
* For REMOTE mode the screen does not ask for location at all, unless the policy requires remote verification.

The server's `attendance_today` returns the mode and the allowed offices (code, name, radius; **not** the office coordinates for
non-HR users, see §20), so the screen knows what to ask for.

---

## 7. Office attendance workflow (Punch In / Punch Out) [decision]

Inside `attendance_punch_in` / `attendance_punch_out` (signatures unchanged, so the deployed screen keeps working):

1. `me := private.attendance_me()` (authenticated, active, not the Super Admin).
2. Advisory lock `attendance:<id>`.
3. **Idempotency first:**
   * a known `p_request` returns the day (fixes A3);
   * an existing PUNCH_IN returns the day (fixes A2);
   * a Punch Out keeps its 60-second dedupe.
4. **Throttle:** more than 10 attempts in 5 minutes gives `VALIDATION_ERROR: Too many attempts; wait a minute and try again.` (§14).
5. `pol := private.attendance_policy_for(me.id, office_today())`.
6. Validate the location (`private.attendance_location`: ranges, not 0,0, accuracy present). REMOTE without verification discards the
   coordinates instead.
7. Compute `d` to each allowed office and take the nearest. Decide the verdict.
8. Decide according to the mode (`settings.geofence_mode` and `pol.enforcement`, see §23):
   * **accept:** insert the event with the verification columns (§19) and update `attendance_records`, exactly as today. Audit
     `ATTENDANCE_PUNCH_IN` / `_OUT` with the verdict, distance and office code;
   * **refuse:** insert into `attendance_punch_attempts` (§19), audit `ATTENDANCE_PUNCH_REFUSED`, and return a **structured refusal**
     (the attempt id, verdict, distance rounded to the metre, accuracy, office name, radius and a help text) rather than raising an
     exception, so the attempt row is not rolled back. The frontend reads `refused: true`.
9. Return `private.attendance_day_json` with a new `verification` block.

Rules that stay as they are:
* Punch Out also needs the policy. **Leaving the geofence never punches anyone out.**
* Lunch has no location check.
* CRM sign-in and sign-out remain separate from attendance.
* Reminders keep their rules. One addition: a reminder text "You are outside your office" is **not** added (it would need background
  location).

---

## 8. Work-from-home attendance [decision]

* **Permanent WFH** uses a policy `REMOTE`, set by HR with an effective date and reason.
* **Punching:** explicit Punch In and Punch Out, server time, lunch as today. The daily report and tasks stay where they are and are
  **not** read to decide presence: attendance and performance stay separate.
* **Location:** not collected by default.
  * The event gets `location_status 'NOT_COLLECTED'`. This needs `attendance_events_location_check` widened to accept it, with the
    same "no coordinates" rule. The existing values are kept.
  * If management approves fixed-location verification for a named person (`remote_location_verification`), HR records the approved
    home pin as a **private office row** (`kind HOME`, visible to HR only, never shown in reports or exports), with a privacy notice the
    employee acknowledges.
* **Account security (optional):** WebAuthn passkeys on the employee's own device can be evaluated later as a second factor for remote
  Punch In. It is not in the first phases. It needs a credential table and a challenge flow, and works on iOS 16+ and Android with
  screen lock.
* **Not used, ever:** continuous GPS, webcam, screenshots, keystrokes, activity timers.
* "No visible CRM activity" never marks a person absent.

---

## 9. Temporary WFH requests [decision]

**Flow:** the employee requests (from date, to date, reason) → the **reporting manager** approves → **HR** approves → `APPROVED`. The
resolver then applies REMOTE for those dates automatically. After `to_date` the normal policy applies again with nothing to undo.

**Reporting manager, checked against the hierarchy that exists [verified helpers]:**

| Requester | Manager step | Then |
| --- | --- | --- |
| Team Member | Direct Team Lead (`private.direct_lead_of`). If none: the Department Head covering them (`private.head_covers`). | HR |
| Team Lead / Meta Verifier | Department Head covering them | HR |
| Department Head | Operations Head of the department (`private.operations_owner_for`). If none: the Super Admin. | HR |
| Operations Head | Super Admin | HR |
| HR staff | Their Department Head (HR Admin Head). Then **Super Admin** instead of HR, so HR never approves its own WFH (as leave does). | — |

* This is deliberately **two steps** (manager → HR), not the four-step leave chain, because the brief asks for Employee → Manager → HR.
  Whether Department Heads or Operations Heads should also step in for a Team Member is for the owner (§24 Q5).
* Every step's approver is resolved **live** when it is acted on, as `private.leave_stage_approvers` does. A reassignment moves the
  waiting step.
* If nobody can decide a step, the Super Admin decides it, recorded as an exception.

**Rules (all in the database):**
* Nobody approves their own request.
* Only the current step's approver acts, once (`for update`).
* Rejection needs a note (≥ 3 characters).
* The employee can cancel while it is pending.
* After approval, the employee can ask to cancel; HR or the manager can **revoke** future days with a note. Past days keep what happened.
* Overlap with another pending or approved WFH, field-duty or travel authorisation is refused with `CONFLICT`.
* Overlap with approved full-day leave is refused. Leave wins, and HR can decide otherwise.
* At most 31 days per request. Past dates only up to `correction_window_days`, and then it goes through regularisation instead.
* Notifications use `private.notify_once` with dedupe keys `attendance_auth:<id>:<step>`. Each new notification type gets a category
  (`notification_coverage` test).
* The full timeline is in `attendance_authorisation_events`, plus audit rows `ATTENDANCE_AUTH_REQUESTED` / `_APPROVED` / `_REJECTED` /
  `_CANCELLED` / `_REVOKED`.
* Policies are never edited in place, so history is preserved.

---

## 10. Hybrid employees [decision]

* **The pattern:** policy `HYBRID` plus `employee_hybrid_days`, for example Mon, Wed, Fri OFFICE and Tue, Thu REMOTE.
* **The day:** the resolver reads the weekday of the office day (`extract(isodow from office_today())`).
* **Exceptions:** an approved `WFH` authorisation (an office day worked from home) or `OFFICE_DAY` (a remote day in the office). These go
  through the same approval as §9. The manager may grant one directly, recorded as granted by them, with the HR step only if the owner
  wants it (§24 Q6).
* **No choosing:** the employee never picks the mode. The screen shows "Today: Office day (ULWE)" or "Today: Remote day".
* **Holidays and weekly offs:** unchanged (`private.office_working_day`).

---

## 11. Field Sales attendance [decision]

Principles from the brief:
* No exemption because of a Sales role or `sales_sub_role`.
* Every exemption is tied to an approved authorisation.
* Field-visit proof stays as it is.
* Attendance and visit completion stay separate tables and separate statuses.

| Scenario | How |
| --- | --- |
| Office Punch In, then visits | Normal OFFICE rule at Punch In. Visits run as today. Punch Out: back at the office, **or** under an `END_ONLY` / `FULL_DAY` field authorisation for that date. |
| Starts the day directly at a customer | `FIELD_DUTY` authorisation, scope `START_ONLY` or `FULL_DAY`, for that date. The Punch In anywhere is accepted with location stored. If the authorisation names a visit, the screen shows it. |
| Field-duty Punch Out | `END_ONLY` or `FULL_DAY` authorisation, or a FIELD policy with `field_punch_out_allowed` (a standing approval set by HR for named field executives). |
| Temporary business location (an exhibition, a client site for a week) | An `office_locations` row with kind `TEMPORARY`, verified as in §4, and a `BUSINESS_TRAVEL` / `FIELD_DUTY` authorisation naming it. The geofence then applies to that place. |
| Business travel | `BUSINESS_TRAVEL` authorisation, `FULL_DAY`. Location captured and stored, no office check. |

**Who grants field duty:**
* the person's Sales Department Head (`private.head_covers`) or their direct Team Lead (`private.direct_lead_of`);
* HR is informed but does not approve. One step, because it is often same-day. The owner confirms this (§24 Q7).

**One-click link to a visit:** a manager assigning a visit (`sales_visit_assign`) can also grant field duty for the visit date from the
same dialog. That is two explicit records, and the assignment alone grants nothing.

**Proof:** unchanged. Completing a visit still needs its own location and photo.

**Spotting patterns:** the HR view shows field punches together with the linked visit's status, so a field Punch In without any visit
that day is visible. It is a **review signal**, not an automatic penalty.

---

## 12. Regularisation workflow [decision]

The existing `attendance_correction_requests` flow is extended, not replaced. That keeps one queue, one approver rule
(`private.attendance_can_approve`) and one audit trail.

Additive columns:

| Column | Notes |
| --- | --- |
| `reason_category` | `GPS_INACCURATE`, `LOCATION_PERMISSION`, `DEVICE_UNAVAILABLE`, `NO_INTERNET`, `FIELD_DUTY`, `BUSINESS_TRAVEL`, `BIOMETRIC_FAILURE`, `MISSED_PUNCH_IN`, `MISSED_PUNCH_OUT` or `OTHER`. Null for old rows. |
| `attempt_id` | The refused attempt in `attendance_punch_attempts`, if any. The screen offers "Request regularisation" straight from a refusal, pre-filled with it. |
| `evidence_file_id` | Optional. Reuses the private-file upload pattern (signed single-use upload, size and type check, 2-minute view links, audited), as field-visit photos do. |
| `final_outcome` | jsonb. What the day looked like after approval. |

Rules:
* **Kinds:** the existing `SET_PUNCH_IN`, `SET_PUNCH_OUT` and `RESUME_DAY` cover every case. "Approved field duty" or "travel" after the
  fact is a `SET_PUNCH_IN` / `SET_PUNCH_OUT` with that category.
* **Approval:** inserts a new event (`recorded_by` = the approver, `verification = REGULARISED`, `regularisation_id`) exactly as today.
  Historical events are **never** updated or deleted.
* **Already recorded:** the original attempt, the request, the approver, the time, the reason and the outcome are all stored already
  (`original`, `applied`, `decided_by/at`, `decision_note`) or in the new columns.
* **A refusal is not an absence:** a GPS refusal is never treated as an absence or a deduction. The day is whatever the punches say. HR
  sees "Verification failed, regularisation pending".

---

## 13. Optional rotating office QR (not in the initial phases) [decision]

* **Static QR is rejected:** a static code is a photo away from being shared.
* **If ever built:**
  * The office screen shows a server-signed token that changes every 30 s (HMAC over office id, time slot and nonce).
  * The employee's signed-in phone scans it and sends it with the punch. The server checks the signature, the slot (±1) and one use
    per person per slot.
  * It needs a powered display at each office.
* **Limits, stated plainly:** a colleague can still relay the live code by video call. It proves "someone saw the screen in the last
  minute", not who.
* **Use:** a fallback for indoor GPS failure, beside regularisation and biometric v2. Build it only if the shadow pilot shows too many
  LOW_ACCURACY refusals on desktops (§23), and only with the owner's approval.

---

## 14. Anti-fraud and security [decision]

**What is not claimed:** browser geolocation can be faked (developer tools, mock-location apps on Android). This design does not claim
otherwise.

**The layers:**
* identity from the verified session;
* the policy resolved on the server;
* distance computed on the server;
* server time only (the device clock is ignored);
* a fresh reading per punch (`maximumAge: 0`; the server rejects nothing on this, the client enforces it);
* coordinate range checks;
* the idempotency key;
* a per-person throttle in the database: count of `attendance_punch_attempts` plus events in the last 5 minutes, ≤ 10. Punches reach
  PostgREST directly, so the Worker's limiter does not see them;
* audit of every accepted and refused attempt;
* tables with no grants, and RLS unchanged.

**Review signals** (shown to HR, never acted on automatically):
* accuracy exactly 0 or a suspiciously round value;
* identical coordinates to 6 decimals on different days;
* the same coordinates for two different people within a minute;
* an "impossible" jump between Punch In and Punch Out (> 150 km/h implied speed);
* repeated OUTSIDE then WITHIN within seconds.

These are stored as `signals text[]` on the event or attempt, as explained flags.

**Not used as proof:** IP geolocation, Wi-Fi names, device fingerprints, frontend checks.

**No override without trace:**
* **No HR "force punch" exists.** HR changes a day only by approving a regularisation, which is audited.
* The new settings functions refuse anyone but HR leadership or the Super Admin. Every change is audited.

---

## 15. Employee attendance screen [decision]

The existing `MyAttendance` card (`AttendancePage.tsx:121-257`, bottom sheets, phone layout) is reused. It gains a **Today** panel:

| Shown | Source |
| --- | --- |
| Today's arrangement | "Office day — Amuwa Ulwe Head Office", "Work from home (approved 8–10 Dec)", "Field duty (approved by R. Sharma)", or "Your attendance policy has not been configured" |
| Verification after a punch | "You are within your authorised office location (32 m, accuracy ±12 m)" |
| Punch In / Punch Out / Lunch / Working hours | as today |
| History | as today, with a small badge per day (Office / Remote / Field / Regularised) |
| Request regularisation / Request WFH | new buttons; WFH only where the policy allows requests |

Messages (exact texts in `src/lib/attendance.ts`, one place):
* "You are within your authorised office location."
* "You are outside the permitted 100-metre radius of <office>. You are about N m away."
* "Your location accuracy is insufficient (±N m). Please move near a window or outside and retry."
* "Location access is disabled. <the existing per-browser help>."
* "Work From Home attendance is authorised today."
* "Your field-duty attendance has been approved for today."
* "Your attendance policy has not been configured. Your punch is recorded as before; HR will set it up."

**Before the migration runs** the server sends no `verification` block, and the screen shows exactly what it shows today.

---

## 16. HR and management dashboard [decision]

**Register:** the existing HR register (`hr_attendance_register`) and Today's overview gain these columns:
* office;
* arrangement / today's mode;
* verification (Verified office / Remote approved / Field approved / Not configured / Shadow-flag / Regularised);
* distance (office punches only).

**New filters:**
* office;
* arrangement;
* verification;
* WFH approved;
* field duty;
* missing Punch Out;
* has exception;
* pending regularisation.

**Summary cards** (each card is a filter, and **each count comes from the same query as the list**, ADR 0006 exact totals):
* Ulwe present;
* Pune present;
* approved WFH present;
* approved field duty;
* not punched in;
* incomplete;
* pending regularisation;
* verification failures to review.

The counts group by **office** (dynamic, from `office_locations`), not by hard-coded names.

**Summaries:** office-wise and department-wise tables. A department can have people in several offices.

**Scope:** unchanged.
* HR and the Super Admin see everyone.
* CEOs, Department Heads and Team Leads use Team attendance, which gains the **mode** and **verification** columns but **no distance
  and no coordinates**.
* Department HR (`private.department_hr_scope()`) sees their department in the statement as now.

**Exports:** the statement and export keep every current column and add Office, Work Arrangement, Verification and Authorisation.
**No coordinates of remote punches**, and no home address, ever appear in an export. The RAW_PUNCHES Location column stays the status
only.

**Performance:** the register already lists every active employee for one day. The new columns come from one join on today's
authorisations and policies, using the indexes in §21. There is no per-row function call in a `where` (`DATABASE_GUIDE.md` §5, L-01,
L-03).

---

## 17. Attendance policy administration [decision]

A new **Attendance → Settings** workspace for HR leadership and the Super Admin. Tabs:

| Tab | What |
| --- | --- |
| Office Locations | List and add. Capture current location, drag pin, verify (second person), activate or deactivate, history. |
| Employee Work Arrangements | One row per active employee: arrangement, offices, enforcement (Shadow/Enforce), effective from, **"Not configured" filter** at the top. Edit creates a new version. |
| Bulk assignment | Pick employees (by department, team or search). Choose arrangement and office. Preview the list. Confirm. One audited batch with a reason, and a dry run first. |
| Hybrid Schedules | The weekly pattern per hybrid employee. |
| WFH Requests | The HR approval queue and history (managers see their step in Attendance → Requests). |
| Field Duty Permissions | Current and upcoming authorisations; grant or revoke. |
| Attendance Exceptions | The regularisation queue (the existing Corrections tab, filtered) and refused attempts. |
| Verification Settings | Geofence mode OFF/SHADOW/ENFORCE (Super Admin only). Defaults: radius, max uncertainty, preferred accuracy. Throttle. Retention. |
| Audit History | Filtered audit log for these actions. |

**Changes that need a second person [decision]:**
* an office pin, radius or uncertainty change;
* switching the global mode to ENFORCE;
* setting `remote_location_verification` for an employee.

These are made by one authorised person and confirmed by another (HR leadership + Super Admin). Everything else is one step and
audited.

---

## 18. Bulk assignment for Digitree and others [decision]

* The **Not configured** list is the starting point.
* The Bulk tab suggests "Digitree Infotech → PUNE, OFFICE" for people in the `digitree` department. It is **only a suggestion**: every
  row is unticked until HR ticks it. People known to work from Ulwe or remotely are left out.
* One call, `attendance_policies_bulk_set(profile_ids uuid[], arrangement, primary_office, allowed_offices[], effective_from, reason)`,
  at most 500 people. It refuses the whole batch on any error. It is idempotent on a client batch id and writes one audit row per person
  plus a batch row.

---

## 19. Database changes [decision]

All additive. Every statement is safe to run twice, runs as one pasted script, has no temp tables, has RLS on with no grants on the
new tables, and grants access only through `security definer` functions with `set search_path = ''`.

**New tables:**
* `office_locations`, `office_location_history`;
* `employee_attendance_policies`, `employee_allowed_offices`, `employee_hybrid_days`;
* `attendance_authorisations`, `attendance_authorisation_events`;
* `attendance_punch_attempts`: refused attempts. Columns: profile, office day, kind, server time, lat, lng, accuracy, verdict,
  nearest office id, distance, mode, policy id/version, authorisation id, signals, client request id. Coordinates are purged by the
  same retention rule.

**New nullable columns on `attendance_events`** (old rows stay null and mean "before geofencing"):

| Column | Notes |
| --- | --- |
| `verification` | text: `VERIFIED_OFFICE`, `VERIFIED_REMOTE_POLICY`, `VERIFIED_FIELD_AUTHORISATION`, `NOT_CONFIGURED`, `SHADOW_OUTSIDE`, `SHADOW_UNCERTAIN`, `SHADOW_LOW_ACCURACY`, `REGULARISED` or `BIOMETRIC_DEVICE` (later). |
| `attendance_mode` | `OFFICE`, `REMOTE`, `FIELD` or `UNCONFIGURED`. |
| `policy_id`, `policy_version`, `authorisation_id`, `regularisation_id` | |
| `office_id` | Snapshots: `office_code`, `office_lat`, `office_lng`, `office_radius_m`. |
| `distance_m` | int. |
| `signals` | text[]. |

**Also:**
* Widen `attendance_events_location_check` and the `location_status` CHECK to allow `NOT_COLLECTED`. Drop and re-create the named
  constraints in one statement; old rows all satisfy the new rule.
* `attendance_settings` gets `geofence_mode text default 'OFF'` (OFF | SHADOW | ENFORCE), `punch_attempt_limit int default 10`,
  `punch_attempt_window_minutes int default 5`.
* `attendance_correction_requests` gets the columns in §12.

**Indexes:**
* `employee_attendance_policies (profile_id, effective_from desc)`;
* `attendance_authorisations (profile_id, from_date, to_date) where status = 'APPROVED'`;
* `attendance_authorisations (status, created_at)`;
* `attendance_punch_attempts (profile_id, created_at)`;
* `attendance_events (attendance_date, verification)` for the register filters.

**Retention:** `private.purge_attendance_locations()` also nulls attempt coordinates and the `distance_m` of remote rows (there are
none by design). The 90-day default is unchanged.

**History stays correct:** each event carries the policy version and an office snapshot, so editing an office or a policy never changes a
past day.

**Migrations (one per pull request, timestamps after the latest on `staging` and `main` at the time):**
1. Offices + settings column + distance helper.
2. Policies + resolver + bulk set.
3. Punch functions with verification (SHADOW only reachable).
4. Authorisations (WFH / field / travel) + approvals.
5. Regularisation columns + register / overview / statement columns.
6. Later: biometric v2.

Each one works with the code before and after it (ADR 0011).

---

## 20. API and RPC changes [decision]

**Unchanged signatures:** `attendance_punch_in` and `attendance_punch_out`. The deployed screen keeps working, and the new JSON fields are
optional. The existing `attendance_today` gains `mode`, `offices` (code, name, radius) and `authorisation`.

**New public functions** (all `authenticated`; each checks the caller inside):

| Function | Who |
| --- | --- |
| `office_locations_list()` | HR staff, Super Admin (full). Others: code and name only. |
| `office_location_save(...)`, `office_location_set_pin(id, lat, lng, accuracy, method, request)`, `office_location_verify(id)`, `office_location_set_active(id, bool, reason)` | HR leadership, Super Admin. Verify must be by another person. |
| `attendance_policy_get(profile)`, `attendance_policy_set(...)`, `attendance_policies_bulk_set(...)`, `attendance_policies_unconfigured()` | HR staff, Super Admin. Department HR: read their department (§24 Q4). |
| `attendance_auth_request(kind, from, to, scope, reason, visit, request)` | The employee (self only). |
| `attendance_auth_grant(profile, kind, from, to, scope, reason, visit, request)` | A manager in scope (field duty; hybrid OFFICE_DAY), HR. |
| `attendance_auth_decide(id, approve, note)`, `attendance_auth_cancel(id)`, `attendance_auth_revoke(id, note)`, `attendance_auths(scope, status, ...)` | As in §9 / §11. |
| `attendance_geofence_settings_get()` / `_save(...)` | Super Admin (mode); HR leadership (defaults). |
| `attendance_shadow_report(from, to, office)` | HR leadership, Super Admin. Counts by verdict, accuracy and distance percentiles per office, per device type. |

**API routes:** settings screens with many fields go through the Hono API (route → controller → service with Zod in
`shared/validation.ts` → repository → RPC), the codebase convention for HR screens. Punches stay as direct RPCs, as now. Types are in
one block in `shared/contracts.ts` under an "Attendance geofence" heading.

**Changed in phase 2 [decision]:** the Offices tab calls its functions **directly** (`src/lib/officeLocations.ts`), like the rest of the
attendance module, not through Hono routes. Its calls have few fields, every check is in the database function, and the API layer would
only have duplicated the shapes. Revisit for the policy screens (phase 3), which have many fields.

---

## 21. Role and permission matrix [decision]

| Action | Employee | Team Lead | Dept Head | CEO (Ops Head) | HR staff | HR leadership | Super Admin |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Punch (self, per policy) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — (records no attendance, as today) |
| See own mode / verification / distance | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| See others' mode and verification | — | own team | scope | scope | all | all | all |
| See others' coordinates / distance | — | — | — | — | all (audited) | all (audited) | all (audited) |
| Configure offices / set pin | — | — | — | — | — | ✓ | ✓ |
| Verify a pin (not the setter) | — | — | — | — | — | ✓ | ✓ |
| Set employee policy / bulk | — | — | — | — | ✓ | ✓ | ✓ |
| Request WFH / travel | self | self | self | self | self | self | — |
| Approve WFH, manager step | — | direct members | scope | Dept Heads | — | (HR Admin Head for HR staff) | exceptions |
| Approve WFH, HR step | — | — | — | — | ✓ (not own, not if decided step 1) | ✓ | for HR staff |
| Grant field duty | — | direct members | Sales scope | — | ✓ | ✓ | ✓ |
| Approve regularisation | — | — | scope (not another DH) | scope | ✓ | ✓ | ✓ |
| Geofence mode switch | — | — | — | — | — | — | ✓ (+ second person) |

**Refusals that every function must test** (`SECURITY_GUIDE.md` §8):
* signed out;
* inactive;
* other team;
* other department;
* other side (Sales / Support);
* own request;
* double submit;
* invalid transition.

An out-of-scope id returns `NOT_FOUND`.

---

## 22. Privacy [decision]

* **Office attendance:** coordinates only at the two punches, as today. No background or continuous capture.
* **Remote attendance:** no coordinates by default (`NOT_COLLECTED`). A home pin only under an approved, written policy, HR-only, never
  in reports or exports.
* **Precise locations and distances:** HR and the Super Admin, audited per read (`ATTENDANCE_LOCATIONS_VIEWED`, extended to attempts).
  Managers see verdicts, not positions.
* **Retention:** unchanged at 90 days, configurable 7..730. Attempts follow the same rule.
* **Communication:** a short employee notice is shown on the Attendance page once, and acknowledged (stored). It says what is collected,
  when, who sees it, how long it is kept, and how to ask for a correction.
* **Before rollout:** the owner should have the notice checked against India's Digital Personal Data Protection Act 2023 and the Rules
  in force, and against the employment terms. **This plan is not legal advice.**
* **Not used:** biometric templates, camera, screen, keystrokes, activity scores.

---

## 23. Performance [decision]

* **Per punch:** one policy lookup (an indexed range on a tiny table), up to a few offices (haversine in memory), one attempts count
  (indexed, last 5 min). That adds about 3 indexed reads to a function that already does several. There is no external call and no
  geocoding; the existing place-name lookup is unchanged.
* **Register and overview:** one extra join each, on indexed tables with at most hundreds of rows. Verify with `EXPLAIN` on scale data
  as HR and as a Department Head (`DATABASE_GUIDE.md` §5).
* **Infrastructure:** none new (ADR 0003). Existing crons only. No new paid service. Map tiles: OpenStreetMap, as the register already
  uses. Google Maps is used only if the key is set, for the existing place names.

---

## 24. Questions for the owner (answers change the build)

**Answered 6 December 2026 (owner):**

* **Q1:** "you can put the co-ordinates". Ulwe and Pune are seeded from public map listings that agree with each other (within about 30 m
  and 15 m), **waiting for confirmation and switched off**. A second person must confirm each pin, on site or on the map, before an office
  can be switched on. Who captures or confirms on site is still open.
* **Q2:** "go with 100 m and 50 m". Radius 100 m, maximum uncertainty 50 m; preferred accuracy 30 m.
* **Q3:** "we have a finger scan biometric setup in the office and idk about its connectivity". Device make, model and connection remain
  **[unknown]**; phase 11 waits for them.

**Answered later on 6 December 2026 (owner):**

* **Q4:** "Company HR only". Policies are set by company HR (HR staff, with HR leadership as in §17), not by a department's own HR.
* **Q5:** "Manager (CEO) then HR". Two steps: the employee's CEO (the Operations Head over their department), then HR. HR staff's own
  requests go to the Super Admin instead of HR, as before. Open detail: whether a Team Lead or Department Head is ever the first step
  (the answer reads as no). **Confirmed by the owner: no**, every request goes to the CEO first.
* **Q6:** "both should approve". A one-off hybrid swap needs the manager **and** HR.
* **Q7:** field duty is granted by the Team Lead or the Sales Department Head alone, for the same day, with HR informed (no HR approval).
* **Q8:** yes, a standing field Punch Out (`field_punch_out_allowed`) may be given to named field executives.
* **Q9:** no. Remote location verification stays off.
* **Q10:** "request only". A refused punch is fixed only through a regularisation request; no emergency "accept and flag" for anyone.
* **Q11:** option (a). The Super Admin switches ENFORCE on and a second person (for example the HR Department Head) must confirm it.
  Switching back to SHADOW or OFF stays one person, immediate, and deletes nothing.
* **Q3 (again):** the owner does not know the biometric devices' software or connection. Phase 11 (biometric v2) stays blocked until
  someone checks a device's model and its connection settings.

1. **Offices:** confirm that ULWE and PUNE are the only offices now, and **who will capture the pins on site** at each office. (No
   coordinates are entered until then.)
2. **Radius and uncertainty:** confirm 100 m radius, 50 m maximum uncertainty and 30 m preferred. These are only proposals until the
   shadow pilot shows real figures (laptops on Wi-Fi often report 30–150 m).
3. **Biometric:** which devices exist at Ulwe and Pune (make and model)? Are they connected to anything today? Is
   `BIOMETRIC_INGEST_SECRET` set in production? **[unknown]**
4. **Who sets policies:** company HR only, or also Department HR ("HR (Digitree)") for their own department?
5. **WFH approval:** two steps (reporting manager → HR) as proposed, or the full leave chain (Team Lead → Department Head → Operations
   Head → HR)?
6. **Hybrid one-off swaps:** may the manager grant them alone, or must HR approve them too?
7. **Field duty:** granted by the Team Lead or the Sales Department Head alone (same-day), with HR informed? Or HR approval as well?
8. **Standing field Punch Out** (`field_punch_out_allowed`) for named field executives: allowed?
9. **Remote location verification** for any named WFH employee: is there an approved policy? If not, it stays off.
10. **During enforcement**, when a punch is refused and HR is unreachable, is the regularisation request enough, or is an emergency
    "accept and flag" needed for specific people?
11. **Who switches ENFORCE on:** the Super Admin with a second person, as proposed?

---

## 25. Testing strategy

**Database (`supabase/tests/attendance_geofence_test.sql`, added to `run.sh`):**

| Group | Cases |
| --- | --- |
| Office | Ulwe correct; Pune correct; the wrong office; multiple offices (nearest used); within (20/15); outside (160/30); exact boundary (60/40 → WITHIN, 60/45 → UNCERTAIN); poor accuracy (10/65 → LOW_ACCURACY); location denied; invalid coordinates; (0,0); repeated request id; second Punch In from outside returns the first (A2); request id reuse (A3); unverified office → NOT_CONFIGURED |
| Modes | OFF / SHADOW / ENFORCE: every verdict accepted in SHADOW and flagged; refused only with ENFORCE *and* policy ENFORCE |
| Remote | Permanent WFH (no coordinates stored); approved temporary WFH; expired WFH → office rule; unapproved remote outside → refused under enforcement; hybrid office day; hybrid remote day; OFFICE_DAY exception |
| Field | Approved field duty START_ONLY / END_ONLY / FULL_DAY; standing field Punch Out; field policy without an authorisation → office rule; Sales role without a policy → no exemption |
| Approvals | Each requester role's chain; own request refused; wrong approver refused; order; double approve; overlap refused; leave overlap; cancel; revoke future days only; live re-resolution after reassignment; Super Admin exception |
| Security | Direct RPC as another person (no id parameter exists); table writes refused (no grants); employee cannot call the policy or office setters; Department Head cannot set a policy; same-person pin verify refused; throttle; refused attempt not an event; regularisation by an approver out of scope refused |
| History | Edit an office → old events keep their snapshot; new policy version → old days unchanged; retention purges attempts |
| Regression | The existing `attendance_punch_lunch_test.sql`, `attendance_register_test.sql` (update its geofence null assertion only for configured rows), `team_attendance_test.sql`, `attendance_late_rule_test.sql`, `attendance_reminders_test.sql`, `attendance_statement_test.sql`, `sa_attendance_alert_test.sql`, the leave tests, `field_visit_*_test.sql`, `schema_security_guard_test.sql` must pass **unchanged** with mode OFF and with SHADOW |

**Unit tests:**
* haversine against known pairs (shared TypeScript copy only for display);
* the verdict table;
* message texts;
* the capture loop with a fake geolocation.

**API:** one block in `api_integration.test.ts` for the settings routes and refusals.

**Browser (Playwright, emulated geolocation):**
* within, outside, low accuracy, denied;
* WFH day;
* field day;
* regularisation from a refusal;
* the settings tabs at 320 / 390 / 1280 px.

**Real devices (manual, on the testing site, never production):**
* an Android phone (Chrome) and an iPhone (Safari and the installed app) at each office: entrance, desk, window, lift lobby, and
  150 m away;
* two laptops (Windows / Chrome, macOS / Safari) on the office Wi-Fi;
* record the accuracy and verdict of each in a shared sheet. These figures decide question 2.

**Never:** writing tests against the production database, or a load test against production.

---

## 26. Rollout, pilot and rollback

| Phase | What | Exit condition |
| --- | --- | --- |
| 1 | This audit and plan | Owner answers §24 |
| 2 | Offices (migration 1 + settings tab), mode OFF | Pins captured and verified at both offices on the testing site, then production |
| 3 | Policies + bulk + "Not configured" list (migration 2) | HR has mapped everyone, or knowingly left people unconfigured |
| 4 | Verification inside punches (migration 3), mode **SHADOW** | Nothing refused. Every punch carries a verdict |
| 5 | Remote and hybrid (migration 4 part) | WFH requests and hybrid days work in SHADOW |
| 6 | Field duty | Field authorisations in use by Sales heads |
| 7 | Regularisation extensions (migration 5) | Exceptions linkable to attempts |
| 8 | HR register / overview / statement columns and filters | Counts match the lists (tests) |
| 9 | Security and regression testing | All suites pass; real-device sheet filled |
| 10 | **Shadow pilot, 2–3 weeks** | `attendance_shadow_report`: false-rejection rate (genuine office punches flagged) per office and device type below the agreed level (proposal: < 3 %); median accuracy known; pins adjusted if offset |
| 11 | ENFORCE for pilot employees (their policy `enforcement = ENFORCE`, global mode ENFORCE) | 2 weeks without unresolved complaints; regularisations reviewed |
| 12 | ENFORCE for all configured employees | — |

**Rollback:**
* **Immediate, no data loss:** the Super Admin sets `geofence_mode` back to `SHADOW` (or `OFF`). No punch is refused from the next
  request on, and every record stays. **Turning enforcement off deletes nothing.**
* **Per person:** set their policy's `enforcement` back to `SHADOW`.
* **Screens:** the deployed screen without the new fields behaves as today.
* **Functions:** the migration header names the previous definition of each replaced function (`20261230000700` for the punches) so it
  can be re-created. The new columns and tables are additive and can stay.

---

## 27. Implementation progress (update with every pull request)

| Phase | State | Pull request | Notes |
| --- | --- | --- | --- |
| 1. Audit and plan | **Done** (this document) | — | Read-only. Nothing executed against any database |
| 2. Office register (mode OFF) | **Merged into staging** | #431 | Migration `20270411000100_attendance_office_locations.sql` (to run by hand). Offices, pins, second-person confirmation, history, audit, the Attendance → Offices tab for HR. Punch functions unchanged. Tests: SQL 80 checks, `office_geo` unit, `ui_office_locations` browser 36 checks |
| 3. Work arrangements (policies, bulk, "not configured") | **Built, in review** | branch `claude/attendance-policies` | Migration `20270413000100_attendance_work_arrangements.sql` (to run by hand). Versions from a date, bulk with a dry run, clearing, `private.attendance_policy_for`. Company HR only. Enforcement fixed at SHADOW, remote location verification off. Punch functions unchanged. Tests: SQL 80 checks, `work_arrangement_rules` unit 30, `ui_work_arrangements` browser 27 |
| 4–12 | Not started | — | Phase 4 (verification inside punches, SHADOW) next. Biometric (§24 Q3) still unknown |

**Validated facts a later agent can rely on** (re-check the latest migration before changing anything):
* The punch write path is direct RPC. The only write functions are `attendance_punch_in`, `attendance_punch_out` (also used by
  `attendance_punch_out_confirmed`), `attendance_correction_decide`, `record_biometric_punch` (biometric time only) and
  `hr_record_punch` (RM / biometric time only).
* Before phase 2, no office, distance or work-arrangement data existed. Phase 2 adds `office_locations`, `office_location_history` and
  `attendance_settings.geofence_mode` (`OFF`); nothing reads them in the punch path yet.
* No payroll reads attendance.
* `hr_attendance_register` already reserves a `geofence` field (null).

**Exact next step:** run the migrations of phases 2 and 3, confirm the Ulwe and Pune pins (Attendance → Offices) and let HR set the
arrangements. Then build phase 4 (the check inside Punch In / Punch Out, SHADOW only) on a new branch from `staging`.

**Phase 3 decisions [decision]:**
* Like the Offices tab, the Work arrangements tab calls its functions directly, not through Hono routes: every rule is in the database
  function, and the form's checks are one shared module (`src/lib/workArrangementRules.ts`) with a unit test that mirrors the database's
  messages.
* A change can start today or up to a year ahead, never in the past. A version that had not started is marked superseded instead of
  being deleted. A version that started today and is replaced the same day is superseded too (no punch reads it yet).
* No overlapping versions is enforced by the writing functions under a per-person advisory lock, not by a `btree_gist` exclusion
  constraint (whether self-hosted Supabase has that extension is unknown).
* Nobody sets their own arrangement. Offices that are not confirmed and switched on make a person "not configured" for checks.
* Enforcement per person is always SHADOW and `remote_location_verification` always false; the columns exist for phases 4 and 11.

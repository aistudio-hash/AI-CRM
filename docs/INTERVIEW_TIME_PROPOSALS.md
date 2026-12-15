# Interview times, back and forth (migration 20270501000300)

Owner decision, 11 Dec 2026. The candidate proposes **one** time. HR accepts it, or proposes another time; the candidate accepts it, or
proposes another; and so on until a time is agreed. The agreed time becomes the ordinary interview (`career_interviews`, `booked_by` says who
booked it), so Interview Management, notices and results work as before. HR can still schedule an interview directly at any time.

## The rules (enforced in the database, not in the screens)
- **Gate:** the application is at the `INTERVIEW` stage (it is moved there once the test is passed and screening is done); a vacancy that
  requires an assessment needs a passed one; no interview is already scheduled.
- **Times:** Monday to Saturday, starting from 10:00 to 17:59 India time, within the next 14 days. At least 24 hours ahead when the candidate
  proposes, at least 1 hour ahead when HR proposes.
- **One proposal waits at a time**, and at most 10 are made per application (after that the candidate is asked to wait for HR, and HR schedules
  directly). A direct booking by HR closes the waiting proposal.
- **Who:** the candidate for their own application; the Recruiter for their own vacancies; HR staff (the HR Assistant) for every application
  (`private.recruiter_assert_access`). Another candidate, another Recruiter, another department and visitors are refused.
- The candidate chooses only the time and a note. HR chooses the round, the place or link and the mode.

## Who answers what
| Waiting proposal made by | Answered by | Actions |
| --- | --- | --- |
| the candidate | HR (the Recruiter of the vacancy, the HR Assistant) | `ACCEPT` (with the place; becomes the interview), `COUNTER` (another time), `DECLINE` (with a reason) |
| HR | the candidate | `ACCEPT` (becomes the interview), `COUNTER` (another time), `DECLINE` |
| either | the one who made it | `WITHDRAW` |

## Data
`public.career_interview_proposals` (RLS on, no direct grants): `side` (who proposed), `starts_at`, `round`, `location`, `mode`, `note`,
`status` (`PENDING`, `ACCEPTED`, `COUNTERED`, `DECLINED`, `WITHDRAWN`, `CANCELLED`), `reply_reason`, `interview_id` (the interview an accepted
proposal became). One `PENDING` row per application (a unique index).

## Functions and routes
| Who | Function | Route |
| --- | --- | --- |
| candidate | `career_interview_proposals()` | `GET /candidate/interview-proposals` |
| candidate | `career_interview_propose(application, startsAt, note)` | `POST /candidate/applications/:id/interview-proposals` |
| candidate | `career_interview_reply(proposal, action, startsAt?, note?)` | `POST /candidate/interview-proposals/:id/reply` |
| Recruiter / HR | `recruiter_interview_requests()` (every waiting proposal in scope) | `GET /recruiter/interview-requests` |
| Recruiter / HR | `recruiter_interview_proposals(application)` | `GET /recruiter/applications/:id/interview-proposals` |
| Recruiter / HR | `recruiter_interview_propose(application, data)` | `POST /recruiter/applications/:id/interview-proposals` |
| Recruiter / HR | `recruiter_interview_reply(proposal, action, data)` | `POST /recruiter/interview-proposals/:id/reply` |

## Notices
- The candidate is told through the existing event `CAREER_INTERVIEW_UPDATED` (detail `status` = `PROPOSED`, `DECLINED`, `WITHDRAWN` or the
  interview's own), which is also e-mailed by the existing mail job. No change to the shared `private.career_event`.
- HR is told through the CRM notifications (`RECRUITER_INTERVIEW_PROPOSED`) to the Recruiter responsible for the vacancy, or HR leadership when
  there is none. An accepted time books an interview, so the existing "Interview booked" notice also fires.

## Not in this change
The screens: the candidate's "Propose a time" page (careers website, branch `test`) and the Interview requests list in Interview Management.
Holidays are not checked (only Sundays and the hours).

## The CRM screen (Recruiter portal)

* **Interview Management → "Interview requests"** (top of the page) lists every proposal still waiting for the people this user may work on, from
  `GET /recruiter/interview-requests`. A proposal made by the candidate shows **Accept** (asks for round, mode and place or link), **Suggest another time**
  and **Decline** (a reason of at least 3 characters). A proposal HR made shows **Withdraw**. One time is on the table at once; answering clears it.
* **Candidate profile → "Propose a time"** (interview stage) sends HR's own proposal (`POST /recruiter/applications/:id/interview-proposals`).
* Times are typed in the person's own clock and sent as an exact instant; the database applies the Monday to Saturday, 10:00 to 18:00 India time rule and the
  14-day window, and the screen shows its message when a time is refused.
* No migration: it uses the functions of `20270501000300_career_interview_proposals.sql`. Before that migration is run the list shows the server's error with a Retry.
* Tests: `supabase/tests/ui_interview_requests.test.mjs` (21 checks, in `run-unit.sh`).

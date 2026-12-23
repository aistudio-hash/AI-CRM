# Voice test for telecalling (migrations 20270605000100 and 20270605000200)

Owner decision, 22 Dec 2026 (asked in the hiring meeting): HR can ask a candidate for a short voice recording. Audio only, about one minute,
recorded on the careers website; HR listens in the CRM and records the result.

## The rules (enforced in the database, not in the screens)
- **Who asks, listens and reviews:** the Recruiter for their own vacancies, HR staff (the HR Assistant) and HR leadership for every application
  (`private.recruiter_assert_access`). Another Recruiter, another department, another candidate and visitors are refused.
- **The prompt** (what the candidate should say) is written by HR: 10 to 1000 characters.
- **One test waits at a time** per application. HR can cancel a waiting test, and can ask again after a result.
- **The recording** is one WAV file of at most 3 MB (one minute at 16 kHz mono is about 1.9 MB). The browser can only reserve an upload; the test
  becomes submitted only when the server has checked the stored file (it exists, it is a WAV, it has the reserved size) and sealed a copy that no
  upload link ever pointed at. This is the same rule as for a resume. At most 10 upload attempts per test.
- **The result** is `PASSED` or `FAILED` with an optional note, recorded once, written to the audit log.
- **It never moves the application's stage** and never rejects anybody. It is information for HR, like a call note.
- **The candidate sees only** requested, submitted, reviewed. Never the result or HR's note.
- An application that is rejected, withdrawn or completed takes no new voice test and no new recording.

## Data
`public.career_voice_tests` (RLS on, no direct grants): `prompt`, `status` (`REQUESTED`, `SUBMITTED`, `PASSED`, `FAILED`, `CANCELLED`), the
reserved upload (`upload_path`, `upload_size`, `upload_count`), the sealed recording (`storage_provider`, `storage_bucket` = `career-voice`,
`storage_path`, `size_bytes`), `submitted_at`, `reviewed_by`, `reviewed_at`, `review_note`. Recordings live in a private bucket of their own, `career-voice` (migration 20270605000200: audio/wav only, at most 3 MB), under
`<candidate id>/voice/sealed/`. Nothing is deleted. The first version used the resume bucket, which in Supabase Storage accepts only PDF: a test
that already has a recording there keeps that bucket (each row records its own).

## Functions and routes
| Who | Function | Route |
| --- | --- | --- |
| candidate | `career_voice_test()` | `GET /candidate/voice-tests` |
| candidate | `career_voice_test(id, {action:'BEGIN', size_bytes, storage_provider})` | `POST /candidate/voice-tests/:id/upload` `{size_bytes}` (answers like a resume upload: where to send the file) |
| server only | `career_voice_test_verified(id, size, path)` (service role) | `POST /candidate/voice-tests/:id/complete` (the server verifies and seals first) |
| Recruiter / HR | `recruiter_voice_tests(application)` | `GET /recruiter/applications/:id/voice-tests` |
| Recruiter / HR | `recruiter_voice_test_request(application, prompt)` | `POST /recruiter/applications/:id/voice-tests` `{prompt}` |
| Recruiter / HR | `recruiter_voice_test_review(id, action, note)` (`PASSED`, `FAILED`, `CANCEL`) | `POST /recruiter/voice-tests/:id/review` |
| Recruiter / HR | `recruiter_voice_test_audio(id)` | `GET /recruiter/voice-tests/:id/url` (a link that lasts two minutes) |

## Notices
- The candidate gets the careers events `CAREER_VOICE_TEST_REQUESTED` and `CAREER_VOICE_TEST_SUBMITTED` (shown in the portal's updates). Since
  migration `20270606000200` both are also **e-mailed** ("You have a voice test to record", "We have received your voice recording"; words in
  `server/automations/careerDispatcher.ts`), within about 5 minutes. The result is never sent to the candidate, in the portal or by e-mail.
- HR is told through the CRM notifications (`RECRUITER_VOICE_TEST_SUBMITTED`) when the recording arrives: the Recruiter responsible for the
  vacancy, or HR leadership when there is none.

## The CRM screen
Recruiter portal → a candidate → **Assessment Results** → "Voice test (for telecalling roles)" (`src/components/hr-recruiter/VoiceTests.tsx`):
ask (write the prompt), cancel a waiting test, listen to the recording, record passed or not passed with a note. Before the migration is run
the section says voice tests are not available, with a Retry, and the rest of the tab works as before.

## Not in this change
- No WhatsApp to the candidate about the voice test, and no message about its result.
- No video. No automatic scoring: a person listens.
- No list of all waiting voice tests across candidates (HR opens the candidate; the notification links to the application).
- Recordings are never deleted; there is no retention period yet.

## Tests
`supabase/tests/career_voice_tests_test.sql` (in `run.sh`): who may do what and every refusal. `supabase/tests/careers_voice_upload.test.ts`
(in `run-unit.sh`): the server verifies and seals before completion.

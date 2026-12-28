# AI Meeting Summary: the CRM's own summary engine

Phase 1 (December 2026), a trial section on the Business Associate's dashboard. Migration `20270623000100_transcript_summaries.sql`.

A Business Associate pastes a Google Meet transcript; the CRM writes a summary in professional English paragraphs. The engine is plain TypeScript in
`shared/meetingSummary/`. **No AI model, no outside service, no usage limit, no extra server.** It runs in the existing Worker. The same transcript always gives
the same text.

Not the same thing: `public.meeting_summaries` holds the written minutes of internal team meetings (migration 20270124000200), and
`demo_meeting_notes` holds the notes Google's Gemini takes (`docs/DEMO_MEETING_NOTES.md`). Neither is changed.

## How a summary is made

1. **Read** (`transcript.ts`): "Name: words", a name on its own line, time stamps, WebVTT, or bare lines. Captions that grow or overlap are joined, repeats are dropped.
2. **Who is who**: the client's name typed in the form, the Business Associate's name, labels such as "Client" / "BA" / "You", and only then how each person speaks.
3. **One spelling** (`script.ts`): Hindi and Marathi (Devanagari) and Gujarati are written in Roman letters by sound, and spelling habits are folded, so one word list
   serves the original scripts and Hinglish. English words written in an Indian script are turned back into English. **Punjabi, Tamil, Telugu, Kannada, Malayalam, Bengali, Assamese, Odia and Urdu** go through a dictionary first
   (`languages/`): their words are replaced by the words the rules know, their number words by figures. A name of a thing that is nearly right (one letter in six) is still known and reported; a number, a "not" or a promise never is.
4. **Names** (`vocabulary.ts`): Amuwa's products and how Google Meet mishears them. A doubtful mishearing is corrected only beside words that make it clear, and every correction is shown.
5. **Figures and days** (`entities.ts`): amounts ("dedh lakh", "25k", "₹25,000", "20 to 25 thousand"), percentages, durations, counts, times, days. Nothing is calculated.
6. **Facts** (`facts.ts`, `lexicon.ts`): rules on who speaks, what about, wishing / refusing / asking / promising, and the figures beside it. Each fact keeps its sentence.
7. **Writing** (`engine.ts`): fixed English wordings filled from the facts, in up to five paragraphs; one or two for a short meeting. The same sentences are also kept by
   part (`sections`: summary, requirements, discussion, action items; 1.5.0) for the demo reports.

What the rules do not understand is **never guessed**: it is left out and listed under "Please check". "What each sentence is based on" shows the words of the meeting behind every sentence.

## Records and permissions

`public.transcript_summaries` keeps the original transcript (a trigger refuses any change), the generated text and the edited text apart, with the engine's version. The
demo, meeting and lead ids are read from the demo in the database. A Business Associate reaches only their own records; HR and management read the summary of a demo (never the transcript) in the demo reports (`DEMO_MEETING_NOTES.md`).
The stored generated text is always made on the server. A summary stays "Not reviewed" until its Business Associate marks it, and a changed text must be reviewed again.
**No performance figure uses these records.**

Before the migration is run, generating, editing and copying work; saving and the history show an error.

## Known limits

* It knows the subjects and wordings in `lexicon.ts`. A point put in unusual words is quoted (English), listed under "Please check", or, at worst, missed without a notice when the same
  sentence also held something it understood. **Read the summary against the meeting before relying on it.**
* It reads sentences one by one: irony, long references ("the second one you said") and corrections made much later are not followed.
* Without speaker names the roles are worked out from the words; that is flagged. With several people on Amuwa's side, name the client in the form.
* The paragraphs follow the subject (business, needs, price, next steps). Within a paragraph, similar points are grouped, so the exact order of the conversation is only roughly kept.
* "kal" and "parso" are read as days to come beside a promise; otherwise they are flagged. Days are relative ("the following day"), as they were said.
* Hindi and Hinglish are covered best. Marathi and Gujarati have a smaller word list. The dictionaries of the nine other languages are new (1.4.0) and **no speaker has checked them yet**: every such summary says so under "Please check". Languages beyond these are flagged and not summarised.
* Names typed in Devanagari or Gujarati appear in that script.
* A transcript of 2,00,000 characters (the maximum) takes a little over a second of processor time; an ordinary meeting a few milliseconds.

## Teaching it something new

Add the words to `lexicon.ts` or `vocabulary.ts` (Roman spelling; one spelling per sound is enough), raise `ENGINE_VERSION` in `engine.ts`, and add the conversation with made-up
names to `supabase/tests/meeting_summary_engine.test.ts`. For a language in `languages/`: add the word to its line in that file and a sentence to `meeting_summary_languages.test.ts`; a new language is one new file and its name in `languages/index.ts`. "Regenerate" on a saved record then uses the new version; edited texts are kept.

## Prepared, not built

* **Caption capture** (Chrome extension): the table has `source = 'EXTENSION'`, the meeting, demo and lead ids, the language, and the real start and end. It needs the participants' notice and consent first.
* **HR Meeting Activity**: the reviewed state and the version are stored. Reading by HR needs its own database function and permission rule.

Neither starts before the owner has approved the quality of phase 1.

Tests: `meeting_summary_engine.test.ts`, `meeting_summary_languages.test.ts`, `meeting_summary_service.test.ts`, `transcript_summaries_test.sql`, `ui_meeting_summary.test.mjs`, `ba_nav.test.ts`.

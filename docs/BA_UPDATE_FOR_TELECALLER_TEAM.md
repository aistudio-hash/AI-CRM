# Business Associate side: what changed, for the Telecaller team (8 Dec 2026)

A short briefing for anyone (person or coding agent) working on the Telecaller dashboard. It says what the Business Associate (BA) side has
built, what that means for Telecallers, and what must not be broken. Everything here is on `staging` (test.amuwacorporation.com), not yet on
the live CRM. Detail: `docs/BA_SALES_PIPELINE_HANDOVER.md` (BA state), `docs/TELECALLER_BA_SYNC.md` (the shared lead and demo),
`docs/BA_TELECALLER_INTEGRATION.md` (tables, functions and the proposals below).

## 1. What a Telecaller will notice
- **The hand-over is unchanged.** A lead reaches a BA the same four ways as before: Convert, a linked Telecaller saving a lead, Demo required,
  or booking a demo. One lead = one BA client (`ba_contacts.lead_id` is unique), so Cold → Hot never makes a duplicate.
- **"Warm" is shown as "Mediocre"** on the BA, Sales Head and My Demos screens and in notifications. The stored value is still `WARM`, and the
  Telecaller's own lead form still says "Warm".
- **The BA now works the lead further:** a Lead Pipeline with more stages (Contacted, Demo proposed, Demo completed, Follow-up pending,
  Quotation sent, Negotiation, Conversion submitted, Lost), a log of each contact (call, WhatsApp, e-mail, meeting), and the demo flow the
  Telecaller already follows in My Demos.
- **No Scope of Project on the BA side** (9 Dec): the research report replaces it. The stage a completed demo moves a lead to (stored
  `SCOPE_PENDING`) now reads **Proposal Pending** on every screen; the stored value did not change.
- **Business Research on each client:** the BA runs a research report (website, Instagram, Google listing, nearby competitors, gaps and
  products to offer). It costs at most ₹5 a report and is run by the BA, never automatically on a Telecaller's save.
- **From the report the BA gets:** a sales pitch, a PDF, and a "Personalized Business Journey Video" prompt (a script for a video tool, in
  Hinglish by default, naming the client's business). Every report also pitches **AIQR** and other Amuwa products, besides what the research
  found.

## 2. What helps the BA (how Telecallers can help today)
The research is only as good as what the lead carries. When saving or converting a lead:
- Fill the **company name** exactly as the business calls itself.
- Put the **city** and the **type of business** in the lead (or in the notes until the form has fields for them).
- Put the **website** and **Instagram link**, if the client gave them, in the Convert note. It is stored as the hand-over note and the BA
  sees it.
- Put what the client asked for in the notes; the BA reads them as requirements.

## 3. Proposed, not built (needs agreement before anyone codes it)
From `docs/BA_TELECALLER_INTEGRATION.md` Part 2:
- **P2:** city and business category fields in the Telecaller lead form (`telecallerLeadSchema` refuses them today).
- **P3:** an optional website (and maybe Instagram) at Convert, saved into the BA client's profile.
- **P4:** requirements pre-filled at Convert.
Any change to `shared/validation.ts`, `shared/contracts.ts` or SQL is agreed with the BA side first, and goes in a new migration.

## 4. Do not change (both teams rely on it)
- The unique `ba_contacts.lead_id`, the four hand-over functions and their checks (own lead, same department, *Interested* for Convert).
- Stored values: `HOT / WARM / COLD`, call statuses, stages, demo statuses. Show `WARM` as "Mediocre" with `QUALIFICATION_LABEL`.
- `ba_contacts.stage` and `ba_contacts.demo_status` are derived (stages via `private.ba_advance`, demo statuses via the `ba_demos` trigger):
  never write them directly.
- The BA routes under `/ba/*`, and migrations already on `staging` or `main` (never edit them; add a new one).

## 5. Related changes from other work, also on `staging`
- Hand-overs go to **Business Associates only**; Sales Executives no longer receive Telecaller hand-overs (owner's decision, 6 Dec;
  migration `20270411000200_ba_handover_business_associates_only.sql`).
- Demo allocation: BAs set their own availability, and the demo matcher picks a free BA of the lead's department by language, past work with
  the client, experience in the category, then workload (`20270419000100_demo_allocation_and_ba_availability.sql`,
  `docs/DEMO_ALLOCATION_AND_AVAILABILITY.md`).

## 6. Testing together
QA Telecaller and QA Business Associate (team QA Sandbox, Sales) are linked under Demo setup → Telecaller → Business Associate. A lead saved
by QA Telecaller appears at once in the QA BA's Assigned Leads and Lead Pipeline.

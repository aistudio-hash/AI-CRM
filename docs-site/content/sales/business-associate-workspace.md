---
title: Business Associate (BA) Workspace Guide
description: Complete guide to the Business Associate workspace for receiving Telecaller handovers, running demos, sharing quotations, and closing deals across the 4-stage pipeline.
order: 10
group: Role Workspaces
roles: [Business Associate, Sales Team Member, Sales Team Lead]
audience: internal
status: verified
sources: [src/components/business-associate/BusinessAssociateDashboard.tsx, src/components/business-associate/baNav.ts, src/components/business-associate/HomePage.tsx, src/components/business-associate/TasksPage.tsx, src/components/business-associate/nextStep.ts, src/components/business-associate/AssignedLeadsPage.tsx, src/components/business-associate/DemoSchedulePage.tsx, src/components/business-associate/DemoBoardPage.tsx, src/components/business-associate/QuotationPage.tsx]
related: [sales/telecaller-workspace-guide, sales/my-leads-overview, sales/moving-to-potential, sales/customer-onboarding-sales]
updated: 2026-12-15
---

The **Business Associate (BA) Workspace** (`salesSubRole = 'BUSINESS_ASSOCIATE'`, accessed at `/business-associate/dashboard/:userId`) is designed for closing specialists who receive warm prospects handed over by Telecallers, conduct product demonstrations, prepare commercial quotations and project scopes, and guide paying customers through the 4-stage pipeline.

## Before you start

:::prereq
- Sign in with a Sales profile configured with `salesSubRole = 'BUSINESS_ASSOCIATE'`.
- Leads a Telecaller hands over to you appear automatically in **Sales pipeline › My clients**.
:::

## Where things are

1. **Home**: your numbers once each (assigned leads, Hot / Mediocre / Cold, pending, upcoming, today's, completed and cancelled demos, pending follow-ups), **Needs attention** (the clients with the most urgent next step) and today's demos. Click **Pending Follow-ups** to open the clients whose follow-up is due.
2. **Sales pipeline**: opens on **My clients**, the clients handed over to you. Each row has one **Next step** button:
   - **Call the client** (not contacted yet), **Do research**, **Schedule demo**;
   - **Join demo today**, **Research before the demo** or **Demo booked** while a demo is coming;
   - **Mark demo done** when a demo's time is over and nobody recorded how it went;
   - **Follow up (due date)** when a follow-up date (yours, or the Telecaller's) has come;
   - **Send quotation** after a demo, **Follow up the quotation** once one exists.
   The other tabs are **Leads** (your own and your department's leads), **Potential customers**, **Onboarding** and **Payment status**.
3. **Appointo**: only demos. **To schedule**, **Upcoming** (today's demos with **Start Demo & Join**, Join Google Meet and Copy Link), **History**, **Meeting notes** (the notes Gemini takes in Google Meet, fetched after each demo; press **Allow meeting notes** once), **Dashboard** (every demo, where it came from and why it was given to you) and **My availability**. A booked demo whose time is over shows **Outcome pending** until you mark it Done or No-show. Your demos and their notes also make up **Work Reports > Daily Demo Report** by themselves: HR reads the same report, so there is nothing to submit; press **Correct notes** if something is wrong.
4. **Business research**: pick a client to see, run or download their research.
5. **Crocodial**, **My tasks**, **Quotations**, **Customers**, **Customer follow-ups** (follow-ups on leads you added yourself), **Field visits** and **Calendar**.

```flow
Telecaller marks Demo required | Telecaller | The lead is handed over to you and appears in My clients
Prepare | Business Associate | Next step: Call the client, then Do research
Run the demo | Business Associate | Join demo today from Appointo › Upcoming, then Mark Demo Done
Quote and follow up | Business Associate | Send quotation, then Follow up the quotation
Close | Business Associate | Potential customers > Confirm Payment > Onboarding
```

## Steps: working a client handed over to you

1. Open **Sales pipeline**. It opens on **My clients**.
2. Find the client and press its **Next step** button. It opens the right place: the call log, Business research, Appointo or Quotations.
3. Repeat after each step: the button changes as the client moves on.
4. Once the customer agrees on commercial terms, move them to **Potential customers** with the agreed **Deal Amount (₹)** and press **Confirm Payment** (`Send to Accounts`). After Accounts verifies the payment, complete **Onboarding**.

## What you should see

:::result
As you progress a Telecaller handover through **1 Leads → 2 Potential → 3 Customer onboarding → 4 Client**, your **Home** KPI cards (`Active Pipeline`, `Potential Deals`, `Onboarding`, `Closed Won`, and `Collected Revenue`) update automatically from live database records.
:::

## Good to know

:::note Single Client Dossier Across All Tabs
Creating a **Quotation**, booking a demo in **Appointo**, or drafting a **Scope of Project** attaches directly to the customer's pipeline record—you never have to re-enter contact details or upload duplicate files.
:::

## If something goes wrong

- **Cannot move a handover to `2 Potential`**: Ensure at least one catalog service is selected and a positive integer **Deal Amount (₹)** is saved on the lead record.
- **Payment verified by Accounts is not showing in `Collected Revenue`**: Refresh the dashboard or check **Part payments** to confirm Accounts has marked the ledger row `VERIFIED`.

## One dashboard for Sales

The Business Associate dashboard is also the dashboard of every **Sales Team Member who has no other Sales role**; its old address redirects here. A Sales Executive sees **Leads** first in Sales pipeline (they have no My clients) and keeps **All handovers** and **Board** in Appointo. What each person can see and change is decided by the database: your own leads, customers and clients. See `docs/SALES_DASHBOARD_MERGE.md`.

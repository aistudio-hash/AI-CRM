# Project 4: remaining role menus (PROPOSAL, waiting for the owner)

Status: **proposal, not built.** Project 4 built only what the approved design already specified: the Support Department Head's menu
(`docs/superpowers/specs/2026-12-06-navigation-and-mobile-shell-design.md` Appendix A). The menus below change what people see every day,
so they wait for the owner's approval, as projects 1–3 did. Each would be one small pull request in the shape of 1.3/1.4: one
`…Nav.ts` module per dashboard, five phone tabs, every old page still reachable, nothing removed.

## D7: Support and Crocodial lead tags (decided safest, not built)

Support keeps Crocodial **calls only** (built in 1.4 for Support members and Team Leads; in project 4 for the Support Department Head).
Crocodial lead import and status → tag stay Sales-only (`croc_lead_import_set` refuses Support). Turning them on for Support would put
Support contacts through Sales lead stages. That is a business rule and needs the owner's decision.

## Proposed menus

Each role keeps its current pages. The proposal groups those pages into workspaces and adds phone tabs.

| Dashboard | Phone tabs | Workspaces (tabs) |
| --- | --- | --- |
| Accounts Department Head (`DepartmentHeadDashboard`, accounts) | Home · Payments · Customers · Tasks · Team | Home · **Payments** › Confirmations · Monthly plans · **Customers** › Customers · Client handover · Import · Support desk · Client notices · **Team tasks** › Assign · Work updates · Task reports · Daily tasks · Team activity · **Team** › Members and access · Team performance · Rankings · Team attendance · Internship reviews · Daily reports |
| Accounts staff (`AccountsDashboard`) | Home · Payments · Finance · Reports · Me | **Payments** › Confirmation · Client logins · Business verification · Part payment · Invoices · Recharge verification · Monthly plans · **Finance** › Income · Department income · Income by division · Customer revenue · Finance e-mails · Expenses · GST and customers · Payout requests · Wallet credits · **Reports** › Business reports · Daily reports |
| Support / general CEO, head with no side (`DepartmentHeadDashboard`) | Home · Customers · Tasks · Team · Reports | As the Support Department Head, plus Operations, Demo performance and Quotations for a CEO; Telecaller sheets and Service prices for a head with no side |
| Technical Consultant / Meta Verifier (`ConsultantLayout`) | Home · Customers · Documents · Reports · Help | **Customers** › Customers · Add-ons (not verifier) · Follow-ups (not verifier) · Onboarding / Verification · **Client portal** › Documents · Calendar |
| Super Admin (`SuperAdminDashboard`) | Home · Company · Reports · Automations · Help | **Company** › Departments · Team members · Wallet · Performance · Rankings · **Money** › Department income · Incentives · Quotations · Business reports · **Demos** › Setup · Performance · **Automations** › Lead WhatsApp · Lead tags · Crocodial · Crocodial activity · **Governance** › Audit logs · Dashboard explorer · **Communication** › Notification health · E-mail |
| HR Admin Head / HR Assistant (legacy `Sidebar.tsx` `hrNav`) | Home · People · Recruitment · Letters · Help | **People** › Employee requests · Confirmations · Internship reviews · Paid leave · Issues · Team members · Attendance statement · **Recruitment** › Management · Portal · Training · **Letters** › NDA · Offer · Experience · **Reports** › Daily reports · Weekly reports · Telecaller performance · Performance reviews |
| HR Recruiter (`RecruiterDashboard`) | Home · Calls · Candidates · Interviews · Reports | as today's three groups |
| Unified (International, Reseller) (`unifiedNav.ts`) | Home · Leads · Customers · Tasks · Team | already one module; phone tabs added only |
| General team member / Team Lead (`TeamMemberLayout`, `TeamLeadDashboard` general) | Home · Leads · Customers · Tasks · Me | My leads ▸ 4 steps · Customers · Calendar · Invoices · Tasks · Delivery |
| AI Studio | unchanged until AI Studio's own review | — |

## Questions for the owner

1. Approve the table (or mark the rows to change), and say which dashboards come first.
2. D7: should Support ever get Crocodial lead tags, or calls only (today)?

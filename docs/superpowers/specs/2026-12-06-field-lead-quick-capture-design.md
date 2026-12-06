# Project 2: quick field lead capture and CEO field-lead assignment (design)

Status: built from the owner's answers of 6 December 2026 (asked just before they went out; the rest of the choices below are the
safest reading, each marked). Part of the dashboard simplification (`docs/architecture/DASHBOARD_SIMPLIFICATION_PLAN.md`, project 2).

## Owner's decisions

* **Minimum to save a field lead:** customer name, business name, mobile number; the **location is captured automatically**; a **photo of
  the visiting card or the shop banner** is required. A service is not needed to save a field lead.
* **CEO (Operations Head) assignment:** yes, the CEO assigns field leads to Telecallers in the Sales departments they run.

## What changes

1. **Quick Add Lead** (the Field visits "Add lead" of Sales Executives and Business Associates; the phone tab "Add lead"): name, business,
   mobile; a photo (camera or gallery) of the card or banner, which the existing on-phone reader can use to fill empty fields (optional,
   never overwrites what was typed); the location, read automatically. "More details" (closed by default): WhatsApp, interested service,
   business category, address, e-mail, notes. Source is always "Field visit"; creator, department and team come from the signed-in person.
   One request id per form: a retry or a double tap never makes a second lead. The full Add Lead form stays in Sales pipeline.
2. **Leads I added** (Field visits tab): the leads the person captured, with Waiting / Assigned / All.
3. **CEO assignment:** the CEO's Lead assignment workspace gets "Field leads waiting" (the same queue as the Department Head), and the
   CEO may assign to an active Telecaller of the lead's department, within the Sales departments they run.

## Data (one migration)

* `field_lead_photos` (like `lead_visit_photos`, without a visit): begin / complete / abort, private bucket `field-visit-photos`, 5 MB,
  PNG / JPEG / WebP, the server checks the stored object's real content type. A photo is used by one lead only.
* `field_lead_captures` (one row per quick lead): the photo, latitude / longitude / accuracy or "location not available" with the reason
  the phone gave, who and when.
* `public.field_lead_quick_create(fields, services, request, photo, location)`: only field staff (`private.is_field_visit_employee`);
  name, business and mobile required; services optional; idempotent through `lead_create_requests` (same lock as `create_lead_once`);
  the existing field-visit route trigger puts it in the Pending Assignment queue.
* `public.move_customer_to_potential`: now refuses a lead with no service ("Select at least one service before …"). Before this change
  every lead had a service, so nothing that worked stops working; a quick lead needs its service before Potential, as before Accounts
  (`send_lead_to_accounts` already checks).
* `private.field_lead_covers(head, department, team)`: like `head_covers`, but an Operations Head counts too, through `scopes_of`
  (their `operations_head_departments`), and only the Sales side. Used by the queue, the Telecaller list and the assignment, whose gate
  now admits an active Department Head or Operations Head. Field-lead notifications still go to Department Heads only (the CEO works
  from the queue: safest, no new notification volume).
* `public.field_lead_my_added(status, page, page_size)`: the caller's own field leads with their route status.
* `public.field_lead_photo_download(lead)`: the creator, the people who may assign it, and anyone who may open the lead.

## Calls made without the owner (safest choice)

* Location: when the phone refuses or has no fix, the lead still saves, marked "location not available" with the reason (losing a lead
  in the field is worse than a missing point).
* The photo is stored privately and opened only with a short-lived signed link, like visit photos.
* No offline draft on the phone: customer details are not kept in the browser of a possibly shared phone; the form keeps what was typed
  while it is open, and a failed send can be retried with the same request id.
* Telecallers keep their own Add Lead dialog (it is not a field-capture form).

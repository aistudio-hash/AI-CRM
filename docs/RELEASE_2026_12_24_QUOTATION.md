# Release to the live CRM: complete quotation flow (24 Dec 2026)

Two pull requests into `main`, in this order:

1. The client's quotation page as on `staging` (#686, #697, #698, #699). **No migration of its own.**
2. The same flow for every Sales role (Sales Executive, Team Lead, Department Head, CEO, Managing Director). **One migration.** It is new work: `staging` never
   had it, so it goes back into `staging` afterwards (`TESTING_ENVIRONMENT.md` §1.2).

## 1. What the live database has (read only)

Paste into the production SQL editor. It changes nothing. Every row must say `true` before the flow is complete.

```sql
select * from (values
  ('20270520000100 cart and proposals',          to_regclass('public.quotation_proposals') is not null),
  ('20270522000100 price catalogue filled',      to_regclass('public.catalog_packages') is not null
      and coalesce((select c.reltuples <> 0 from pg_class c where c.oid = to_regclass('public.catalog_packages')), false)),
  ('20270526000100 editable selling price',      to_regprocedure('private.ba_quote_calc(jsonb,boolean,boolean)') is not null),
  ('20270528000100 client Add to Cart',          exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'quotation_proposal_responses' and column_name = 'addons')),
  ('20270531000100 research reaches proposal',   to_regprocedure('private.proposal_fill_contact()') is not null),
  ('20270602000100 recommendation prices',       to_regclass('public.research_service_map') is not null),
  ('20270604000300 offer',                       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'quotation_proposals' and column_name = 'offer_pct')),
  ('20270604000400 automatic offer',             to_regprocedure('private.proposal_auto_offer(public.quotation_proposals)') is not null),
  ('20270607000200 negotiations',                to_regclass('public.quotation_negotiations') is not null),
  ('20270620000100 all Sales roles',             to_regprocedure('public.quotation_flow()') is not null)
) as t(migration, installed);
```

## 2. Migrations

Take a backup first. In this order:

1. Any row above up to `20270607000200` is `false`: run `supabase/run_these_15_migrations_quotation_appointo_meet.sql`, whole.
2. `supabase/migrations/20270620000100_quotation_flow_all_sales_roles.sql`, whole. It stops without changing anything when step 1 is missing. It can be run
   before or after the code is deployed: until it is run, the other Sales roles keep the PDF flow.

## 3. Worker settings (Cloudflare > `ai-crm` > Settings > Variables and Secrets)

| Name | Needed for |
| --- | --- |
| `APP_URL` = `https://crm.amuwacorporation.com` | the proposal link in WhatsApp messages (this address is also the default) |
| `N8N_RESEARCH_WEBHOOK_URL`, `N8N_RESEARCH_SECRET` (24+ characters), `N8N_RESEARCH_CALLBACK_URL` (on `crm.amuwacorporation.com`) | Generate business research; all three or it refuses to start |
| `QUOTATION_WHATSAPP_WEBHOOK_URL`, else `WHATSAPP_WEBHOOK_URL` | Send via WhatsApp |
| `AUTOMATION_MODE_PROPOSAL_WHATSAPP` = `live`, else `AUTOMATION_MODE` | WhatsApp is a dry run without it |

Never copy a value from the test Worker. The link shown on the screen uses the address the CRM is opened on.

## 4. Check on the live site (nobody has done this yet)

With an internal test client whose phone is a colleague's, once as a Business Associate and once each as a Sales Executive, Team Lead and Department Head:

1. New quotation: the client's details appear; research can be generated or reviewed.
2. Add a service, raise its price, add GST, Finalise Quotation. The link starts with `https://crm.amuwacorporation.com/proposal/`.
3. Send via WhatsApp arrives. On a phone: theme, animations, nine logos, Add to Cart, Request Price, View Your Offer, the deadline.
4. Negotiate with a price: the notice opens Negotiations; answer it; the client's page shows the answer. Then accept.

## 5. Way back

Cloudflare > `ai-crm` > Deployments > the version before. Leave the database as it is: the migration only adds.

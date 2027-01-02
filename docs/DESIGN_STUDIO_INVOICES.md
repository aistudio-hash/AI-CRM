# Amuwa Design Studio: Upload Invoice

A place to store the department's own invoice documents. Storage only: nothing here creates or changes an Accounts invoice, a payment or a report.

* **Who:** the Department Head of **Amuwa Design Studio** (department slug `designstudio`, not "AI Design Studio") and the Super Admin. Decided in the
  database by `private.ds_invoice_require()` (role + department, never an e-mail address). Everybody else gets `FORBIDDEN`.
* **Where:** sidebar entry "Upload Invoice" (Department Head); Money and reports → "Design Studio invoices" (Super Admin).
* **What:** PDF, JPG, PNG, up to 10 MB each, several at once. Title required; number, client and invoice date optional.
* **Upload:** begin (row `PENDING`, signed upload link) → the browser sends the file to storage → complete (the server checks size and real content,
  row `STORED`). Only `STORED` files are listed. Every upload is a new row and a new path (`<id>/invoice.<ext>`): nothing is ever replaced.
* **View / download:** a signed link that works for 2 minutes; the download has the file's original name.
* **Delete:** after a confirmation. The file is removed first, then the row becomes `DELETED` (who and when are kept). If storage fails, nothing is deleted.
* **Audit:** `DESIGN_INVOICE_UPLOADED`, `DESIGN_INVOICE_DELETED`.
* **Migration:** `20270722000100_design_studio_invoices.sql`. Until it is run the page says that invoice storage is not switched on yet; nothing else is affected.
* **Tests:** `supabase/tests/design_studio_invoices_test.sql`, the block in `api_integration.test.ts`, `supabase/tests/e2e/run-design-invoices.sh` (by hand).

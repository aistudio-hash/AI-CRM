// The payment workflow (migrations 20270406000100 / 20270406000200): a lead is sent to Accounts only when it is Ready to buy and a payment proof exists.
// The proof upload goes straight to file storage (not part of these suites), so the fixture marks the lead Ready to buy and adds an uploaded proof row for
// its owner. The REAL send-to-accounts endpoint still runs afterwards and the database still checks everything.
export async function prepareSendToAccounts(q, customerId) {
  await q(`update public.customers set lead_status = 'READY_TO_BUY' where id = $1 and lifecycle_stage = 'LEAD' and lead_status <> 'READY_TO_BUY'`, [customerId]);
  await q(
    `insert into public.payment_proof_files (customer_id, uploader_id, source, file_name, mime_type, size_bytes, status, storage_path, storage_provider)
     select c.id, c.owner_id, 'SALES', 'proof.png', 'image/png', 1000, 'READY', 'e2e/' || gen_random_uuid(), 'SUPABASE'
       from public.customers c where c.id = $1
        and not exists (select 1 from public.payment_proof_files f where f.customer_id = c.id and f.status = 'READY' and f.request_id is null and f.source = 'SALES')`,
    [customerId]
  );
}

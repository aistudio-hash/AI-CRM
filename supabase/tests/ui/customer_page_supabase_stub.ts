// A stand-in Supabase client for the customer page test: one customer with WhatsApp details, and update_support_customer writes them back.
const tables: Record<string, any[]> = {
  customers: [{ id: 'c1', customer_code: 'CUS-00001', name: 'Asha Rao', company: 'Rao Traders', email: 'asha@rao.example', phone: '9000000001', segment: 'RETAIL', status: 'ACTIVE', owner_id: 'me',
    team_id: 't1', channel: 'WhatsApp', service_code: 'WHATSAPP_API_BLUE_TICK', service_details: {}, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }],
  profiles: [{ id: 'me', full_name: 'Support Member' }],
  customer_services: [{ service_code: 'WHATSAPP_API_BLUE_TICK', details: { campaignsSent: 4, packageMessages: 300000, messagesSent: 1543, campaignNotes: 'Wedding Collection' }, created_at: '2026-01-01T00:00:00Z' }],
  crm_services: [{ code: 'WHATSAPP_API_BLUE_TICK', name: 'WhatsApp API', category: 'WhatsApp' }]
};
const query = (table: string) => {
  const result = { data: tables[table] ?? [], error: null };
  const q: any = new Proxy({}, { get: (_t, k) =>
    k === 'then' ? (res: any, rej: any) => Promise.resolve(result).then(res, rej)
      : k === 'maybeSingle' || k === 'single' ? () => Promise.resolve({ data: result.data[0] ?? null, error: null })
        : () => q });
  return q;
};
const client = {
  auth: { getSession: async () => ({ data: { session: null }, error: null }) },
  from: query,
  rpc: async (fn: string, args: any) => {
    ((window as any).__rpc ??= []).push({ fn, args });
    if (fn === 'update_support_customer') tables.customer_services = args.p_services.map((x: any) => ({ service_code: x.serviceCode, details: x.serviceDetails }));
    return { data: null, error: null };
  }
};
export const getSupabase = () => client;
export const requireSupabase = () => client;
export const getSupabaseConfig = () => ({ url: '', isConfigured: true });

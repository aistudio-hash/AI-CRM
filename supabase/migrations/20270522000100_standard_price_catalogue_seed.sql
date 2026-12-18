-- =============================================================================
-- The company's standard price catalogue, on its own (December 2026). docs/QUOTATION_CART_AND_PROPOSALS.md.
--
-- One catalogue for the whole company (public.catalog_packages has no department column): every Business Associate, and every Sales
-- member allowed to quote (private.can_read_service_prices), reads the same rows through catalog_packages_list. No Department Head step.
--
-- This file only fills the catalogue from "Pricing Plan Amuwa.xlsx": the same 108 package IDs as 20270521000100, so a server where that
-- longer file has not been run (or stopped part-way) still gets the price list. Only the three prices the sheet fills are set
-- (WP-API-A01 Rs 2,000, A02 Rs 8,000, A03 Rs 12,000); nothing else is priced and no price is invented. A package already in the catalogue is
-- left exactly as it is (on conflict do nothing), so a price confirmed later, and every saved quotation's own prices, are unchanged.
--
-- Needs 20270520000100_quotation_cart_proposals.sql (the table). Safe to run twice; paste it whole into the SQL editor.
-- =============================================================================

do $$
begin
  if to_regclass('public.catalog_packages') is null then
    raise exception 'Run 20270520000100_quotation_cart_proposals.sql first: the catalogue table is missing.';
  end if;
end $$;

insert into public.catalog_packages as k (package_id, category, service_name, plan, plan_label, unit_label, description, price, recharge_tier, message_type,
    rate_per_message, purchasable, policy_note, sort_order, is_active, price_confirmed_at, imported_at, updated_at)
select v.package_id, v.category, v.service_name, v.plan, v.plan_label, v.unit_label, v.description, v.price, v.recharge_tier, v.message_type,
       v.rate_per_message, v.purchasable, v.policy_note, v.sort_order, true, case when v.price is not null then now() end, now(), now()
from (values
    ('WP-CB-A01', 'AUTOMATION', 'WhatsApp Chatbot', 'MONTHLY', 'Monthly', null, 'Reference on the price sheet: ₹5,000 – ₹25,000 for the service (not a quoted price).', null, null, null, null, true, null, 0),
    ('WP-CB-A02', 'AUTOMATION', 'WhatsApp Chatbot', 'SEMI_ANNUAL', 'Semi-Annual', null, 'Reference on the price sheet: ₹5,000 – ₹25,000 for the service (not a quoted price).', null, null, null, null, true, null, 1),
    ('WP-CB-A03', 'AUTOMATION', 'WhatsApp Chatbot', 'ANNUAL', 'Annual (Yearly)', null, 'Reference on the price sheet: ₹5,000 – ₹25,000 for the service (not a quoted price).', null, null, null, null, true, null, 2),
    ('WP-AI-B01', 'AUTOMATION', 'WhatsApp AI Chatbot', 'MONTHLY', 'Monthly', null, 'Reference on the price sheet: ₹25,000 – ₹35,000 for the service (not a quoted price).', null, null, null, null, true, 'Ai Agent. Token Different', 3),
    ('WP-AI-B02', 'AUTOMATION', 'WhatsApp AI Chatbot', 'SEMI_ANNUAL', 'Semi-Annual', null, 'Reference on the price sheet: ₹25,000 – ₹35,000 for the service (not a quoted price).', null, null, null, null, true, null, 4),
    ('WP-AI-B03', 'AUTOMATION', 'WhatsApp AI Chatbot', 'ANNUAL', 'Annual (Yearly)', null, 'Reference on the price sheet: ₹25,000 – ₹35,000 for the service (not a quoted price).', null, null, null, null, true, null, 5),
    ('AI-CL-C01', 'AUTOMATION', 'AI Calling Package (recharges, panel & set-up)', 'MONTHLY', 'Monthly', null, 'Reference on the price sheet: ₹25,000 for the service (not a quoted price).', null, null, null, null, true, null, 6),
    ('AI-CL-C02', 'AUTOMATION', 'AI Calling Package (recharges, panel & set-up)', 'SEMI_ANNUAL', 'Semi-Annual', null, 'Reference on the price sheet: ₹25,000 for the service (not a quoted price).', null, null, null, null, true, null, 7),
    ('AI-CL-C03', 'AUTOMATION', 'AI Calling Package (recharges, panel & set-up)', 'ANNUAL', 'Annual (Yearly)', null, 'Reference on the price sheet: ₹25,000 for the service (not a quoted price).', null, null, null, null, true, null, 8),
    ('AI-QR-D01', 'AUTOMATION', 'AIQR', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 9),
    ('AI-QR-D02', 'AUTOMATION', 'AIQR', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 10),
    ('AI-QR-D03', 'AUTOMATION', 'AIQR', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 11),
    ('AU-SL-E01', 'AUTOMATION', 'Sales Automation', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 12),
    ('AU-SL-E02', 'AUTOMATION', 'Sales Automation', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 13),
    ('AU-SL-E03', 'AUTOMATION', 'Sales Automation', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 14),
    ('AU-GR-F01', 'AUTOMATION', 'Gold Rate Automation', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 15),
    ('AU-GR-F02', 'AUTOMATION', 'Gold Rate Automation', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 16),
    ('AU-GR-F03', 'AUTOMATION', 'Gold Rate Automation', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 17),
    ('AU-BS-G01', 'AUTOMATION', 'Bishi Automation', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 18),
    ('AU-BS-G02', 'AUTOMATION', 'Bishi Automation', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 19),
    ('AU-BS-G03', 'AUTOMATION', 'Bishi Automation', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 20),
    ('AU-AC-H01', 'AUTOMATION', 'AI Calling Automation', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 21),
    ('AU-AC-H02', 'AUTOMATION', 'AI Calling Automation', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 22),
    ('AU-AC-H03', 'AUTOMATION', 'AI Calling Automation', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 23),
    ('AU-LC-I01', 'AUTOMATION', 'Lead Calling Automation', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 24),
    ('AU-LC-I02', 'AUTOMATION', 'Lead Calling Automation', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 25),
    ('AU-LC-I03', 'AUTOMATION', 'Lead Calling Automation', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 26),
    ('AU-BK-J01', 'AUTOMATION', 'Booking Automation', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 27),
    ('AU-BK-J02', 'AUTOMATION', 'Booking Automation', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 28),
    ('AU-BK-J03', 'AUTOMATION', 'Booking Automation', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 29),
    ('WP-API-A01', 'CHANNEL', 'WhatsApp API Panel', 'MONTHLY', 'Monthly', null, null, 2000, null, null, null, true, null, 30),
    ('WP-API-A02', 'CHANNEL', 'WhatsApp API Panel', 'SEMI_ANNUAL', 'Semi-Annual', null, null, 8000, null, null, null, true, null, 31),
    ('WP-API-A03', 'CHANNEL', 'WhatsApp API Panel', 'ANNUAL', 'Annual (Yearly)', null, null, 12000, null, null, null, true, null, 32),
    ('RCS-PN-B01', 'CHANNEL', 'RCS Messaging Panel', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 33),
    ('RCS-PN-B02', 'CHANNEL', 'RCS Messaging Panel', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 34),
    ('RCS-PN-B03', 'CHANNEL', 'RCS Messaging Panel', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 35),
    ('IG-PN-C01', 'CHANNEL', 'Instagram Panel (with WhatsApp API)', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 36),
    ('IG-PN-C02', 'CHANNEL', 'Instagram Panel (with WhatsApp API)', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 37),
    ('IG-PN-C03', 'CHANNEL', 'Instagram Panel (with WhatsApp API)', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 38),
    ('SMS-PN-D01', 'CHANNEL', 'Text Message (SMS) Panel', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 39),
    ('SMS-PN-D02', 'CHANNEL', 'Text Message (SMS) Panel', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 40),
    ('SMS-PN-D03', 'CHANNEL', 'Text Message (SMS) Panel', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 41),
    ('WP-REG-E01', 'CHANNEL', 'WhatsApp API Registration (one-time)', 'ONE_TIME', 'One-time', null, 'Reference on the price sheet: ₹3,000 for the service (not a quoted price).', null, null, null, null, true, null, 42),
    ('WP-REG-E02', 'CHANNEL', 'WhatsApp API Registration (one-time)', 'ONE_TIME', 'One-time', null, 'Reference on the price sheet: ₹3,000 for the service (not a quoted price).', null, null, null, null, true, null, 43),
    ('WP-REG-E03', 'CHANNEL', 'WhatsApp API Registration (one-time)', 'ONE_TIME', 'One-time', null, 'Reference on the price sheet: ₹3,000 for the service (not a quoted price).', null, null, null, null, true, null, 44),
    ('RP-01-A01', 'RECHARGE', 'Recharge ₹10K – ₹25K', 'RECHARGE', null, null, null, null, 'RP-01 · Recharge ₹10K – ₹25K', 'Utility', 0.36, true, null, 45),
    ('RP-01-A02', 'RECHARGE', 'Recharge ₹10K – ₹25K', 'RECHARGE', null, null, null, null, 'RP-01 · Recharge ₹10K – ₹25K', 'Marketing', 0.36, true, null, 46),
    ('RP-01-A03', 'RECHARGE', 'Recharge ₹10K – ₹25K', 'RECHARGE', null, null, null, null, 'RP-01 · Recharge ₹10K – ₹25K', 'Marketing to Utility', 0.36, true, null, 47),
    ('RP-02-B01', 'RECHARGE', 'Recharge ₹25K – ₹1 Lakh', 'RECHARGE', null, null, null, null, 'RP-02 · Recharge ₹25K – ₹1 Lakh', 'Utility', 0.34, true, null, 48),
    ('RP-02-B02', 'RECHARGE', 'Recharge ₹25K – ₹1 Lakh', 'RECHARGE', null, null, null, null, 'RP-02 · Recharge ₹25K – ₹1 Lakh', 'Marketing', 0.34, true, null, 49),
    ('RP-02-B03', 'RECHARGE', 'Recharge ₹25K – ₹1 Lakh', 'RECHARGE', null, null, null, null, 'RP-02 · Recharge ₹25K – ₹1 Lakh', 'Marketing to Utility', 0.34, true, null, 50),
    ('RP-03-C01', 'RECHARGE', 'Recharge ₹1 Lakh – ₹2 Lakh', 'RECHARGE', null, null, null, null, 'RP-03 · Recharge ₹1 Lakh – ₹2 Lakh', 'Utility', null, true, null, 51),
    ('RP-03-C02', 'RECHARGE', 'Recharge ₹1 Lakh – ₹2 Lakh', 'RECHARGE', null, null, null, null, 'RP-03 · Recharge ₹1 Lakh – ₹2 Lakh', 'Marketing', null, true, null, 52),
    ('RP-03-C03', 'RECHARGE', 'Recharge ₹1 Lakh – ₹2 Lakh', 'RECHARGE', null, null, null, null, 'RP-03 · Recharge ₹1 Lakh – ₹2 Lakh', 'Marketing to Utility', null, true, null, 53),
    ('RP-04-D01', 'RECHARGE', 'Recharge ₹2 Lakh', 'RECHARGE', null, null, null, null, 'RP-04 · Recharge ₹2 Lakh', 'Utility', 0.33, true, null, 54),
    ('RP-04-D02', 'RECHARGE', 'Recharge ₹2 Lakh', 'RECHARGE', null, null, null, null, 'RP-04 · Recharge ₹2 Lakh', 'Marketing', 0.33, true, null, 55),
    ('RP-04-D03', 'RECHARGE', 'Recharge ₹2 Lakh', 'RECHARGE', null, null, null, null, 'RP-04 · Recharge ₹2 Lakh', 'Marketing to Utility', 0.33, true, null, 56),
    ('RP-05-E01', 'RECHARGE', 'Recharge ₹3 Lakh', 'RECHARGE', null, null, null, null, 'RP-05 · Recharge ₹3 Lakh', 'Utility', 0.32, true, null, 57),
    ('RP-05-E02', 'RECHARGE', 'Recharge ₹3 Lakh', 'RECHARGE', null, null, null, null, 'RP-05 · Recharge ₹3 Lakh', 'Marketing', 0.32, true, null, 58),
    ('RP-05-E03', 'RECHARGE', 'Recharge ₹3 Lakh', 'RECHARGE', null, null, null, null, 'RP-05 · Recharge ₹3 Lakh', 'Marketing to Utility', 0.32, true, null, 59),
    ('RP-06-F01', 'RECHARGE', 'Recharge ₹4 Lakh', 'RECHARGE', null, null, null, null, 'RP-06 · Recharge ₹4 Lakh', 'Utility', 0.3, true, null, 60),
    ('RP-06-F02', 'RECHARGE', 'Recharge ₹4 Lakh', 'RECHARGE', null, null, null, null, 'RP-06 · Recharge ₹4 Lakh', 'Marketing', 0.3, true, null, 61),
    ('RP-06-F03', 'RECHARGE', 'Recharge ₹4 Lakh', 'RECHARGE', null, null, null, null, 'RP-06 · Recharge ₹4 Lakh', 'Marketing to Utility', 0.3, true, null, 62),
    ('RP-07-G01', 'RECHARGE', 'Recharge ₹5 Lakh', 'RECHARGE', null, null, null, null, 'RP-07 · Recharge ₹5 Lakh', 'Utility', 0.28, true, null, 63),
    ('RP-07-G02', 'RECHARGE', 'Recharge ₹5 Lakh', 'RECHARGE', null, null, null, null, 'RP-07 · Recharge ₹5 Lakh', 'Marketing', 0.28, true, null, 64),
    ('RP-07-G03', 'RECHARGE', 'Recharge ₹5 Lakh', 'RECHARGE', null, null, null, null, 'RP-07 · Recharge ₹5 Lakh', 'Marketing to Utility', 0.28, true, null, 65),
    ('RP-08-H01', 'RECHARGE', 'Recharge ₹6 Lakh', 'RECHARGE', null, null, null, null, 'RP-08 · Recharge ₹6 Lakh', 'Utility', 0.26, true, null, 66),
    ('RP-08-H02', 'RECHARGE', 'Recharge ₹6 Lakh', 'RECHARGE', null, null, null, null, 'RP-08 · Recharge ₹6 Lakh', 'Marketing', 0.26, true, null, 67),
    ('RP-08-H03', 'RECHARGE', 'Recharge ₹6 Lakh', 'RECHARGE', null, null, null, null, 'RP-08 · Recharge ₹6 Lakh', 'Marketing to Utility', 0.26, true, null, 68),
    ('RP-09-I01', 'RECHARGE', 'Recharge ₹7 Lakh', 'RECHARGE', null, null, null, null, 'RP-09 · Recharge ₹7 Lakh', 'Utility', 0.25, true, null, 69),
    ('RP-09-I02', 'RECHARGE', 'Recharge ₹7 Lakh', 'RECHARGE', null, null, null, null, 'RP-09 · Recharge ₹7 Lakh', 'Marketing', 0.25, true, null, 70),
    ('RP-09-I03', 'RECHARGE', 'Recharge ₹7 Lakh', 'RECHARGE', null, null, null, null, 'RP-09 · Recharge ₹7 Lakh', 'Marketing to Utility', 0.25, true, null, 71),
    ('RP-10-J01', 'RECHARGE', 'Recharge ₹8 Lakh', 'RECHARGE', null, null, null, null, 'RP-10 · Recharge ₹8 Lakh', 'Utility', 0.23, true, null, 72),
    ('RP-10-J02', 'RECHARGE', 'Recharge ₹8 Lakh', 'RECHARGE', null, null, null, null, 'RP-10 · Recharge ₹8 Lakh', 'Marketing', 0.23, true, null, 73),
    ('RP-10-J03', 'RECHARGE', 'Recharge ₹8 Lakh', 'RECHARGE', null, null, null, null, 'RP-10 · Recharge ₹8 Lakh', 'Marketing to Utility', 0.23, true, null, 74),
    ('RP-11-K01', 'RECHARGE', 'Recharge ₹9 Lakh', 'RECHARGE', null, null, null, null, 'RP-11 · Recharge ₹9 Lakh', 'Utility', 0.21, true, null, 75),
    ('RP-11-K02', 'RECHARGE', 'Recharge ₹9 Lakh', 'RECHARGE', null, null, null, null, 'RP-11 · Recharge ₹9 Lakh', 'Marketing', 0.21, true, null, 76),
    ('RP-11-K03', 'RECHARGE', 'Recharge ₹9 Lakh', 'RECHARGE', null, null, null, null, 'RP-11 · Recharge ₹9 Lakh', 'Marketing to Utility', 0.21, true, null, 77),
    ('RP-12-L01', 'RECHARGE', 'Recharge ₹10 Lakh', 'RECHARGE', null, null, null, null, 'RP-12 · Recharge ₹10 Lakh', 'Utility', 0.2, true, null, 78),
    ('RP-12-L02', 'RECHARGE', 'Recharge ₹10 Lakh', 'RECHARGE', null, null, null, null, 'RP-12 · Recharge ₹10 Lakh', 'Marketing', 0.2, true, null, 79),
    ('RP-12-L03', 'RECHARGE', 'Recharge ₹10 Lakh', 'RECHARGE', null, null, null, null, 'RP-12 · Recharge ₹10 Lakh', 'Marketing to Utility', 0.2, true, null, 80),
    ('RP-13-M01', 'RECHARGE', 'Recharge ₹15 Lakh – ₹20 Lakh', 'RECHARGE', null, null, null, null, 'RP-13 · Recharge ₹15 Lakh – ₹20 Lakh', 'Utility', 0.18, true, null, 81),
    ('RP-13-M02', 'RECHARGE', 'Recharge ₹15 Lakh – ₹20 Lakh', 'RECHARGE', null, null, null, null, 'RP-13 · Recharge ₹15 Lakh – ₹20 Lakh', 'Marketing', 0.18, true, null, 82),
    ('RP-13-M03', 'RECHARGE', 'Recharge ₹15 Lakh – ₹20 Lakh', 'RECHARGE', null, null, null, null, 'RP-13 · Recharge ₹15 Lakh – ₹20 Lakh', 'Marketing to Utility', 0.18, true, null, 83),
    ('RP-14-N01', 'RECHARGE', 'Final lowest price (floor)', 'RECHARGE', null, null, null, null, 'RP-14 · Final lowest price (floor)', 'Utility', 0.16, false, 'Lowest price allowed: ₹0.16 a message. A pricing policy, not sold as a package.', 84),
    ('RP-14-N02', 'RECHARGE', 'Final lowest price (floor)', 'RECHARGE', null, null, null, null, 'RP-14 · Final lowest price (floor)', 'Marketing', 0.16, false, 'Lowest price allowed: ₹0.16 a message. A pricing policy, not sold as a package.', 85),
    ('RP-14-N03', 'RECHARGE', 'Final lowest price (floor)', 'RECHARGE', null, null, null, null, 'RP-14 · Final lowest price (floor)', 'Marketing to Utility', 0.16, false, 'Lowest price allowed: ₹0.16 a message. A pricing policy, not sold as a package.', 86),
    ('BT-VR-A01', 'ADDON', 'Blue Tick (verified badge) – one-time', 'MONTHLY', 'Monthly', null, 'Reference on the price sheet: ₹35,000 for the service (not a quoted price).', null, null, null, null, true, null, 87),
    ('BT-VR-A02', 'ADDON', 'Blue Tick (verified badge) – one-time', 'SEMI_ANNUAL', 'Semi-Annual', null, 'Reference on the price sheet: ₹35,000 for the service (not a quoted price).', null, null, null, null, true, null, 88),
    ('BT-VR-A03', 'ADDON', 'Blue Tick (verified badge) – one-time', 'ANNUAL', 'Annual (Yearly)', null, 'Reference on the price sheet: ₹35,000 for the service (not a quoted price).', null, null, null, null, true, null, 89),
    ('TP-PT-B01', 'ADDON', 'Template Approval – per template', 'MONTHLY', 'Monthly', 'per template', 'Reference on the price sheet: ₹1,000 for the service (not a quoted price).', null, null, null, null, true, null, 90),
    ('TP-PT-B02', 'ADDON', 'Template Approval – per template', 'SEMI_ANNUAL', 'Semi-Annual', 'per template', 'Reference on the price sheet: ₹1,000 for the service (not a quoted price).', null, null, null, null, true, null, 91),
    ('TP-PT-B03', 'ADDON', 'Template Approval – per template', 'ANNUAL', 'Annual (Yearly)', 'per template', 'Reference on the price sheet: ₹1,000 for the service (not a quoted price).', null, null, null, null, true, null, 92),
    ('TP-SV-C01', 'ADDON', 'Template Approval – service plan', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 93),
    ('TP-SV-C02', 'ADDON', 'Template Approval – service plan', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 94),
    ('TP-SV-C03', 'ADDON', 'Template Approval – service plan', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 95),
    ('IN-SH-D01', 'ADDON', 'Shopify Integration', 'MONTHLY', 'Monthly', null, 'Reference on the price sheet: ₹15,000 for the service (not a quoted price).', null, null, null, null, true, null, 96),
    ('IN-SH-D02', 'ADDON', 'Shopify Integration', 'SEMI_ANNUAL', 'Semi-Annual', null, 'Reference on the price sheet: ₹15,000 for the service (not a quoted price).', null, null, null, null, true, null, 97),
    ('IN-SH-D03', 'ADDON', 'Shopify Integration', 'ANNUAL', 'Annual (Yearly)', null, 'Reference on the price sheet: ₹15,000 for the service (not a quoted price).', null, null, null, null, true, null, 98),
    ('IN-TL-E01', 'ADDON', 'Tally Integration', 'MONTHLY', 'Monthly', null, 'Reference on the price sheet: ₹15,000 for the service (not a quoted price).', null, null, null, null, true, null, 99),
    ('IN-TL-E02', 'ADDON', 'Tally Integration', 'SEMI_ANNUAL', 'Semi-Annual', null, 'Reference on the price sheet: ₹15,000 for the service (not a quoted price).', null, null, null, null, true, null, 100),
    ('IN-TL-E03', 'ADDON', 'Tally Integration', 'ANNUAL', 'Annual (Yearly)', null, 'Reference on the price sheet: ₹15,000 for the service (not a quoted price).', null, null, null, null, true, null, 101),
    ('IN-CR-F01', 'ADDON', 'CRM Integration', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 102),
    ('IN-CR-F02', 'ADDON', 'CRM Integration', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 103),
    ('IN-CR-F03', 'ADDON', 'CRM Integration', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 104),
    ('IN-PP-G01', 'ADDON', 'Petpooja Integration', 'MONTHLY', 'Monthly', null, null, null, null, null, null, true, null, 105),
    ('IN-PP-G02', 'ADDON', 'Petpooja Integration', 'SEMI_ANNUAL', 'Semi-Annual', null, null, null, null, null, null, true, null, 106),
    ('IN-PP-G03', 'ADDON', 'Petpooja Integration', 'ANNUAL', 'Annual (Yearly)', null, null, null, null, null, null, true, null, 107)
) as v(package_id, category, service_name, plan, plan_label, unit_label, description, price, recharge_tier, message_type, rate_per_message, purchasable, policy_note, sort_order)
on conflict (package_id) do nothing;

notify pgrst, 'reload schema';

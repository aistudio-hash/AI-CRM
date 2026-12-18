-- =============================================================================
-- Quotation cart, second step (December 2026). docs/QUOTATION_CART_AND_PROPOSALS.md ("The price sheet in the catalogue").
--
-- What (needs 20270520000100_quotation_cart_proposals.sql first; nothing is removed, no price is invented):
--   1. The package catalogue is filled from "Pricing Plan Amuwa.xlsx" (all four sheets): 108 package IDs, 30 Automation, 15 Channel,
--      42 Recharges (the three RP-14 floor IDs are a pricing policy, not for sale) and 21 Add-ons. Only the three prices the sheet fills are set
--      (WhatsApp API Panel WP-API-A01 Rs 2,000, A02 Rs 8,000, A03 Rs 12,000); every other package stays unpriced ("Price confirmation
--      required") until the Super Admin or the Sales Department Head confirms it. A title row's amount is kept only as a reference in the
--      description. A package already in the catalogue is left exactly as it is (insert ... on conflict do nothing).
--   2. private.ba_quote_calc: a recharge package whose tier has no per-message rate on the sheet (RP-03) is a price-pending line, not an error.
--   3. Research insights: verified weaknesses, recommended services and the client's extra requirements, and "Show in proposal" per section
--      (insights.hidden). The client's page shows only the shown sections, and no package IDs or per-message rates.
--   4. Tracking: "Delivery failed" when the latest WhatsApp message of the link failed for good and the client has not opened the link.
--
-- Safe to run twice. The code works before it is run (the cart stays hidden while the catalogue is empty).
-- =============================================================================

-- 1. The price sheet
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

-- 2. The quotation arithmetic (latest body 20270520000100; only the recharge-rate check changes)
create or replace function private.ba_quote_calc(p_items jsonb, p_gst boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  it jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_flags jsonb := '[]'::jsonb;
  v_code text;
  v_qty numeric;
  v_price numeric;
  v_disc numeric;
  v_rate numeric;
  v_gross bigint;
  v_discp bigint;
  v_base bigint;
  v_gst bigint;
  v_sub bigint := 0; v_dsum bigint := 0; v_tax bigint := 0; v_taxable bigint := 0;
  sp public.service_prices;
  k public.catalog_packages;
  v_name text;
  v_unit text;
  v_pkg jsonb;
  v_n integer := 0;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'VALIDATION_ERROR: Add at least one service to the quotation.' using errcode = 'P0001'; end if;
  if jsonb_array_length(p_items) > 30 then raise exception 'VALIDATION_ERROR: A quotation can have at most 30 lines.' using errcode = 'P0001'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    v_n := v_n + 1;
    v_pkg := null;
    begin
      v_qty := (it ->> 'quantity')::numeric; v_price := nullif(it ->> 'unitPrice', '')::numeric;
      v_disc := coalesce(nullif(it ->> 'discountPct', '')::numeric, 0); v_rate := coalesce(nullif(it ->> 'gstRate', '')::numeric, 0);
    exception when others then raise exception 'VALIDATION_ERROR: Line %: the quantity, price, discount and GST rate must be numbers.', v_n using errcode = 'P0001';
    end;
    if v_qty is null or v_qty <= 0 or v_qty > 100000 then raise exception 'VALIDATION_ERROR: Line %: enter a quantity above 0.', v_n using errcode = 'P0001'; end if;
    if v_disc < 0 or v_disc > 100 then raise exception 'VALIDATION_ERROR: Line %: the discount must be between 0 and 100 %%.', v_n using errcode = 'P0001'; end if;
    if length(coalesce(it ->> 'description', '')) > 1500 then raise exception 'VALIDATION_ERROR: Line %: the description is too long.', v_n using errcode = 'P0001'; end if;

    if nullif(it ->> 'packageId', '') is not null then
      -- a catalogue line: everything but the quantity, the discount and the description is the catalogue's
      select * into k from public.catalog_packages where package_id = it ->> 'packageId' and is_active;
      if k.package_id is null then raise exception 'VALIDATION_ERROR: Line %: this package is not in the catalogue.', v_n using errcode = 'P0001'; end if;
      if not k.purchasable then
        raise exception 'VALIDATION_ERROR: Line %: % is a pricing policy (%), not a package that can be sold.', v_n, k.package_id, coalesce(k.policy_note, 'minimum rate') using errcode = 'P0001';
      end if;
      if k.plan = 'RECHARGE' and k.rate_per_message is not null and k.rate_per_message < 0.16 then
        raise exception 'VALIDATION_ERROR: Line %: the recharge rate cannot be below Rs 0.16 a message.', v_n using errcode = 'P0001';
      end if;
      v_code := coalesce(k.service_code, 'PKG_' || left(regexp_replace(upper(k.package_id), '[^A-Z0-9]+', '_', 'g'), 55));
      v_name := k.service_name;
      v_unit := coalesce(k.unit_label, k.plan_label, initcap(replace(lower(k.plan), '_', '-')));
      v_rate := k.gst_rate;
      if k.price is null then
        -- no confirmed price: the typed price is kept as a proposal and the line can never be finalised (trigger below)
        if v_price is null or v_price < 0 or v_price > 1000000000 then v_price := 0; end if;
        if v_disc > 0 then raise exception 'VALIDATION_ERROR: Line %: a discount needs a confirmed package price.', v_n using errcode = 'P0001'; end if;
        v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'packageId', k.package_id, 'kind', 'PRICE_PENDING',
          'message', format('%s (%s) has no confirmed price: an authorised price is needed before the quotation can be finalised.', v_name, k.package_id));
      else
        v_price := k.price;
        if k.max_discount_pct is not null and v_disc > k.max_discount_pct then
          raise exception 'FORBIDDEN: Line %: the discount is above the % %% allowed for package %.', v_n, k.max_discount_pct, k.package_id using errcode = '42501';
        end if;
      end if;
      v_pkg := jsonb_build_object('packageId', k.package_id, 'category', k.category, 'plan', k.plan, 'planLabel', k.plan_label,
        'pricePending', k.price is null, 'rechargeTier', k.recharge_tier, 'messageType', k.message_type, 'ratePerMessage', k.rate_per_message,
        'messages', case when k.plan = 'RECHARGE' and k.rate_per_message > 0 and k.price is not null then floor(k.price / k.rate_per_message) * v_qty end);
    else
      v_code := it ->> 'serviceCode';
      select name into v_name from public.crm_services where code = v_code and is_active;
      if v_name is null then raise exception 'VALIDATION_ERROR: Line %: choose a service from the catalogue.', v_n using errcode = 'P0001'; end if;
      if v_price is null or v_price < 0 or v_price > 1000000000 then raise exception 'VALIDATION_ERROR: Line %: enter the unit price.', v_n using errcode = 'P0001'; end if;
      if v_rate < 0 or v_rate > 100 then raise exception 'VALIDATION_ERROR: Line %: the GST rate must be between 0 and 100.', v_n using errcode = 'P0001'; end if;
      select * into sp from public.service_prices where service_code = v_code and is_active;
      v_unit := coalesce(sp.unit_label, 'one time');
      if sp.service_code is null then
        v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'kind', 'NOT_IN_PRICE_LIST', 'message', format('%s has no approved price: the price was typed in.', v_name));
        if v_disc > 0 then raise exception 'VALIDATION_ERROR: Line %: a discount needs an approved price list entry that allows it.', v_n using errcode = 'P0001'; end if;
      else
        if v_price <> sp.unit_price then
          v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'kind', 'PRICE_DIFFERS', 'message', format('%s: the price differs from the approved price (%s).', v_name, sp.unit_price));
        end if;
        if v_disc > sp.max_discount_pct then
          raise exception 'FORBIDDEN: Line %: the discount is above the % %% the Department Head allows for %.', v_n, sp.max_discount_pct, v_name using errcode = '42501';
        end if;
        if p_gst and v_rate <> sp.gst_rate then
          v_flags := v_flags || jsonb_build_object('line', v_n, 'serviceCode', v_code, 'kind', 'GST_DIFFERS', 'message', format('%s: the GST rate differs from the approved rate (%s %%).', v_name, sp.gst_rate));
        end if;
      end if;
    end if;
    v_gross := round(v_qty * v_price * 100)::bigint;
    v_discp := round(v_gross * v_disc / 100)::bigint;
    v_base := v_gross - v_discp;
    v_gst := case when p_gst then round(v_base * v_rate / 100)::bigint else 0 end;
    v_sub := v_sub + v_gross; v_dsum := v_dsum + v_discp; v_taxable := v_taxable + v_base; v_tax := v_tax + v_gst;
    v_lines := v_lines || (jsonb_build_object('position', v_n, 'serviceCode', v_code, 'name', v_name, 'description', nullif(btrim(coalesce(it ->> 'description', '')), ''),
      'unitLabel', v_unit, 'quantity', v_qty, 'unitPrice', v_price, 'discountPct', v_disc, 'gstRate', case when p_gst then v_rate else 0 end,
      'amount', round(v_gross / 100.0, 2), 'discount', round(v_discp / 100.0, 2), 'taxable', round(v_base / 100.0, 2), 'gst', round(v_gst / 100.0, 2), 'total', round((v_base + v_gst) / 100.0, 2))
      || coalesce(v_pkg, '{}'::jsonb));
  end loop;
  return jsonb_build_object('lines', v_lines, 'flags', v_flags, 'subtotal', round(v_sub / 100.0, 2), 'discountTotal', round(v_dsum / 100.0, 2),
    'taxableTotal', round(v_taxable / 100.0, 2), 'taxTotal', round(v_tax / 100.0, 2), 'total', round((v_taxable + v_tax) / 100.0, 2));
end $$;
revoke all on function private.ba_quote_calc(jsonb, boolean) from public, anon, authenticated;

-- 3. Insights: { overview, strengths[], weaknesses[], opportunities[], competitors[], recommendations[], requirements[], hidden[] }
create or replace function private.proposal_check_insights(p jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v_out jsonb := '{}'::jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'VALIDATION_ERROR: The insights are not valid.' using errcode = 'P0001'; end if;
  if p ? 'overview' and jsonb_typeof(p -> 'overview') = 'string' then
    if length(p ->> 'overview') > 600 then raise exception 'VALIDATION_ERROR: The overview is too long (600 characters at most).' using errcode = 'P0001'; end if;
    v_out := v_out || jsonb_build_object('overview', btrim(p ->> 'overview'));
  end if;
  foreach k in array array['strengths', 'weaknesses', 'opportunities', 'competitors', 'recommendations', 'requirements'] loop
    if p ? k then
      if jsonb_typeof(p -> k) <> 'array' or jsonb_array_length(p -> k) > 6
         or exists (select 1 from jsonb_array_elements(p -> k) e where jsonb_typeof(e) <> 'string' or length(e #>> '{}') > 300) then
        raise exception 'VALIDATION_ERROR: Each insight list holds at most 6 points of up to 300 characters.' using errcode = 'P0001';
      end if;
      v_out := v_out || jsonb_build_object(k, coalesce((select jsonb_agg(btrim(e #>> '{}')) from jsonb_array_elements(p -> k) e where btrim(e #>> '{}') <> ''), '[]'::jsonb));
    end if;
  end loop;
  if p ? 'hidden' then
    if jsonb_typeof(p -> 'hidden') <> 'array' or exists (select 1 from jsonb_array_elements(p -> 'hidden') e
         where jsonb_typeof(e) <> 'string' or (e #>> '{}') not in ('strengths', 'weaknesses', 'opportunities', 'competitors', 'recommendations', 'requirements')) then
      raise exception 'VALIDATION_ERROR: Unknown insight section.' using errcode = 'P0001';
    end if;
    v_out := v_out || jsonb_build_object('hidden', (select coalesce(jsonb_agg(distinct e), '[]'::jsonb) from jsonb_array_elements(p -> 'hidden') e));
  end if;
  return v_out;
end $$;
revoke all on function private.proposal_check_insights(jsonb) from public, anon, authenticated;

create or replace function public.proposal_approve_insights(p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  p public.quotation_proposals := private.proposal_mine(p_id);
begin
  if coalesce(p.insights ->> 'overview', '') = '' and not exists (
       select 1 from jsonb_each(p.insights) e
        where e.key in ('strengths', 'weaknesses', 'opportunities', 'competitors', 'recommendations', 'requirements')
          and jsonb_typeof(e.value) = 'array' and jsonb_array_length(e.value) > 0 and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? e.key) then
    raise exception 'VALIDATION_ERROR: Add at least one insight (or an overview) to show before approving.' using errcode = 'P0001';
  end if;
  update public.quotation_proposals set insights_approved_at = now(), insights_approved_by = private.my_id(), updated_at = now() where id = p.id returning * into p;
  return private.proposal_json(p);
end $$;
revoke all on function public.proposal_approve_insights(uuid) from public, anon;
grant execute on function public.proposal_approve_insights(uuid) to authenticated;

-- What the client sees (latest body 20270520000100)
create or replace function private.proposal_snapshot(p public.quotation_proposals, q public.ba_quotations, p_version integer, p_expires timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'version', p_version, 'quotationNo', q.quotation_no, 'revision', q.revision,
    'business', (select jsonb_build_object('name', coalesce(nullif(btrim(l.company), ''), l.name), 'contactName', split_part(btrim(coalesce(l.name, '')), ' ', 1),
                   'category', nullif(btrim(l.business_category), ''), 'city', nullif(btrim(l.city), ''))
                   from public.customers l where l.id = q.customer_id),
    'theme', p.theme,
    -- only the sections the Business Associate chose to show ("Show in proposal"), never the list of hidden ones
    'insights', (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(p.insights) e
                  where e.key <> 'hidden' and not coalesce(p.insights -> 'hidden', '[]'::jsonb) ? e.key),
    'solutions', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'category', i ->> 'category',
                   'benefit', coalesce(nullif(q.content -> 'serviceDescriptions' ->> (i ->> 'serviceCode'), ''), nullif(i ->> 'description', ''))) order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
    'investment', jsonb_build_object(
      -- no package IDs or per-message rates for the client: the sheet's rate column is an internal cost reference
      'lines', coalesce((select jsonb_agg(jsonb_build_object('name', i ->> 'name', 'plan', coalesce(i ->> 'planLabel', i ->> 'unitLabel'),
                   'quantity', (i ->> 'quantity')::numeric, 'unitPrice', (i ->> 'unitPrice')::numeric, 'discountPct', (i ->> 'discountPct')::numeric,
                   'discount', (i ->> 'discount')::numeric, 'gst', (i ->> 'gst')::numeric, 'total', (i ->> 'total')::numeric,
                   'messageType', i ->> 'messageType') order by (i ->> 'position')::int)
                   from jsonb_array_elements(q.items) i), '[]'::jsonb),
      'subtotal', q.subtotal, 'discountTotal', q.discount_total, 'taxTotal', q.tax_total, 'total', q.total, 'gstApplicable', q.gst_applicable),
    'validUntil', q.valid_until, 'expiresAt', p_expires, 'paymentTerms', q.payment_terms, 'timeline', q.timeline,
    'associate', (select jsonb_build_object('name', b.full_name, 'phone', private.mobile10(b.phone), 'email', b.email) from public.profiles b where b.id = p.owner_id))
$$;
revoke all on function private.proposal_snapshot(public.quotation_proposals, public.ba_quotations, integer, timestamptz) from public, anon, authenticated;

-- 4. The tracking word (latest body 20270520000100): Expired > Accepted > Changes requested > Viewed > Delivery failed > Sent > Published > Draft
create or replace function private.proposal_json(p public.quotation_proposals)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'quotationNo', p.quotation_no, 'quotationId', p.quotation_id, 'publishedQuotationId', p.published_quotation_id,
    'customerId', p.customer_id, 'contactId', p.contact_id, 'token', p.token, 'version', p.version,
    'insights', p.insights, 'insightsApproved', p.insights_approved_at is not null, 'insightsApprovedAt', p.insights_approved_at,
    'theme', p.theme, 'themeSource', p.theme_source,
    'lifecycle', case when p.version = 0 then 'DRAFT' else 'PUBLISHED' end,
    'publishedAt', p.published_at, 'firstPublishedAt', p.first_published_at, 'expiresAt', p.expires_at, 'expired', p.expires_at is not null and p.expires_at < now(),
    'sentAt', p.sent_at, 'viewCount', p.view_count, 'lastViewedAt', p.last_viewed_at,
    'response', p.response, 'responseVersion', p.response_version, 'responseNote', p.response_note, 'responseAt', p.response_at,
    'state', case when p.version = 0 then 'DRAFT'
                  when p.expires_at < now() and p.response <> 'ACCEPTED' then 'EXPIRED'
                  when p.response = 'ACCEPTED' then 'ACCEPTED'
                  when p.response = 'CHANGES_REQUESTED' then 'CHANGES_REQUESTED'
                  when p.view_count > 0 then 'VIEWED'
                  -- the latest WhatsApp message of the link failed for good (after its retries) and the client has not opened it
                  when (select w.status from public.proposal_whatsapp_dispatches w where w.proposal_id = p.id order by w.created_at desc limit 1) = 'FAILED' then 'DELIVERY_FAILED'
                  when p.sent_at is not null then 'SENT'
                  else 'PUBLISHED' end,
    'client', (select jsonb_build_object('name', l.name, 'company', l.company, 'city', l.city, 'businessCategory', l.business_category) from public.customers l where l.id = p.customer_id),
    'total', (select q.total from public.ba_quotations q where q.id = coalesce(p.published_quotation_id, p.quotation_id)),
    'whatsapp', (select jsonb_build_object('status', w.status, 'detail', w.detail, 'attempts', w.attempts, 'recipient', w.recipient_masked, 'version', w.version, 'updatedAt', w.updated_at)
                   from public.proposal_whatsapp_dispatches w where w.proposal_id = p.id order by w.created_at desc limit 1),
    'isMine', p.owner_id = private.my_id(),
    'updatedAt', p.updated_at)
$$;
revoke all on function private.proposal_json(public.quotation_proposals) from public, anon, authenticated;

notify pgrst, 'reload schema';

-- Proposal links that clients already have get no automatic discount. 20270604000400 starts a 5-10 % offer on a client's first visit; on the live
-- database that would also discount every quotation shared before that feature existed. Those are marked as decided: no automatic offer. The
-- Business Associate can still give one of them an offer (proposal_set_offer). No price, status, version or offer already set is changed.
-- Run right after 20270604000400, before clients open their links. The date only keeps a much later second run from touching newer proposals.
update public.quotation_proposals set offer_decided = true
 where not offer_decided and offer_pct is null and version > 0 and first_published_at < timestamptz '2026-12-27 00:00:00+05:30';

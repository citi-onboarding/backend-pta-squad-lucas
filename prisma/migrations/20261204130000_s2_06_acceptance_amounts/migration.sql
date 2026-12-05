-- Amounts of an acceptance that differs from the review. Null on every other
-- entry, including the ones recorded before these columns existed.
ALTER TABLE "order_status_history"
  ADD COLUMN "reviewed_total_cents" INTEGER,
  ADD COLUMN "erp_total_cents" INTEGER;

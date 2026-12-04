-- Submission and recovery state. Every column is nullable or has a default, so
-- existing orders stay readable without a backfill.
ALTER TABLE "orders"
  ADD COLUMN "send_attempt" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "send_claimed_at" TIMESTAMP(3),
  ADD COLUMN "dispatched_at" TIMESTAMP(3),
  ADD COLUMN "erp_total_cents" INTEGER,
  ADD COLUMN "erp_price_differs" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "price_review" JSONB,
  ADD COLUMN "send_outcome" JSONB;

-- Status history. Orders saved earlier have no initial entry.
CREATE TABLE "order_status_history" (
  "id" TEXT NOT NULL,
  "sequence" SERIAL NOT NULL,
  "order_id" TEXT NOT NULL,
  "previous_status" "OrderStatus",
  "next_status" "OrderStatus" NOT NULL,
  "actor_id" TEXT NOT NULL,
  "occurred_at" TIMESTAMP(3) NOT NULL,
  "reason" TEXT,

  CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "order_status_history_order_id_occurred_at_sequence_idx" ON "order_status_history"("order_id", "occurred_at", "sequence");

CREATE INDEX "order_status_history_actor_id_idx" ON "order_status_history"("actor_id");

ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

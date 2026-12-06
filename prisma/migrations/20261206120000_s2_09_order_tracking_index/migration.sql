-- Serves the creator branch of "Meus pedidos" in its list order (S2-09, D8).
-- Additive: no data changes.
CREATE INDEX "orders_created_by_id_created_at_id_idx" ON "orders"("created_by_id", "created_at" DESC, "id" DESC);

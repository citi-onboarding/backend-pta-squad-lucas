-- A manager-created draft has no assigned seller. Existing values and the
-- seller foreign key are left as they are.
ALTER TABLE "orders" ALTER COLUMN "seller_id" DROP NOT NULL;

-- Who created the order. Earlier orders stay empty: there is no backfill.
ALTER TABLE "orders" ADD COLUMN "created_by_id" TEXT;

ALTER TABLE "orders" ADD CONSTRAINT "orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

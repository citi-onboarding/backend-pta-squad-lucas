CREATE TABLE "churn_contacts" (
    "id" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "recorded_by_id" TEXT NOT NULL,
    "contacted_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "churn_contacts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "churn_contacts_customer_id_contacted_at_idx" ON "churn_contacts"("customer_id", "contacted_at");
CREATE INDEX "churn_contacts_recorded_by_id_idx" ON "churn_contacts"("recorded_by_id");

ALTER TABLE "churn_contacts" ADD CONSTRAINT "churn_contacts_customer_id_fkey"
    FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "churn_contacts" ADD CONSTRAINT "churn_contacts_recorded_by_id_fkey"
    FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

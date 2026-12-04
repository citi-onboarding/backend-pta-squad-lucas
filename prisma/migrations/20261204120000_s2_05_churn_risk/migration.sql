-- CreateEnum
CREATE TYPE "ChurnRiskBand" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateTable
CREATE TABLE "churn_risks" (
    "id" TEXT NOT NULL,
    "customer_code" TEXT NOT NULL,
    "band" "ChurnRiskBand" NOT NULL,
    "probability" DOUBLE PRECISION NOT NULL,
    "main_reason" TEXT NOT NULL,
    "snapshot_month" TEXT NOT NULL,
    "calculated_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "churn_risks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "churn_risks_band_idx" ON "churn_risks"("band");

-- CreateIndex
CREATE UNIQUE INDEX "churn_risks_customer_code_key" ON "churn_risks"("customer_code");

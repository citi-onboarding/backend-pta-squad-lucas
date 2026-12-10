-- CreateEnum
CREATE TYPE "LoadIssueOutcome" AS ENUM ('PENDING', 'DISCARDED', 'ERP_PREVAILED');

-- AlterTable
ALTER TABLE "load_issues" ADD COLUMN     "outcome" "LoadIssueOutcome",
ADD COLUMN     "row_payload" JSONB;

-- CreateTable
CREATE TABLE "load_file_summaries" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "source_file" TEXT NOT NULL,
    "read_count" INTEGER NOT NULL,
    "loaded_count" INTEGER NOT NULL,
    "corrected_count" INTEGER NOT NULL,
    "discarded_count" INTEGER NOT NULL,
    "pending_count" INTEGER NOT NULL,
    "corrections_by_type" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "load_file_summaries_pkey" PRIMARY KEY ("id"),
    -- Prisma does not express checks. One per count, so a violation names the column.
    CONSTRAINT "load_file_summaries_read_count_non_negative" CHECK ("read_count" >= 0),
    CONSTRAINT "load_file_summaries_loaded_count_non_negative" CHECK ("loaded_count" >= 0),
    CONSTRAINT "load_file_summaries_corrected_count_non_negative" CHECK ("corrected_count" >= 0),
    CONSTRAINT "load_file_summaries_discarded_count_non_negative" CHECK ("discarded_count" >= 0),
    CONSTRAINT "load_file_summaries_pending_count_non_negative" CHECK ("pending_count" >= 0)
);

-- CreateIndex
CREATE INDEX "load_file_summaries_created_at_idx" ON "load_file_summaries"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "load_file_summaries_run_id_source_file_key" ON "load_file_summaries"("run_id", "source_file");

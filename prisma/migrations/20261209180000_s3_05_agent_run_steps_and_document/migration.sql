-- AlterTable
ALTER TABLE "agent_runs" ADD COLUMN     "document_sha256" TEXT,
ADD COLUMN     "steps" INTEGER NOT NULL DEFAULT 0;

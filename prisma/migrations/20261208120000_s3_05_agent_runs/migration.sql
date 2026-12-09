-- CreateEnum
CREATE TYPE "AgentRunDocumentType" AS ENUM ('order', 'contract', 'other');

-- CreateEnum
CREATE TYPE "AgentRunResult" AS ENUM ('success', 'unreadable_pdf', 'timeout', 'invalid_answer', 'turns_exhausted', 'provider_error', 'internal_error');

-- CreateTable
CREATE TABLE "agent_runs" (
    "id" TEXT NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL,
    "document_type" "AgentRunDocumentType",
    "result" "AgentRunResult" NOT NULL,
    "tools_called" TEXT[],
    "tools_refused" TEXT[],
    "duration_ms" INTEGER NOT NULL,
    "input_tokens" INTEGER NOT NULL,
    "output_tokens" INTEGER NOT NULL,
    "estimated_cost_microcents" BIGINT,

    CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_runs_started_at_id_idx" ON "agent_runs"("started_at" DESC, "id" DESC);


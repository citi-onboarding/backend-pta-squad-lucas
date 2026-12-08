import type { Database } from "../../shared/database/create-database.js";

// What is kept about one run of the agent. There is no field for the file,
// anything read from it, tool arguments, or the requester, on purpose.
export interface AgentRunEntry {
  startedAt: Date;
  // Null unless the run succeeded.
  documentType: "order" | "contract" | "other" | null;
  result:
    | "success"
    | "unreadable_pdf"
    | "timeout"
    | "invalid_answer"
    | "turns_exhausted"
    | "provider_error"
    | "internal_error";
  toolsCalled: string[];
  toolsRefused: string[];
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  // Millionths of a cent; null when a price is not configured.
  estimatedCostMicrocents: number | null;
}

export interface AgentRunRecorder {
  record(entry: AgentRunEntry): Promise<void>;
}

export interface StoredAgentRun extends AgentRunEntry {
  id: string;
}

export interface AgentRunRepository extends AgentRunRecorder {
  // Newest first, at most the given number.
  list(limit: number): Promise<StoredAgentRun[]>;
}

// The model chose the refused names, and PostgreSQL refuses a null character,
// which would lose the whole record.
function withoutControlCharacters(name: string): string {
  return name.replace(/\p{Cc}/gu, "");
}

export function createAgentRunRepository(
  database: Database,
): AgentRunRepository {
  return {
    async record(entry) {
      await database.agentRun.create({
        data: {
          startedAt: entry.startedAt,
          documentType: entry.documentType,
          result: entry.result,
          toolsCalled: entry.toolsCalled,
          toolsRefused: entry.toolsRefused.map(withoutControlCharacters),
          durationMs: entry.durationMs,
          inputTokens: entry.inputTokens,
          outputTokens: entry.outputTokens,
          estimatedCostMicrocents: entry.estimatedCostMicrocents,
        },
      });
    },
    async list(limit) {
      const runs = await database.agentRun.findMany({
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        take: limit,
      });
      return runs.map(({ estimatedCostMicrocents, ...run }) => ({
        ...run,
        estimatedCostMicrocents:
          estimatedCostMicrocents === null
            ? null
            : Number(estimatedCostMicrocents),
      }));
    },
  };
}

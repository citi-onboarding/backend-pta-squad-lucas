import type {
  AgentRunRepository,
  StoredAgentRun,
} from "./triage.agent-runs.repository.js";

export interface AgentRunHistory {
  // Over every run that has a cost, not only the listed ones; null when none.
  averageCostPerDocumentMicrocents: number | null;
  runs: StoredAgentRun[];
}

export interface AgentRunHistoryService {
  read(limit: number): Promise<AgentRunHistory>;
}

// Rounded to the nearest whole number, halves up, with integers only so that no
// precision is lost. Costs are never negative.
function roundedAverage(sum: bigint, count: number): number | null {
  if (count === 0) {
    return null;
  }
  const divisor = BigInt(count);
  return Number((2n * sum + divisor) / (2n * divisor));
}

export function createAgentRunHistoryService(
  repository: Pick<AgentRunRepository, "list" | "costTotals">,
): AgentRunHistoryService {
  return {
    async read(limit) {
      const [runs, { sum, count }] = await Promise.all([
        repository.list(limit),
        repository.costTotals(),
      ]);
      return {
        averageCostPerDocumentMicrocents: roundedAverage(sum, count),
        runs,
      };
    },
  };
}

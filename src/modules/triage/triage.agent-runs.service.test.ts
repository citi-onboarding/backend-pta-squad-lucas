import { describe, expect, it } from "vitest";

import { createAgentRunHistoryService } from "./triage.agent-runs.service.js";

describe("average cost per document", () => {
  it("stays exact when the sum is beyond floating point precision", async () => {
    const service = createAgentRunHistoryService({
      list: () => Promise.resolve([]),
      // 12,345,678,901,234.499 per run: floating point would answer ...235.
      costTotals: () =>
        Promise.resolve({ sum: 12_345_678_901_234_499n, count: 1_000 }),
    });

    const history = await service.read(50);

    expect(history.averageCostPerDocumentMicrocents).toBe(12_345_678_901_234);
  });
});

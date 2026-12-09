import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import {
  createAgentRunRepository,
  type AgentRunEntry,
} from "./triage.agent-runs.repository.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

// Guarded, so a missing table fails the test that needs it and not this hook.
beforeEach(async () => {
  await testDatabase.database.$executeRawUnsafe(
    "DO $$ BEGIN IF to_regclass('agent_runs') IS NOT NULL THEN TRUNCATE agent_runs; END IF; END $$",
  );
});

function entry(overrides: Partial<AgentRunEntry> = {}): AgentRunEntry {
  return {
    startedAt: new Date("2026-12-08T10:00:00.000Z"),
    documentType: "contract",
    result: "success",
    toolsCalled: ["find_customer"],
    toolsRefused: ["drop_all"],
    durationMs: 2_000,
    steps: 2,
    documentSha256: "a".repeat(64),
    inputTokens: 3_700,
    outputTokens: 450,
    estimatedCostMicrocents: 1_785_000,
    ...overrides,
  };
}

function repository() {
  return createAgentRunRepository(testDatabase.database);
}

describe("the repository of agent runs", () => {
  it("Run fields are shown: a saved run is read back with every field", async () => {
    const saved = entry();

    await repository().record(saved);

    expect(await repository().list(10)).toEqual([
      { id: expect.any(String) as unknown, ...saved },
    ]);
  });

  it("Failed run has no document type: nulls are read back as nulls", async () => {
    const saved = entry({
      documentType: null,
      result: "provider_error",
      toolsCalled: [],
      toolsRefused: [],
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostMicrocents: null,
    });

    await repository().record(saved);

    expect(await repository().list(10)).toEqual([
      { id: expect.any(String) as unknown, ...saved },
    ]);
  });

  it.each([
    "success",
    "unreadable_pdf",
    "timeout",
    "invalid_answer",
    "turns_exhausted",
    "provider_error",
    "internal_error",
  ] as const)(
    "Every run of the triage agent is recorded: %s",
    async (result) => {
      await repository().record(entry({ result, documentType: null }));

      expect(await repository().list(10)).toMatchObject([{ result }]);
    },
  );

  it("Tools called in order: call order and repeats are kept", async () => {
    const toolsCalled = [
      "list_receivables",
      "find_customer",
      "list_receivables",
    ];
    const toolsRefused = ["z_tool", "a_tool", "z_tool"];

    await repository().record(entry({ toolsCalled, toolsRefused }));

    expect(await repository().list(10)).toMatchObject([
      { toolsCalled, toolsRefused },
    ]);
  });

  it("Estimated cost from configured prices: a cost above 2^31 millionths of a cent is kept exactly", async () => {
    const estimatedCostMicrocents = 13_000_000_000_001;

    await repository().record(entry({ estimatedCostMicrocents }));

    expect(await repository().list(10)).toMatchObject([
      { estimatedCostMicrocents },
    ]);
  });

  it("Refused name with control characters: the run is saved without them", async () => {
    const saved = entry({
      toolsRefused: [
        "delete\u0000_customer",
        "a\u0007b\u001fc\u007fd\u0085e\tf\ng",
        "\u0000\u0001",
      ],
    });

    await repository().record(saved);

    expect(await repository().list(10)).toEqual([
      {
        id: expect.any(String) as unknown,
        ...saved,
        toolsRefused: ["delete_customer", "abcdefg", ""],
      },
    ]);
  });

  it("Newest first: the runs are listed from the latest start time to the earliest", async () => {
    for (const time of ["10:00", "10:05", "10:02"]) {
      await repository().record(
        entry({ startedAt: new Date(`2026-12-08T${time}:00.000Z`) }),
      );
    }

    const listed = await repository().list(10);

    expect(listed.map((run) => run.startedAt.toISOString())).toEqual([
      "2026-12-08T10:05:00.000Z",
      "2026-12-08T10:02:00.000Z",
      "2026-12-08T10:00:00.000Z",
    ]);
  });

  it("Newest first: runs that started at the same time are listed by identifier descending", async () => {
    for (let index = 0; index < 5; index += 1) {
      await repository().record(entry());
    }

    const ids = (await repository().list(10)).map((run) => run.id);

    expect(ids).toHaveLength(5);
    expect(ids).toEqual([...ids].sort().reverse());
  });

  it("Limit applies: only the newest runs are returned", async () => {
    for (const time of ["10:00", "10:05", "10:02"]) {
      await repository().record(
        entry({ startedAt: new Date(`2026-12-08T${time}:00.000Z`) }),
      );
    }

    const listed = await repository().list(2);

    expect(listed.map((run) => run.startedAt.toISOString())).toEqual([
      "2026-12-08T10:05:00.000Z",
      "2026-12-08T10:02:00.000Z",
    ]);
  });

  it("A run entry holds no document content: the table has only the specified columns", async () => {
    const columns = await testDatabase.database.$queryRaw<
      { column_name: string }[]
    >`SELECT column_name::text FROM information_schema.columns WHERE table_name = 'agent_runs'`;

    expect(columns.map((column) => column.column_name).sort()).toEqual([
      "document_sha256",
      "document_type",
      "duration_ms",
      "estimated_cost_microcents",
      "id",
      "input_tokens",
      "output_tokens",
      "result",
      "started_at",
      "steps",
      "tools_called",
      "tools_refused",
    ]);
  });
});

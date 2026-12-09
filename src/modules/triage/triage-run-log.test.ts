import { createHash } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { AgentRunEntry } from "./triage.agent-runs.repository.js";
import {
  DocumentRejectedError,
  ProviderFailedError,
  type AgentModelClient,
  type ModelResponse,
  type TokenUsage,
  type ToolUseBlock,
} from "./triage.agent.js";
import { createAnthropicModelClient } from "./triage.anthropic-client.js";
import type { TokenPrices } from "./triage-run-log.js";
import { createTriageService } from "./triage.service.js";
import {
  createTriageTools,
  type TriageReadRepository,
} from "./triage.tools.js";
import type {
  CustomerLookup,
  CustomerRecord,
} from "./triage-customer-decision.js";

const validPdf = Buffer.from("%PDF-1.4 fake document bytes");
const validPdfSha256 = createHash("sha256").update(validPdf).digest("hex");
const requester = { id: "user-1", role: "MANAGER" } as const;
const prices: TokenPrices = {
  inputCentsPerMillionTokens: 300,
  outputCentsPerMillionTokens: 1_500,
};
const startOfRun = Date.parse("2026-12-08T13:00:00.000Z");

const alfa: CustomerRecord = {
  id: "cus-1",
  erpId: "C0001",
  name: "Mercado Alfa",
  cnpj: "12345678000195",
};

// ---- the simulated model ----

function tokens(inputTokens: number, outputTokens: number): TokenUsage {
  return { inputTokens, outputTokens };
}

function reply(
  content: ModelResponse["content"],
  usage?: TokenUsage,
): ModelResponse {
  return usage === undefined ? { content } : { content, usage };
}

function answer(
  overrides: Record<string, unknown> = {},
  usage?: TokenUsage,
): ModelResponse {
  const text = JSON.stringify({
    classification: "order",
    reason: "The document is a purchase order.",
    cnpjs: ["12.345.678/0001-95"],
    customerName: null,
    notes: [],
    order: { lines: [] },
    ...overrides,
  });
  return reply([{ type: "text", text }], usage);
}

// A contract answer must carry what it read (S3-04); the values are not checked here.
const contractReading = {
  number: "CF-2025-019",
  customerName: "Mercado Alfa",
  customerCnpj: "12.345.678/0001-95",
  signingDate: null,
  start: null,
  end: null,
  term: null,
  noticePeriod: null,
  paymentTerms: null,
  minMonthlyVolume: null,
  renewal: null,
  statesAutomaticRenewal: false,
  amendments: [],
};

function invalid(usage?: TokenUsage): ModelResponse {
  return reply([{ type: "text", text: "not json" }], usage);
}

function call(name: string, input: unknown = {}): ToolUseBlock {
  return { type: "tool_use", id: `call-${name}`, name, input };
}

const searchProducts = call("list_products", { search: "rice" });

// "hang" is a call that only ends when the deadline aborts it.
type Step = ModelResponse | Error | "hang";

function scripted(...steps: Step[]): AgentModelClient {
  let next = 0;
  return {
    createMessage(request) {
      const step = steps[next];
      next += 1;
      if (step === undefined) {
        return Promise.reject(new Error("Unexpected extra model call."));
      }
      if (step === "hang") {
        return new Promise((_resolve, reject) => {
          request.signal.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        });
      }
      return step instanceof Error
        ? Promise.reject(step)
        : Promise.resolve(step);
    },
  };
}

// ---- the service with in-memory ports ----

function fakeRepository() {
  return {
    findCustomers: vi.fn(() => Promise.resolve([])),
    listReceivables: vi.fn(() => Promise.resolve([])),
    listProducts: vi.fn(() => Promise.resolve([])),
    listContracts: vi.fn(() => Promise.resolve([])),
    listCatalog: vi.fn(() => Promise.resolve([])),
    readCustomerChecks: vi.fn(() => Promise.resolve([])),
  } satisfies TriageReadRepository;
}

function directory(customers: CustomerRecord[]): CustomerLookup {
  return {
    findByCnpjs: (cnpjs) =>
      Promise.resolve(customers.filter((item) => cnpjs.includes(item.cnpj))),
    findNameCandidates: () => Promise.resolve(customers),
  };
}

function setup(
  options: {
    model?: AgentModelClient | null;
    prices?: TokenPrices;
    customers?: CustomerRecord[];
    repository?: ReturnType<typeof fakeRepository>;
    saveError?: Error;
    saveHangs?: boolean;
    timeoutMs?: number;
    now?: () => number;
  } = {},
) {
  const runs: AgentRunEntry[] = [];
  const record = vi.fn((entry: AgentRunEntry) => {
    if (options.saveHangs === true) {
      return new Promise<void>(() => undefined);
    }
    if (options.saveError !== undefined) {
      return Promise.reject(options.saveError);
    }
    runs.push(entry);
    return Promise.resolve();
  });
  const recordUnread = vi.fn(() => Promise.resolve());
  const logger = { info: vi.fn(), warn: vi.fn() };
  const service = createTriageService({
    model: options.model === undefined ? scripted(answer()) : options.model,
    tools: createTriageTools(options.repository ?? fakeRepository()),
    orderReads: options.repository ?? fakeRepository(),
    customers: directory(options.customers ?? [alfa]),
    unreadDocuments: { record: recordUnread },
    logger,
    agentRuns: { record },
    ...(options.prices === undefined ? {} : { prices: options.prices }),
    ...(options.timeoutMs === undefined
      ? {}
      : { timeoutMs: options.timeoutMs }),
    ...(options.now === undefined ? {} : { clockMs: options.now }),
  });
  const submit = (content: Buffer = validPdf) =>
    service.triage({ content, declaredMimeType: "application/pdf" }, requester);
  return { submit, runs, record, recordUnread, logger };
}

// ---- tests ----

describe("every run of the triage agent is recorded", () => {
  it("Successful run is recorded", async () => {
    const { submit, runs } = setup();

    await submit();

    expect(runs).toMatchObject([{ result: "success" }]);
  });

  it("PDF rejected by the model provider is recorded, in addition to the file not read", async () => {
    const { submit, runs, recordUnread } = setup({
      model: scripted(new DocumentRejectedError()),
    });

    await expect(submit()).rejects.toMatchObject({ status: 422 });

    expect(recordUnread).toHaveBeenCalledTimes(1);
    expect(runs).toMatchObject([
      { result: "unreadable_pdf", documentType: null },
    ]);
  });

  it("Run that reaches the time limit is recorded with the tokens received before it", async () => {
    const { submit, runs } = setup({
      model: scripted(reply([searchProducts], tokens(1_000, 100)), "hang"),
      timeoutMs: 20,
    });

    await expect(submit()).rejects.toMatchObject({ status: 504 });

    expect(runs).toMatchObject([
      {
        result: "timeout",
        documentType: null,
        toolsCalled: ["list_products"],
        inputTokens: 1_000,
        outputTokens: 100,
      },
    ]);
  });

  it("Two invalid answers in a row are recorded", async () => {
    const { submit, runs } = setup({
      model: scripted(invalid(tokens(100, 10)), invalid(tokens(200, 20))),
    });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([
      {
        result: "invalid_answer",
        documentType: null,
        inputTokens: 300,
        outputTokens: 30,
      },
    ]);
  });

  it("Exhausted turns are recorded", async () => {
    const turn = reply([searchProducts], tokens(10, 1));
    const { submit, runs } = setup({
      model: scripted(turn, turn, turn, turn, turn, turn),
    });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([
      {
        result: "turns_exhausted",
        documentType: null,
        toolsCalled: Array.from({ length: 6 }, () => "list_products"),
        inputTokens: 60,
        outputTokens: 6,
      },
    ]);
  });

  it.each([
    ["a server error", 500],
    ["a rate limit", 429],
    ["an authentication error", 401],
  ])("Provider failure is recorded: %s", async (_label, status) => {
    const failure = Object.assign(new Error("provider text"), { status });
    const model = createAnthropicModelClient({
      sdk: { messages: { create: () => Promise.reject(failure) } },
      model: "test-model",
    });
    const { submit, runs } = setup({ model });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([
      { result: "provider_error", documentType: null },
    ]);
  });

  it("Internal failure is recorded: a database read made by a tool fails", async () => {
    const repository = fakeRepository();
    repository.findCustomers.mockRejectedValue(new Error("database down"));
    const { submit, runs } = setup({
      repository,
      model: scripted(reply([call("find_customer", { name: "Alfa" })])),
    });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([
      {
        result: "internal_error",
        documentType: null,
        toolsCalled: ["find_customer"],
      },
    ]);
  });

  it("Internal failure is recorded: the result does not match the schema, and a failed run has no document type", async () => {
    const broken = { ...alfa, name: 123 } as unknown as CustomerRecord;
    const { submit, runs } = setup({ customers: [broken] });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([
      { result: "internal_error", documentType: null },
    ]);
  });

  it("Requests that never reach the agent are not recorded: not a PDF", async () => {
    const { submit, record } = setup();

    await expect(submit(Buffer.from("plain text"))).rejects.toMatchObject({
      status: 422,
    });

    expect(record).not.toHaveBeenCalled();
  });

  it("Requests that never reach the agent are not recorded: no model configured", async () => {
    const { submit, record } = setup({ model: null });

    await expect(submit()).rejects.toMatchObject({ status: 503 });

    expect(record).not.toHaveBeenCalled();
  });
});

describe("content of a run entry", () => {
  it("Run entry of a classified document holds exactly the specified fields", async () => {
    const { submit, runs } = setup({
      model: scripted(
        answer(
          { classification: "contract", contract: contractReading },
          tokens(3_700, 450),
        ),
      ),
      prices,
      now: () => startOfRun,
    });

    await submit();

    expect(runs).toEqual([
      {
        startedAt: new Date(startOfRun),
        documentType: "contract",
        result: "success",
        toolsCalled: [],
        toolsRefused: [],
        durationMs: 0,
        steps: 1,
        documentSha256: validPdfSha256,
        inputTokens: 3_700,
        outputTokens: 450,
        estimatedCostMicrocents: 1_785_000,
      },
    ]);
  });

  it("Steps count every model call that answered", async () => {
    const { submit, runs } = setup({
      model: scripted(
        reply([searchProducts]),
        reply([searchProducts]),
        answer(),
      ),
    });

    await submit();

    expect(runs).toMatchObject([{ steps: 3 }]);
  });

  it("A failed run still identifies the document by its SHA-256, never by its content", async () => {
    const { submit, runs } = setup({ model: scripted(invalid(), invalid()) });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([
      { result: "invalid_answer", steps: 2, documentSha256: validPdfSha256 },
    ]);
  });

  it("Duration is recorded from the server clock", async () => {
    let time = startOfRun;
    const model: AgentModelClient = {
      createMessage() {
        time += 1_250;
        return Promise.resolve(answer());
      },
    };
    const { submit, runs } = setup({ model, now: () => time });

    await submit();

    expect(runs).toMatchObject([
      { startedAt: new Date(startOfRun), durationMs: 1_250 },
    ]);
  });
});

describe("tools called and tools refused are recorded", () => {
  it("Tools called in order, repeats included", async () => {
    const { submit, runs } = setup({
      model: scripted(
        reply([call("find_customer", { name: "Alfa" })]),
        reply([call("list_receivables", { customerId: "cus-1" })]),
        reply([call("find_customer", { name: "Alfa" })]),
        answer(),
      ),
    });

    await submit();

    expect(runs).toMatchObject([
      {
        toolsCalled: ["find_customer", "list_receivables", "find_customer"],
        toolsRefused: [],
      },
    ]);
  });

  it("Call with invalid arguments is a tool called", async () => {
    const { submit, runs } = setup({
      model: scripted(reply([call("list_contracts")]), answer()),
    });

    await submit();

    expect(runs).toMatchObject([
      { toolsCalled: ["list_contracts"], toolsRefused: [] },
    ]);
  });

  it("Tool outside the offered list is refused and recorded, in call order", async () => {
    const { submit, runs } = setup({
      model: scripted(
        reply([
          call("delete_customer"),
          call("find_customer", { name: "Alfa" }),
          call("drop_all"),
        ]),
        answer(),
      ),
    });

    await submit();

    expect(runs).toMatchObject([
      {
        result: "success",
        toolsCalled: ["find_customer"],
        toolsRefused: ["delete_customer", "drop_all"],
      },
    ]);
  });

  it.each([
    ["plain letters", "a".repeat(200)],
    // Cutting by UTF-16 units would split the 32nd emoji in half.
    ["characters outside the basic plane", `x${"😀".repeat(100)}`],
  ])("Long refused name is cut to 64 characters (%s)", async (_label, name) => {
    const { submit, runs } = setup({
      model: scripted(reply([call(name)]), answer()),
    });

    await submit();

    expect(runs).toMatchObject([
      { toolsRefused: [Array.from(name).slice(0, 64).join("")] },
    ]);
  });

  it("Run without tool calls", async () => {
    const { submit, runs } = setup();

    await submit();

    expect(runs).toMatchObject([{ toolsCalled: [], toolsRefused: [] }]);
  });
});

describe("tokens are summed across the run", () => {
  it("Tokens of several calls are summed", async () => {
    const { submit, runs } = setup({
      model: scripted(
        reply([searchProducts], tokens(1_000, 100)),
        reply([searchProducts], tokens(1_200, 50)),
        answer({}, tokens(1_500, 300)),
      ),
    });

    await submit();

    expect(runs).toMatchObject([{ inputTokens: 3_700, outputTokens: 450 }]);
  });

  it("Failed call adds no tokens", async () => {
    const { submit, runs } = setup({
      model: scripted(
        reply([searchProducts], tokens(1_000, 100)),
        new ProviderFailedError(),
      ),
    });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([
      { result: "provider_error", inputTokens: 1_000, outputTokens: 100 },
    ]);
  });

  it("Answer without a token count", async () => {
    const { submit, runs } = setup({ model: scripted(answer()) });

    await expect(submit()).resolves.toMatchObject({ classification: "order" });

    expect(runs).toMatchObject([{ inputTokens: 0, outputTokens: 0 }]);
  });
});

describe("estimated cost from configured prices", () => {
  it("Cost with configured prices", async () => {
    const { submit, runs } = setup({
      model: scripted(answer({}, tokens(3_700, 450))),
      prices,
    });

    await submit();

    expect(runs).toMatchObject([{ estimatedCostMicrocents: 1_785_000 }]);
  });

  it.each([
    ["no output price", { inputCentsPerMillionTokens: 300 }],
    ["no input price", { outputCentsPerMillionTokens: 1_500 }],
    ["no price at all", undefined],
  ])("Prices not configured: %s", async (_label, configured) => {
    const { submit, runs } = setup({
      model: scripted(answer({}, tokens(3_700, 450))),
      ...(configured === undefined ? {} : { prices: configured }),
    });

    await submit();

    expect(runs).toMatchObject([
      {
        inputTokens: 3_700,
        outputTokens: 450,
        estimatedCostMicrocents: null,
      },
    ]);
  });

  it("Price of zero", async () => {
    const { submit, runs } = setup({
      model: scripted(answer({}, tokens(3_700, 450))),
      prices: {
        inputCentsPerMillionTokens: 0,
        outputCentsPerMillionTokens: 0,
      },
    });

    await submit();

    expect(runs).toMatchObject([{ estimatedCostMicrocents: 0 }]);
  });

  it("Cost with configured prices: a failed run costs the tokens it used", async () => {
    const { submit, runs } = setup({
      model: scripted(
        reply([searchProducts], tokens(1_000, 100)),
        new ProviderFailedError(),
      ),
      prices,
    });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([{ estimatedCostMicrocents: 450_000 }]);
  });

  it("Cost with configured prices: a run that failed before any answer costs 0", async () => {
    const { submit, runs } = setup({
      model: scripted(new ProviderFailedError()),
      prices,
    });

    await expect(submit()).rejects.toMatchObject({ status: 502 });

    expect(runs).toMatchObject([{ estimatedCostMicrocents: 0 }]);
  });
});

describe("a run entry holds no document content", () => {
  it("Document content never reaches the run entry", async () => {
    const text = "SENTINEL-DOCUMENT-TEXT";
    const customerName = "SENTINEL CUSTOMER LTDA";
    const { submit, runs, logger } = setup({
      customers: [{ ...alfa, name: customerName }],
      model: scripted(
        reply([
          call("find_customer", {
            cnpj: "12.345.678/0001-95",
            name: customerName,
          }),
          call("export_document", { content: text }),
        ]),
        answer({ reason: text, notes: [text], customerName }),
      ),
    });

    await submit(Buffer.from(`%PDF-1.4 ${text}`));

    expect(runs).toHaveLength(1);
    const stored = JSON.stringify(runs);
    const logged = JSON.stringify([
      logger.info.mock.calls,
      logger.warn.mock.calls,
    ]);
    for (const secret of [
      text,
      Buffer.from(`%PDF-1.4 ${text}`).toString("base64"),
      customerName,
      "12.345.678/0001-95",
      alfa.cnpj,
      requester.id,
    ]) {
      expect(stored).not.toContain(secret);
      expect(logged).not.toContain(secret);
    }
  });

  it("Refused tool name stays out of the logs", async () => {
    const name = "export_sentinel_9f3a";
    const { submit, runs, logger } = setup({
      model: scripted(reply([call(name)]), answer()),
    });

    await submit();

    expect(
      JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls]),
    ).not.toContain(name);
    expect(logger.info.mock.calls).toEqual([
      [expect.objectContaining({ tools: ["unknown"] }), expect.any(String)],
    ]);
    expect(runs).toMatchObject([{ toolsRefused: [name] }]);
  });
});

describe("failing to record a run never changes the triage answer", () => {
  const saveError = new Error("SENTINEL-DATABASE-MESSAGE");

  function outcomeOf(pending: Promise<unknown>) {
    return pending.then(
      (body) => ({ body }),
      (error: unknown) => {
        const problem = error as { status: number; message: string };
        return { status: problem.status, detail: problem.message };
      },
    );
  }

  it("Successful triage while the record cannot be saved", async () => {
    const script = () =>
      scripted(reply([call("export_sentinel_9f3a")]), answer());
    const healthy = setup({ model: script() });
    const broken = setup({ model: script(), saveError });

    const expected = await outcomeOf(healthy.submit());
    const actual = await outcomeOf(broken.submit());

    expect(actual).toEqual(expected);
    expect(broken.record).toHaveBeenCalledTimes(1);
    expect(broken.logger.warn.mock.calls).toEqual([
      [{ status: 200 }, expect.any(String)],
    ]);
    const warned = JSON.stringify(broken.logger.warn.mock.calls);
    expect(warned).not.toContain("SENTINEL");
    expect(warned).not.toContain("sentinel");
  });

  it.each([
    [502, () => scripted(invalid(), invalid()), undefined],
    [422, () => scripted(new DocumentRejectedError()), undefined],
    [504, () => scripted("hang"), 20],
  ])(
    "Failed triage while the record cannot be saved (%s)",
    async (status, script, timeoutMs) => {
      const options = timeoutMs === undefined ? {} : { timeoutMs };
      const healthy = setup({ ...options, model: script() });
      const broken = setup({ ...options, model: script(), saveError });

      const expected = await outcomeOf(healthy.submit());
      const actual = await outcomeOf(broken.submit());

      expect(actual).toEqual(expected);
      expect(actual).toMatchObject({ status });
      expect(broken.record).toHaveBeenCalledTimes(1);
      expect(broken.logger.warn.mock.calls).toEqual([
        [{ status }, expect.any(String)],
      ]);
      expect(JSON.stringify(broken.logger.warn.mock.calls)).not.toContain(
        "SENTINEL",
      );
    },
  );
});

describe("a save that does not finish", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function watch(pending: Promise<unknown>) {
    const state: { settled: boolean; outcome?: unknown } = { settled: false };
    pending.then(
      (body) => {
        state.settled = true;
        state.outcome = { body };
      },
      (error: unknown) => {
        const problem = error as { status: number };
        state.settled = true;
        state.outcome = { status: problem.status };
      },
    );
    return state;
  }

  // A model whose valid answer takes a while.
  function answeringAfter(ms: number): AgentModelClient {
    return {
      createMessage: () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve(answer());
          }, ms);
        }),
    };
  }

  it("Save that does not finish: after 2 seconds the same 200 is answered with one warning", async () => {
    const expected = await setup().submit();
    vi.useFakeTimers();
    const { submit, logger } = setup({ saveHangs: true });

    const state = watch(submit());
    await vi.advanceTimersByTimeAsync(1_999);
    expect(state.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(state).toEqual({ settled: true, outcome: { body: expected } });
    expect(logger.warn.mock.calls).toEqual([
      [{ status: 200 }, expect.any(String)],
    ]);
  });

  it("Save that does not finish: a failed triage keeps its status", async () => {
    vi.useFakeTimers();
    const { submit, logger } = setup({
      model: scripted(invalid(), invalid()),
      saveHangs: true,
    });

    const state = watch(submit());
    await vi.advanceTimersByTimeAsync(2_000);

    expect(state).toEqual({ settled: true, outcome: { status: 502 } });
    expect(logger.warn.mock.calls).toEqual([
      [{ status: 502 }, expect.any(String)],
    ]);
  });

  it("Save that does not finish at the time limit: the 504 does not wait, and the warning comes 2 seconds later", async () => {
    vi.useFakeTimers();
    const { submit, logger, record } = setup({
      model: scripted("hang"),
      saveHangs: true,
    });

    const state = watch(submit());
    // The fake clock runs a zero-length wait 1 ms later.
    await vi.advanceTimersByTimeAsync(60_001);

    expect(state).toEqual({ settled: true, outcome: { status: 504 } });
    expect(record).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(logger.warn.mock.calls).toEqual([
      [{ status: 504 }, expect.any(String)],
    ]);
  });

  it("Save that does not finish close to the time limit: the response is sent at 60 seconds", async () => {
    vi.useFakeTimers();
    const { submit, logger } = setup({
      model: answeringAfter(59_500),
      saveHangs: true,
    });

    const state = watch(submit());
    await vi.advanceTimersByTimeAsync(59_999);
    expect(state.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(state.settled).toBe(true);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(logger.warn.mock.calls).toEqual([
      [{ status: 200 }, expect.any(String)],
    ]);
  });

  it("A save that works logs no warning, even for a run that ends at the time limit", async () => {
    vi.useFakeTimers();
    const { submit, logger, runs } = setup({ model: scripted("hang") });

    const state = watch(submit());
    await vi.advanceTimersByTimeAsync(62_000);

    expect(state.settled).toBe(true);
    expect(runs).toMatchObject([{ result: "timeout" }]);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

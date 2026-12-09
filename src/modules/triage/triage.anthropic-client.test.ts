import { describe, expect, it, vi } from "vitest";

import { DocumentRejectedError, type ModelRequest } from "./triage.agent.js";
import { createAnthropicModelClient } from "./triage.anthropic-client.js";

// A simulated SDK: it only records what it receives and answers what it is told.
function simulatedSdk(
  outcome: { content: unknown[] } | Error = { content: [] },
) {
  const create = vi.fn(() =>
    outcome instanceof Error
      ? Promise.reject(outcome)
      : Promise.resolve(outcome),
  );
  return { sdk: { messages: { create } }, create };
}

function providerError(status: number | undefined, message: string): Error {
  return Object.assign(new Error(message), { status });
}

function request(signal = new AbortController().signal): ModelRequest {
  return {
    system: "SYSTEM TEXT",
    messages: [
      {
        role: "user",
        content: [
          { type: "document", mediaType: "application/pdf", data: "JVBERg==" },
          { type: "text", text: "Triage the attached document." },
        ],
      },
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "find_customer",
            input: { name: "Alfa" },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            toolUseId: "t1",
            content: "[]",
            isError: false,
          },
        ],
      },
    ],
    tools: [
      {
        name: "find_customer",
        description: "Find customers.",
        inputSchema: { type: "object" },
      },
    ],
    signal,
  };
}

describe("request translation", () => {
  it("sends the model, the system text, the messages, and the tools in the provider format", async () => {
    const { sdk, create } = simulatedSdk();

    await createAnthropicModelClient({
      sdk,
      model: "test-model",
    }).createMessage(request());

    expect(create).toHaveBeenCalledTimes(1);
    const [params] = create.mock.calls[0] as unknown as [
      Record<string, unknown>,
    ];
    expect(params).toEqual({
      model: "test-model",
      max_tokens: expect.any(Number) as unknown,
      system: "SYSTEM TEXT",
      messages: [
        {
          role: "user",
          content: [
            {
              type: "document",
              source: {
                type: "base64",
                media_type: "application/pdf",
                data: "JVBERg==",
              },
            },
            { type: "text", text: "Triage the attached document." },
          ],
        },
        {
          role: "assistant",
          content: [
            {
              type: "tool_use",
              id: "t1",
              name: "find_customer",
              input: { name: "Alfa" },
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              tool_use_id: "t1",
              content: "[]",
              is_error: false,
            },
          ],
        },
      ],
      tools: [
        {
          name: "find_customer",
          description: "Find customers.",
          input_schema: { type: "object" },
        },
      ],
    });
  });

  it("asks for a positive whole number of output tokens", async () => {
    const { sdk, create } = simulatedSdk();

    await createAnthropicModelClient({ sdk, model: "m" }).createMessage(
      request(),
    );

    const [params] = create.mock.calls[0] as unknown as [
      { max_tokens: number },
    ];
    expect(Number.isInteger(params.max_tokens)).toBe(true);
    expect(params.max_tokens).toBeGreaterThan(0);
  });

  it("allows 8192 output tokens, enough for an order with many lines and excerpts", async () => {
    const { sdk, create } = simulatedSdk();

    await createAnthropicModelClient({ sdk, model: "m" }).createMessage(
      request(),
    );

    const [params] = create.mock.calls[0] as unknown as [
      { max_tokens: number },
    ];
    expect(params.max_tokens).toBe(8192);
  });

  it("passes the same abort signal through and turns automatic retries off", async () => {
    const { sdk, create } = simulatedSdk();
    const controller = new AbortController();

    await createAnthropicModelClient({ sdk, model: "m" }).createMessage(
      request(controller.signal),
    );

    const [, options] = create.mock.calls[0] as unknown as [
      unknown,
      { signal: AbortSignal; maxRetries: number },
    ];
    expect(options.signal).toBe(controller.signal);
    expect(options.maxRetries).toBe(0);
  });
});

describe("response translation", () => {
  it("keeps text and tool use blocks and ignores every other block", async () => {
    const { sdk } = simulatedSdk({
      content: [
        { type: "thinking", thinking: "private reasoning" },
        { type: "text", text: "hello" },
        {
          type: "tool_use",
          id: "t9",
          name: "list_products",
          input: { search: "x" },
        },
      ],
    });

    const response = await createAnthropicModelClient({
      sdk,
      model: "m",
    }).createMessage(request());

    expect(response).toEqual({
      content: [
        { type: "text", text: "hello" },
        {
          type: "tool_use",
          id: "t9",
          name: "list_products",
          input: { search: "x" },
        },
      ],
      usage: { inputTokens: 0, outputTokens: 0 },
    });
  });
});

describe("a response that breaks the expected shape is a provider failure", () => {
  async function failureOf(response: unknown): Promise<Error> {
    const create = vi.fn(() => Promise.resolve(response));
    const error: unknown = await createAnthropicModelClient({
      sdk: { messages: { create } } as never,
      model: "m",
    })
      .createMessage(request())
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    expect(error).toBeInstanceOf(Error);
    return error as Error;
  }

  it.each([
    ["no object at all", undefined],
    ["a response with no content list", {}],
    ["content that is not a list", { content: "text" }],
    [
      "a text block whose text is not text",
      { content: [{ type: "text", text: 42 }] },
    ],
    ["a text block with no text", { content: [{ type: "text" }] }],
    [
      "a tool use block with no id",
      { content: [{ type: "tool_use", name: "find_customer", input: {} }] },
    ],
    [
      "a tool use block whose name is not text",
      { content: [{ type: "tool_use", id: "t1", name: 7, input: {} }] },
    ],
    ["a block that is not an object", { content: [null] }],
    ["a block with no type", { content: [{ text: "hello" }] }],
  ])("rejects %s", async (_label, response) => {
    const error = await failureOf(response);

    expect(error).not.toBeInstanceOf(DocumentRejectedError);
  });

  it("does not repeat anything the provider sent in the thrown error", async () => {
    const error = await failureOf({
      content: [{ type: "text", text: 42, note: "SECRET-PROVIDER-TEXT" }],
    });

    for (const text of [
      error.message,
      String(error),
      JSON.stringify(error),
      error.stack ?? "",
    ]) {
      expect(text).not.toContain("SECRET");
    }
    expect(error.cause).toBeUndefined();
  });

  it("still ignores a block of another type, even with unknown fields", async () => {
    const { sdk } = simulatedSdk({
      content: [
        { type: "redacted_thinking", data: "x" },
        { type: "text", text: "ok" },
      ],
    });

    const response = await createAnthropicModelClient({
      sdk,
      model: "m",
    }).createMessage(request());

    expect(response).toEqual({
      content: [{ type: "text", text: "ok" }],
      usage: { inputTokens: 0, outputTokens: 0 },
    });
  });
});

describe("error classification", () => {
  it.each([
    [400, "The PDF specified was not valid."],
    [400, "The PDF specified is password protected."],
    [400, "messages.0.content.0.document: could not process pdf"],
  ])(
    "treats a %i error about an unreadable PDF as a document rejection",
    async (status, message) => {
      const { sdk } = simulatedSdk(providerError(status, message));

      await expect(
        createAnthropicModelClient({ sdk, model: "m" }).createMessage(
          request(),
        ),
      ).rejects.toBeInstanceOf(DocumentRejectedError);
    },
  );

  it.each([
    [400, "max_tokens: must be greater than 0"],
    [401, "invalid x-api-key"],
    [403, "forbidden"],
    [404, "model not found"],
    [413, "request too large"],
    [429, "rate limited"],
    [500, "internal error"],
    [529, "overloaded"],
    [undefined, "fetch failed"],
  ])(
    "treats a %s error (%s) as a generic provider failure",
    async (status, message) => {
      const { sdk } = simulatedSdk(providerError(status, message));

      const failure = createAnthropicModelClient({
        sdk,
        model: "m",
      }).createMessage(request());

      await expect(failure).rejects.toBeInstanceOf(Error);
      await expect(failure).rejects.not.toBeInstanceOf(DocumentRejectedError);
    },
  );
});

describe("nothing from the provider leaks through the thrown error", () => {
  it.each([
    [401, "invalid x-api-key sk-ant-SECRET-KEY-123 for org SECRET-ORG"],
    [500, "upstream failure SECRET-PROVIDER-TEXT"],
    [400, "The PDF specified was not valid. SECRET-PROVIDER-TEXT"],
  ])("hides the message of a %i error", async (status, message) => {
    const { sdk } = simulatedSdk(providerError(status, message));

    const error: unknown = await createAnthropicModelClient({
      sdk,
      model: "m",
    })
      .createMessage(request())
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );

    expect(error).toBeInstanceOf(Error);
    const failure = error as Error;
    for (const text of [
      failure.message,
      String(failure),
      JSON.stringify(failure),
      failure.stack ?? "",
    ]) {
      expect(text).not.toContain("SECRET");
      expect(text).not.toContain("sk-ant");
    }
    expect(failure.cause).toBeUndefined();
  });
});

describe("token count of each answer", () => {
  // The provider response is given as unknown data, as it arrives at runtime.
  function clientAnswering(...providerResponses: unknown[]) {
    const create = vi.fn(() => Promise.resolve(providerResponses.shift()));
    return createAnthropicModelClient({
      sdk: { messages: { create } } as never,
      model: "m",
    });
  }

  const validAnswer = [{ type: "text", text: "ok" }];

  it("Tokens of several calls are summed: reports the input and output tokens of each answer", async () => {
    const counts = [
      [1_000, 100],
      [1_200, 50],
      [1_500, 300],
    ];
    const client = clientAnswering(
      ...counts.map(([input, output]) => ({
        content: validAnswer,
        usage: { input_tokens: input, output_tokens: output },
      })),
    );

    for (const [inputTokens, outputTokens] of counts) {
      await expect(client.createMessage(request())).resolves.toMatchObject({
        usage: { inputTokens, outputTokens },
      });
    }
  });

  it.each([
    ["no usage at all", undefined],
    ["a null usage", null],
    ["counts that are text", { input_tokens: "10", output_tokens: "5" }],
    ["negative counts", { input_tokens: -1, output_tokens: -1 }],
    ["fractional counts", { input_tokens: 1.5, output_tokens: 2.5 }],
    ["only one of the two counts", { input_tokens: 10 }],
  ])(
    "Answer without a token count: counts zero and keeps the answer (%s)",
    async (_label, usage) => {
      const client = clientAnswering({ content: validAnswer, usage });

      await expect(client.createMessage(request())).resolves.toMatchObject({
        content: validAnswer,
        usage: { inputTokens: 0, outputTokens: 0 },
      });
    },
  );
});

describe("a provider failure has its own type", () => {
  const typedFailure = {
    name: "ProviderFailedError",
    message: "The model provider failed.",
  };

  it.each([
    ["a server error", providerError(500, "SECRET-PROVIDER-TEXT")],
    ["a rate limit", providerError(429, "SECRET-PROVIDER-TEXT")],
    ["an authentication error", providerError(401, "SECRET-PROVIDER-TEXT")],
    [
      "an unreachable network",
      providerError(undefined, "SECRET-PROVIDER-TEXT"),
    ],
  ])(
    "Provider failure is recorded: %s is thrown as a ProviderFailedError without the provider message",
    async (_label, failure) => {
      const { sdk } = simulatedSdk(failure);

      await expect(
        createAnthropicModelClient({ sdk, model: "m" }).createMessage(
          request(),
        ),
      ).rejects.toMatchObject(typedFailure);
    },
  );

  it("Provider failure is recorded: a response of an unexpected shape is a ProviderFailedError too", async () => {
    const create = vi.fn(() => Promise.resolve({ content: "text" }));

    await expect(
      createAnthropicModelClient({
        sdk: { messages: { create } } as never,
        model: "m",
      }).createMessage(request()),
    ).rejects.toMatchObject(typedFailure);
  });
});

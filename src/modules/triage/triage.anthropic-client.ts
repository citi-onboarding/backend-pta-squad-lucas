import { z } from "zod";

import {
  DocumentRejectedError,
  type AgentModelClient,
  type ContentBlock,
  type ModelMessage,
  type ModelResponse,
} from "./triage.agent.js";
import type { ToolDefinition } from "./triage.tools.js";

// Enough room for the JSON answer. The answer is small; tools use few tokens.
const MAX_OUTPUT_TOKENS = 4096;

// The few parts of the provider SDK that this adapter uses. The real SDK client
// has this shape, and tests give a simulated one: no network, no API key.
export interface AnthropicSdk {
  messages: {
    create(
      params: ProviderRequest,
      options: { signal: AbortSignal; maxRetries: number },
    ): Promise<{ content: unknown[] }>;
  };
}

export interface ProviderRequest {
  model: string;
  max_tokens: number;
  system: string;
  messages: { role: "user" | "assistant"; content: ProviderBlock[] }[];
  tools: { name: string; description: string; input_schema: object }[];
}

type ProviderBlock =
  | { type: "text"; text: string }
  | {
      type: "document";
      source: { type: "base64"; media_type: "application/pdf"; data: string };
    }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | {
      type: "tool_result";
      tool_use_id: string;
      content: string;
      is_error: boolean;
    };

function toProviderBlock(block: ContentBlock): ProviderBlock {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text };
    case "document":
      return {
        type: "document",
        source: {
          type: "base64",
          media_type: block.mediaType,
          data: block.data,
        },
      };
    case "tool_use":
      return {
        type: "tool_use",
        id: block.id,
        name: block.name,
        input: block.input,
      };
    case "tool_result":
      return {
        type: "tool_result",
        tool_use_id: block.toolUseId,
        content: block.content,
        is_error: block.isError,
      };
  }
}

function toProviderMessage(
  message: ModelMessage,
): ProviderRequest["messages"][number] {
  return { role: message.role, content: message.content.map(toProviderBlock) };
}

function toProviderTool(
  tool: ToolDefinition,
): ProviderRequest["tools"][number] {
  return {
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema,
  };
}

// What the provider must send back. Only what this adapter reads is checked;
// extra fields are allowed. A block of another type is ignored, but a block of
// a type that is read has to be complete.
const responseSchema = z.object({ content: z.array(z.unknown()) });
const blockTypeSchema = z.object({ type: z.string() });
const textBlockSchema = z.object({ type: z.literal("text"), text: z.string() });
const toolUseBlockSchema = z.object({
  type: z.literal("tool_use"),
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
});

// Nothing the provider sent is repeated in the error: the message is fixed.
function unexpectedResponse(): Error {
  return new Error("The model provider returned an unexpected response.");
}

function toModelResponse(response: unknown): ModelResponse {
  const envelope = responseSchema.safeParse(response);
  if (!envelope.success) {
    throw unexpectedResponse();
  }
  const blocks: ModelResponse["content"] = [];
  for (const block of envelope.data.content) {
    const header = blockTypeSchema.safeParse(block);
    if (!header.success) {
      throw unexpectedResponse();
    }
    if (header.data.type === "text") {
      const text = textBlockSchema.safeParse(block);
      if (!text.success) {
        throw unexpectedResponse();
      }
      blocks.push({ type: "text", text: text.data.text });
    } else if (header.data.type === "tool_use") {
      const toolUse = toolUseBlockSchema.safeParse(block);
      if (!toolUse.success) {
        throw unexpectedResponse();
      }
      blocks.push(toolUse.data);
    }
  }
  return { content: blocks };
}

// The ONE place that decides what a provider failure means. It reads the
// status and, for a 400 only, whether the message talks about the PDF. Its
// output never carries the provider's message, the key, or the original error,
// so nothing the provider wrote can reach a log or a response.
function classifyProviderError(error: unknown): Error {
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? error.status
      : undefined;
  const message = error instanceof Error ? error.message : "";

  if (status === 400 && /pdf/i.test(message)) {
    return new DocumentRejectedError();
  }
  return new Error("The model provider failed.");
}

export function createAnthropicModelClient(options: {
  sdk: AnthropicSdk;
  model: string;
}): AgentModelClient {
  return {
    async createMessage(request) {
      try {
        const response = await options.sdk.messages.create(
          {
            model: options.model,
            max_tokens: MAX_OUTPUT_TOKENS,
            system: request.system,
            messages: request.messages.map(toProviderMessage),
            tools: request.tools.map(toProviderTool),
          },
          // The agent owns the deadline, so the SDK must not retry on its own.
          { signal: request.signal, maxRetries: 0 },
        );
        return toModelResponse(response);
      } catch (error) {
        throw classifyProviderError(error);
      }
    },
  };
}

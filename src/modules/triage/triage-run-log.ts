import type { Logger } from "pino";

import type {
  AgentRunEntry,
  AgentRunRecorder,
} from "./triage.agent-runs.repository.js";
import {
  DocumentRejectedError,
  ProviderFailedError,
  TriageAgentError,
  type TokenUsage,
} from "./triage.agent.js";

const MAX_REFUSED_TOOL_NAME_LENGTH = 64;
const SAVE_TIMEOUT_MS = 2_000;

// Cents per million tokens; undefined when not configured.
export interface TokenPrices {
  inputCentsPerMillionTokens?: number | undefined;
  outputCentsPerMillionTokens?: number | undefined;
}

export interface RunLogOptions {
  // Undefined when this environment keeps no run records.
  agentRuns: AgentRunRecorder | undefined;
  prices: TokenPrices | undefined;
  logger: Pick<Logger, "warn">;
  // Milliseconds.
  now: () => number;
  // The answer never waits for the save past this time since the run started.
  timeLimitMs: number;
  // SHA-256 of the PDF, hex. Nothing else of the document reaches the log.
  documentSha256: string;
}

export function runResultOf(error: unknown): AgentRunEntry["result"] {
  if (error instanceof DocumentRejectedError) {
    return "unreadable_pdf";
  }
  if (error instanceof ProviderFailedError) {
    return "provider_error";
  }
  if (error instanceof TriageAgentError) {
    return error.code === "deadline_exceeded" ? "timeout" : error.code;
  }
  return "internal_error";
}

// Whole numbers only: the cost is exact, in millionths of a cent.
function estimatedCost(
  usage: TokenUsage,
  prices: TokenPrices | undefined,
): number | null {
  const input = prices?.inputCentsPerMillionTokens;
  const output = prices?.outputCentsPerMillionTokens;
  if (input === undefined || output === undefined) {
    return null;
  }
  return Number(
    BigInt(usage.inputTokens) * BigInt(input) +
      BigInt(usage.outputTokens) * BigInt(output),
  );
}

// Resolves false when the work is still running after the wait. The work itself
// is not cancelled; its failure is passed on only while it is waited for.
async function finishesWithin(
  work: Promise<unknown>,
  waitMs: number,
): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(resolve, waitMs, false);
  });
  try {
    return await Promise.race([work.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

// Collects the facts of one run, from the moment it is called. Nothing read from
// the document is ever given to it.
export function startRunLog(options: RunLogOptions) {
  const startedAt = options.now();
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  let steps = 0;
  const toolsCalled: string[] = [];
  const toolsRefused: string[] = [];

  // Never rejects: a save that fails or takes too long only leaves a warning.
  async function save(
    status: number,
    result: AgentRunEntry["result"],
    endedAt: number,
    documentType: AgentRunEntry["documentType"],
  ): Promise<void> {
    if (options.agentRuns === undefined) {
      return;
    }
    try {
      const saving = options.agentRuns.record({
        startedAt: new Date(startedAt),
        documentType,
        result,
        toolsCalled: [...toolsCalled],
        toolsRefused: [...toolsRefused],
        durationMs: endedAt - startedAt,
        steps,
        documentSha256: options.documentSha256,
        ...usage,
        estimatedCostMicrocents: estimatedCost(usage, options.prices),
      });
      if (await finishesWithin(saving, SAVE_TIMEOUT_MS)) {
        return;
      }
    } catch {
      // The reason is not logged: it may carry the data being saved.
    }
    options.logger.warn({ status }, "The agent run record could not be saved");
  }

  return {
    addAnswer(answered: TokenUsage | undefined): void {
      steps += 1;
      usage.inputTokens += answered?.inputTokens ?? 0;
      usage.outputTokens += answered?.outputTokens ?? 0;
    },

    // A name that is not offered comes from the model: it is cut short here and
    // never logged.
    addToolCall(name: string, offered: boolean): void {
      if (offered) {
        toolsCalled.push(name);
        return;
      }
      toolsRefused.push(
        Array.from(name).slice(0, MAX_REFUSED_TOOL_NAME_LENGTH).join(""),
      );
    },

    // The answer waits for the save only while the time limit lasts, so a stuck
    // database cannot push it past that limit.
    async record(
      status: number,
      result: AgentRunEntry["result"],
      endedAt: number,
      documentType: AgentRunEntry["documentType"] = null,
    ): Promise<void> {
      const timeLeftMs = options.timeLimitMs - (options.now() - startedAt);
      await finishesWithin(
        save(status, result, endedAt, documentType),
        Math.max(0, timeLeftMs),
      );
    },
  };
}

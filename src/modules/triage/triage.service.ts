import { createHash } from "node:crypto";

import type { Logger } from "pino";

import { HttpProblem } from "../../shared/http/problem.js";
import type { RequestIdentity } from "../../shared/http/request-identity.js";
import {
  runResultOf,
  startRunLog,
  type TokenPrices,
} from "./triage-run-log.js";
import type { AgentRunRecorder } from "./triage.agent-runs.repository.js";
import {
  DEFAULT_TIMEOUT_MS,
  DocumentRejectedError,
  runTriageAgent,
  TriageAgentError,
  type AgentModelClient,
} from "./triage.agent.js";
import type { CustomerScope } from "./triage.repository.js";
import { triageResultSchema, type TriageResultBody } from "./triage.schemas.js";
import {
  safeToolName,
  type TriageReadRepository,
  type TriageTools,
} from "./triage.tools.js";
import type { CustomerLookup } from "./triage-customer-decision.js";
import type {
  UnreadDocumentEntry,
  UnreadDocumentRecorder,
} from "./triage.unread-documents.repository.js";

export type { UnreadDocumentEntry };

const PDF_SIGNATURE = "%PDF-";
const MAX_MIME_TYPE_LENGTH = 100;

const UNREADABLE_DETAIL = "The file could not be read.";
const NOT_COMPLETED_DETAIL = "The triage could not be completed. Try again.";

export interface UploadedDocument {
  content: Buffer;
  // Declared by the client: kept only as a cut text and never trusted.
  declaredMimeType: string;
}

export interface TriageServiceOptions {
  // Null when the provider is not configured in this environment.
  model: AgentModelClient | null;
  tools: TriageTools;
  customers: CustomerLookup;
  orderReads: Pick<TriageReadRepository, "listCatalog" | "readCustomerChecks">;
  // The clock of the order proposal; tests pin it.
  now?: () => Date;
  unreadDocuments: UnreadDocumentRecorder;
  logger: Pick<Logger, "info" | "warn">;
  timeoutMs?: number;
  agentRuns?: AgentRunRecorder;
  prices?: TokenPrices;
  // Clock of the run records, in milliseconds.
  clockMs?: () => number;
}

// Taken from the session, never from the request or the document.
export type TriageRequester = Pick<RequestIdentity, "id" | "role">;

export interface TriageService {
  triage(
    document: UploadedDocument,
    requester: TriageRequester,
  ): Promise<TriageResultBody>;
}

function isPdf(content: Buffer): boolean {
  return (
    content.subarray(0, PDF_SIGNATURE.length).toString("latin1") ===
    PDF_SIGNATURE
  );
}

export function createTriageService(
  options: TriageServiceOptions,
): TriageService {
  const { model, logger, clockMs = Date.now } = options;

  // Only the refused file's facts are kept. A failure to save must not change
  // the answer the person gets.
  async function recordUnread(
    reason: UnreadDocumentEntry["reason"],
    document: UploadedDocument,
    requestedById: string,
  ): Promise<void> {
    try {
      await options.unreadDocuments.record({
        reason,
        mimeType: document.declaredMimeType.slice(0, MAX_MIME_TYPE_LENGTH),
        sizeBytes: document.content.length,
        requestedById,
      });
    } catch {
      logger.warn({ status: 422 }, "The not-read record could not be saved");
    }
  }

  return {
    async triage(document, { id: requestedById }) {
      const startedAt = Date.now();
      let turns = 0;
      const tools: string[] = [];

      // Only status, duration, turns, and tool names are ever logged.
      function finish(status: number): void {
        logger.info(
          { status, durationMs: Date.now() - startedAt, turns, tools },
          "Document triage finished",
        );
      }

      function refuse(
        status: number,
        title: string,
        detail: string,
      ): HttpProblem {
        finish(status);
        return new HttpProblem(status, title, detail);
      }

      if (!isPdf(document.content)) {
        await recordUnread("not_a_pdf", document, requestedById);
        throw refuse(422, "Unprocessable Content", UNREADABLE_DETAIL);
      }

      if (model === null) {
        throw refuse(
          503,
          "Service Unavailable",
          "Triage is not available in this environment.",
        );
      }

      const runLog = startRunLog({
        agentRuns: options.agentRuns,
        prices: options.prices,
        logger,
        now: clockMs,
        timeLimitMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        documentSha256: createHash("sha256")
          .update(document.content)
          .digest("hex"),
      });

      try {
        const result = await runTriageAgent({
          pdf: document.content,
          model: {
            async createMessage(request) {
              turns += 1;
              const response = await model.createMessage(request);
              runLog.addAnswer(response.usage);
              return response;
            },
          },
          tools: {
            definitions: options.tools.definitions,
            run(name, input) {
              tools.push(safeToolName(options.tools, name));
              runLog.addToolCall(
                name,
                options.tools.definitions.some((tool) => tool.name === name),
              );
              return options.tools.run(name, input);
            },
          },
          customers: options.customers,
          orderReads: options.orderReads,
          now: options.now ?? (() => new Date()),
          ...(options.timeoutMs === undefined
            ? {}
            : { timeoutMs: options.timeoutMs }),
        });

        // The answer is checked against the published contract before it leaves.
        const body = triageResultSchema.safeParse(result);
        if (!body.success) {
          throw refuse(502, "Bad Gateway", NOT_COMPLETED_DETAIL);
        }
        const endedAt = clockMs();
        finish(200);
        await runLog.record(200, "success", endedAt, body.data.classification);
        return body.data;
      } catch (error) {
        const endedAt = clockMs();
        let problem: HttpProblem;
        if (error instanceof HttpProblem) {
          // The result broke the contract: already logged by refuse.
          problem = error;
        } else if (error instanceof DocumentRejectedError) {
          await recordUnread("unreadable_pdf", document, requestedById);
          problem = refuse(422, "Unprocessable Content", UNREADABLE_DETAIL);
        } else if (
          error instanceof TriageAgentError &&
          error.code === "deadline_exceeded"
        ) {
          problem = refuse(
            504,
            "Gateway Timeout",
            "Triage exceeded the 60-second limit. Try again.",
          );
        } else {
          // Provider, database, invalid-answer, and exhausted-turn failures all
          // look the same to the client; their messages are never passed on.
          problem = refuse(502, "Bad Gateway", NOT_COMPLETED_DETAIL);
        }
        await runLog.record(problem.status, runResultOf(error), endedAt);
        throw problem;
      }
    },
  };
}

type TriageReads = Pick<
  TriageServiceOptions,
  "tools" | "customers" | "orderReads"
>;

export type PortfolioTriageServiceOptions = Omit<
  TriageServiceOptions,
  keyof TriageReads
> & {
  readsFor: (scope: CustomerScope) => TriageReads;
};

// A manager reads every customer. Anyone else reads only their own portfolio
// (RN-08), so a role that should not be here sees nothing that is not theirs.
function customerScope({ id, role }: TriageRequester): CustomerScope {
  return role === "MANAGER" ? "all" : { sellerId: id };
}

// The reads are built again for every request, from who is asking.
export function createPortfolioTriageService(
  options: PortfolioTriageServiceOptions,
): TriageService {
  const { readsFor, ...shared } = options;

  return {
    triage: (document, requester) =>
      createTriageService({
        ...shared,
        ...readsFor(customerScope(requester)),
      }).triage(document, requester),
  };
}

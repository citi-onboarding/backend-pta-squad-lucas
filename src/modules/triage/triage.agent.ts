import { z } from "zod";

import {
  buildContractProposal,
  type ContractProposal,
} from "./triage-contract-proposal.js";
import { TRIAGE_SYSTEM_PROMPT } from "./triage.prompt.js";
import { contractReadingAnswerSchema } from "./triage.schemas.js";
import {
  safeToolName,
  type ToolDefinition,
  type TriageReadRepository,
  type TriageTools,
} from "./triage.tools.js";
import {
  buildOrderProposal,
  orderLineReadingSchema,
  type OrderProposal,
} from "./triage-order-draft.js";
import {
  decideCustomer,
  type CustomerDecision,
  type CustomerLookup,
} from "./triage-customer-decision.js";

const MAX_TURNS = 6;
export const DEFAULT_TIMEOUT_MS = 60_000;

export interface TextBlock {
  type: "text";
  text: string;
}

export interface DocumentBlock {
  type: "document";
  mediaType: "application/pdf";
  data: string;
}

export interface ToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: unknown;
}

export interface ToolResultBlock {
  type: "tool_result";
  toolUseId: string;
  content: string;
  isError: boolean;
}

export type ContentBlock =
  TextBlock | DocumentBlock | ToolUseBlock | ToolResultBlock;

export interface ModelMessage {
  role: "user" | "assistant";
  content: ContentBlock[];
}

export interface ModelRequest {
  system: string;
  messages: ModelMessage[];
  tools: ToolDefinition[];
  signal: AbortSignal;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ModelResponse {
  content: (TextBlock | ToolUseBlock)[];
  // Absent when a model client reports no count.
  usage?: TokenUsage;
}

// The only thing the agent knows about the model provider. It must honor the
// signal: when it aborts, the call has to stop.
export interface AgentModelClient {
  createMessage(request: ModelRequest): Promise<ModelResponse>;
}

export interface TriageStep {
  kind: "read" | "query" | "conclusion";
  description: string;
}

export interface TriageResult {
  classification: "order" | "contract" | "other";
  reason: string;
  customer: CustomerDecision;
  notes: string[];
  steps: TriageStep[];
  contractProposal: ContractProposal | null;
  orderProposal: OrderProposal | null;
}

// Thrown by a model client when the provider says the PDF itself cannot be read
// (corrupted, protected). It is not a provider outage, so it is not retried.
export class DocumentRejectedError extends Error {
  constructor() {
    super("The model provider rejected the document.");
    this.name = "DocumentRejectedError";
  }
}

// Thrown by a model client for any other failure of the provider. The message is
// fixed, so nothing the provider wrote travels with it.
export class ProviderFailedError extends Error {
  constructor() {
    super("The model provider failed.");
    this.name = "ProviderFailedError";
  }
}

export class TriageAgentError extends Error {
  constructor(
    public readonly code:
      "turns_exhausted" | "invalid_answer" | "deadline_exceeded",
  ) {
    super(code);
    this.name = "TriageAgentError";
  }
}

export interface TriageAgentParams {
  pdf: Buffer;
  model: AgentModelClient;
  tools: TriageTools;
  customers: CustomerLookup;
  // The reads that build the order proposal. Their data never goes to the model.
  orderReads: Pick<TriageReadRepository, "listCatalog" | "readCustomerChecks">;
  now: () => Date;
  timeoutMs?: number;
}

// What the model may answer. Unknown fields are dropped. The model only reports
// what the document says; it never states a customer decision.
const MAX_ORDER_LINES = 100;

// The order reading is checked apart, and only for an order: for any other
// classification the model's `order` is ignored, even when malformed. The
// contract reading is required for a contract (S3-04).
const baseAnswerSchema = z
  .object({
    classification: z.enum(["order", "contract", "other"]),
    reason: z.string().trim().min(1),
    cnpjs: z.array(z.string()),
    customerName: z.string().nullable(),
    notes: z.array(z.string()),
    contract: contractReadingAnswerSchema.nullish(),
    order: z.unknown().optional(),
  })
  .refine((answer) => answer.classification !== "contract" || answer.contract, {
    path: ["contract"],
    message: "Required for a contract.",
  });

const orderReadingSchema = z.object({
  lines: z.array(orderLineReadingSchema).max(MAX_ORDER_LINES),
});

interface FinalAnswer {
  classification: "order" | "contract" | "other";
  reason: string;
  cnpjs: string[];
  customerName: string | null;
  notes: string[];
  contract: z.infer<typeof contractReadingAnswerSchema> | null;
  order: z.infer<typeof orderReadingSchema> | null;
}

const ANSWER_SHAPE =
  "Reply with only one JSON object with the fields classification, reason, cnpjs, customerName, and notes, and, for a contract, the field contract, and for an order also order.lines.";

type ParsedAnswer =
  { ok: true; answer: FinalAnswer } | { ok: false; feedback: string };

// The feedback names what is wrong, never repeats what the model wrote.
function parseFinalAnswer(text: string): ParsedAnswer {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return {
      ok: false,
      feedback: `Your answer was not valid JSON. ${ANSWER_SHAPE}`,
    };
  }

  const base = baseAnswerSchema.safeParse(json);
  const order =
    base.success && base.data.classification === "order"
      ? orderReadingSchema.safeParse(base.data.order)
      : null;

  if (base.success && (order === null || order.success)) {
    const { classification, reason, cnpjs, customerName, notes, contract } =
      base.data;
    return {
      ok: true,
      answer: {
        classification,
        reason,
        cnpjs,
        customerName,
        notes,
        contract: contract ?? null,
        order: order?.data ?? null,
      },
    };
  }

  const paths = [
    ...(base.success ? [] : base.error.issues.map((issue) => issue.path)),
    ...(order === null || order.success
      ? []
      : order.error.issues.map((issue) => ["order", ...issue.path])),
  ];
  const fields = [
    ...new Set(paths.map((path) => path.join(".") || "the answer itself")),
  ].join(", ");
  return {
    ok: false,
    feedback: `Your answer is invalid in: ${fields}. ${ANSWER_SHAPE}`,
  };
}

const CLASSIFICATION_LABELS = {
  order: "pedido de compra",
  contract: "contrato",
  other: "outro tipo de documento",
} as const;

function customerConclusion(decision: CustomerDecision): string {
  switch (decision.outcome) {
    case "confirmed":
      return `Cliente confirmado pelo CNPJ: ${decision.match?.name ?? ""}.`;
    case "needs_choice":
      return `Uma pessoa deve escolher o cliente entre ${String(decision.options.length)} opção(ões).`;
    case "not_found":
      return "Nenhum cliente foi encontrado.";
  }
}

function orderConclusion(proposal: OrderProposal): string {
  const read = proposal.lines.length;
  const linked = proposal.lines.filter((line) => line.status === "linked");
  return `Pedido com ${String(read)} linha(s) lida(s): ${String(linked.length)} ligada(s) ao catálogo e ${String(read - linked.length)} para revisão.`;
}

// Builds the order proposal from the lines as written, the catalog, and the
// checks of the customers the decision points to, and adds its counts step.
async function proposeOrder(
  params: TriageAgentParams,
  order: FinalAnswer["order"],
  customer: CustomerDecision,
  steps: TriageStep[],
  signal: AbortSignal,
): Promise<OrderProposal> {
  const customerIds =
    customer.match === null
      ? customer.options.map((option) => option.id)
      : [customer.match.id];
  const [catalog, customerChecks] = await untilAborted(
    Promise.all([
      params.orderReads.listCatalog(),
      params.orderReads.readCustomerChecks(customerIds),
    ]),
    signal,
  );
  const proposal = buildOrderProposal(
    { lines: order?.lines ?? [] },
    catalog,
    customerChecks,
    params.now(),
  );
  steps.push({ kind: "conclusion", description: orderConclusion(proposal) });
  return proposal;
}

// Stops waiting for work that does not honor the deadline (a stuck tool or
// lookup). The work itself may go on, but the triage no longer waits for it.
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason as Error);
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    work
      .finally(() => {
        signal.removeEventListener("abort", onAbort);
      })
      .then(resolve, reject);
  });
}

// Runs the calls one by one, in order. Each call adds one query step and one
// result for the model; an invalid request is reported to the model, not thrown.
async function executeToolCalls(
  tools: TriageTools,
  calls: ToolUseBlock[],
  steps: TriageStep[],
  signal: AbortSignal,
): Promise<ContentBlock[]> {
  const results: ContentBlock[] = [];
  for (const call of calls) {
    const result = await untilAborted(tools.run(call.name, call.input), signal);
    const shownName = safeToolName(tools, call.name);
    steps.push({
      kind: "query",
      description: result.ok
        ? `Consulta à ferramenta ${shownName}.`
        : `Consulta à ferramenta ${shownName}: pedido inválido, recusado.`,
    });
    results.push({
      type: "tool_result",
      toolUseId: call.id,
      content: result.ok ? JSON.stringify(result.records) : result.error,
      isError: !result.ok,
    });
  }
  return results;
}

// Only a contract gets a proposal. Its customer is decided by the same rules
// and the same lookup as the triage customer, from the contracting party alone.
async function proposeContract(
  answer: FinalAnswer,
  customers: CustomerLookup,
  signal: AbortSignal,
): Promise<ContractProposal | null> {
  const reading = answer.contract;
  if (answer.classification !== "contract" || !reading) {
    return null;
  }
  const customer = await untilAborted(
    decideCustomer(
      {
        cnpjs: reading.customerCnpj === null ? [] : [reading.customerCnpj],
        customerName: reading.customerName,
      },
      customers,
    ),
    signal,
  );
  return buildContractProposal(reading, customer);
}

async function runLoop(
  params: TriageAgentParams,
  signal: AbortSignal,
): Promise<TriageResult> {
  const messages: ModelMessage[] = [
    {
      role: "user",
      content: [
        {
          type: "document",
          mediaType: "application/pdf",
          data: params.pdf.toString("base64"),
        },
        { type: "text", text: "Triage the attached document." },
      ],
    },
  ];
  const steps: TriageStep[] = [
    {
      kind: "read",
      description: "Documento recebido e enviado ao modelo para leitura.",
    },
  ];

  let previousAnswerInvalid = false;

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    signal.throwIfAborted();
    const response = await params.model.createMessage({
      system: TRIAGE_SYSTEM_PROMPT,
      messages,
      tools: params.tools.definitions,
      signal,
    });

    const calls = response.content.filter(
      (block): block is ToolUseBlock => block.type === "tool_use",
    );

    if (calls.length > 0) {
      previousAnswerInvalid = false;
      messages.push({ role: "assistant", content: response.content });
      const results = await executeToolCalls(
        params.tools,
        calls,
        steps,
        signal,
      );
      messages.push({ role: "user", content: results });
      continue;
    }

    const text = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n");
    const parsed = parseFinalAnswer(text);

    if (parsed.ok) {
      const { answer } = parsed;
      const customer = await untilAborted(
        decideCustomer(
          { cnpjs: answer.cnpjs, customerName: answer.customerName },
          params.customers,
        ),
        signal,
      );
      const contractProposal = await proposeContract(
        answer,
        params.customers,
        signal,
      );
      steps.push(
        {
          kind: "conclusion",
          description: `Classificado como ${CLASSIFICATION_LABELS[answer.classification]}: ${answer.reason}`,
        },
        { kind: "conclusion", description: customerConclusion(customer) },
      );
      const orderProposal =
        answer.classification === "order"
          ? await proposeOrder(params, answer.order, customer, steps, signal)
          : null;
      // A result that became ready only after the deadline is never returned.
      signal.throwIfAborted();
      return {
        classification: answer.classification,
        reason: answer.reason,
        customer,
        notes: answer.notes,
        steps,
        orderProposal,
        contractProposal,
      };
    }

    // Two invalid answers in a row: another correction is not worth its cost.
    if (previousAnswerInvalid) {
      throw new TriageAgentError("invalid_answer");
    }
    previousAnswerInvalid = true;

    messages.push({
      role: "assistant",
      content:
        response.content.length > 0
          ? response.content
          : [{ type: "text", text: "(empty answer)" }],
    });
    messages.push({
      role: "user",
      content: [{ type: "text", text: parsed.feedback }],
    });
  }

  throw new TriageAgentError("turns_exhausted");
}

export async function runTriageAgent(
  params: TriageAgentParams,
): Promise<TriageResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, params.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  try {
    return await runLoop(params, controller.signal);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new TriageAgentError("deadline_exceeded");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

import { z } from "zod";

import { createErpClient, ERP_API_KEY_HEADER } from "./erp-client.js";
import type { ErpClient, ErpLogger } from "./erp-client.js";
import { centsSchema, erpDateTimeSchema } from "./erp-schemas.js";

const ORDERS_PATH = "/v1/pedidos";
// The submission budget is 20 seconds; the rest is left to persist the outcome.
const ERP_BUDGET_MS = 18_000;
// A POST is not started with less than this left.
const MIN_POST_MS = 3_000;
const READ_TIMEOUT_MS = 8_000;
const READ_ATTEMPTS = 2;
const MAX_RETRY_WAIT_MS = 500;
const POST_ATTEMPTS = 3;
// Used when the ERP gives no Retry-After, or a network failure has none.
const POST_BACKOFF_MS = 250;
// Largest value of the integer columns that keep the number and the total.
const MAX_INTEGER = 2_147_483_647;

export const erpOrderSchema = z.looseObject({
  numero: z.int().positive().max(MAX_INTEGER),
  status: z.literal("RECEBIDO"),
  cliente: z.string().min(1),
  itens: z.array(
    z.looseObject({
      produto: z.string().min(1),
      descricao: z.string(),
      quantidade: z.int().positive(),
      precoUnitarioCentavos: centsSchema,
      subtotalCentavos: centsSchema,
    }),
  ),
  valorTotalCentavos: centsSchema.min(0).max(MAX_INTEGER),
  // Optional in the ERP: orders registered without it never match.
  referenciaPortal: z.string().nullish(),
  criadoEm: erpDateTimeSchema,
});

export type ErpOrder = z.infer<typeof erpOrderSchema>;

export interface NewErpOrder {
  cliente: string;
  referenciaPortal: string;
  itens: { produto: string; quantidade: number }[];
}

// What the ERP answers to a problem+json refusal. Only the fields are read.
const erpRefusalSchema = z.looseObject({
  erros: z
    .array(
      z.looseObject({
        campo: z.string().min(1),
        mensagem: z.string().optional(),
      }),
    )
    .optional(),
});

// The classified outcome of posting one order, after any retries.
export type ErpPostResult =
  | { kind: "accepted"; order: ErpOrder }
  // The ERP refused the order. The fields are the `campo` of its errors.
  | { kind: "refused"; fields: string[] }
  // Nothing proves that the ERP holds the order, and a later send is safe.
  | { kind: "not-created" }
  // The ERP may hold the order.
  | { kind: "uncertain" };

// The wait before the next attempt: the ERP's hint or a short backoff, capped.
function retryWaitMs(response: Response): number {
  const hint = response.headers.get("retry-after");
  const seconds = hint === null ? NaN : Number(hint);
  const wanted =
    Number.isFinite(seconds) && seconds >= 0
      ? seconds * 1_000
      : POST_BACKOFF_MS;
  return Math.min(wanted, MAX_RETRY_WAIT_MS);
}

// An unread body would hold the connection while the next attempt waits.
async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing depends on the body.
  }
}

async function refusalFields(response: Response): Promise<string[]> {
  try {
    const parsed = erpRefusalSchema.safeParse(await response.json());
    return parsed.success
      ? (parsed.data.erros ?? []).map((error) => error.campo)
      : [];
  } catch {
    return [];
  }
}

// The ERP operations of one submission or recovery, sharing one deadline.
export interface ErpSendSession {
  reads: ErpClient;
  canPost: () => boolean;
  // Up to three attempts with the same body and key.
  postOrder: (
    order: NewErpOrder,
    idempotencyKey: string,
  ) => Promise<ErpPostResult>;
}

export interface ErpSendOptions {
  baseUrl: string;
  apiKey: string;
  logger?: ErpLogger;
  // Milliseconds on a monotonic clock; tests replace it to spend the budget.
  now?: () => number;
}

export function createErpSendSessions(
  options: ErpSendOptions,
): () => ErpSendSession {
  return () => {
    const now = options.now ?? (() => performance.now());
    const startedAt = now();
    const deadline = AbortSignal.timeout(ERP_BUDGET_MS);
    const reads = createErpClient({
      ...options,
      timeoutMs: READ_TIMEOUT_MS,
      maxAttempts: READ_ATTEMPTS,
      // The signal also bounds reading the response body.
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: init?.signal
            ? AbortSignal.any([init.signal, deadline])
            : deadline,
        }),
      sleep: (milliseconds) =>
        new Promise((resolve) => {
          setTimeout(resolve, Math.min(milliseconds, MAX_RETRY_WAIT_MS));
        }),
    });

    const canPost = () => now() - startedAt < ERP_BUDGET_MS - MIN_POST_MS;

    return {
      reads,
      canPost,
      async postOrder(order, idempotencyKey) {
        let ambiguous = false;
        let attempts = 0;
        let pause = 0;
        while (attempts < POST_ATTEMPTS) {
          if (attempts > 0) {
            if (deadline.aborted) {
              break;
            }
            await new Promise((resolve) => setTimeout(resolve, pause));
          }
          if (deadline.aborted || !canPost()) {
            break;
          }
          attempts += 1;
          let response: Response;
          try {
            response = await fetch(`${options.baseUrl}${ORDERS_PATH}`, {
              method: "POST",
              headers: {
                [ERP_API_KEY_HEADER]: options.apiKey,
                "content-type": "application/json",
                "idempotency-key": idempotencyKey,
              },
              body: JSON.stringify(order),
              // Following a 307 or 308 would post the order a second time.
              redirect: "manual",
              signal: deadline,
            });
          } catch {
            // Network and timeout prove nothing either way. The error is
            // dropped so that no sent value can reach a log.
            ambiguous = true;
            pause = POST_BACKOFF_MS;
            continue;
          }
          if (response.status === 429 || response.status === 503) {
            pause = retryWaitMs(response);
            await discardBody(response);
            continue;
          }
          if (response.status === 422) {
            return { kind: "refused", fields: await refusalFields(response) };
          }
          if (response.status === 400 || response.status === 401) {
            // A refusal of this attempt says nothing about an earlier one
            // that may have reached the ERP.
            return ambiguous ? { kind: "uncertain" } : { kind: "not-created" };
          }
          // Only 201 documents a creation; another success proves nothing.
          if (response.status !== 201) {
            return { kind: "uncertain" };
          }
          try {
            const parsed = erpOrderSchema.safeParse(await response.json());
            return parsed.success
              ? { kind: "accepted", order: parsed.data }
              : { kind: "uncertain" };
          } catch {
            return { kind: "uncertain" };
          }
        }
        // Every answer was a 429 or 503 or no attempt started: the order was
        // not made. An ambiguous attempt may have made it.
        return ambiguous ? { kind: "uncertain" } : { kind: "not-created" };
      },
    };
  };
}

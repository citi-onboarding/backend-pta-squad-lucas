import { randomUUID } from "node:crypto";

import { ErpError } from "../../shared/erp/erp-error.js";
import type {
  ErpOrder,
  ErpPostResult,
  ErpSendSession,
} from "../../shared/erp/erp-orders.js";
import { erpOrderSchema } from "../../shared/erp/erp-orders.js";
import {
  erpPageSchema,
  erpProductSchema,
} from "../../shared/erp/erp-schemas.js";
import { HttpProblem } from "../../shared/http/problem.js";
import { createCreditCheck } from "./credit-check.js";
import { draftRevisionOf } from "./draft-revision.js";
import { notFound } from "./not-found.js";
import { PROBLEM_PREFIX } from "./order-send.schemas.js";
import type {
  OrderStatus,
  PriceReview,
  SendBody,
  SendResult,
  StoredOutcome,
  Violation,
} from "./order-send.schemas.js";
import { MAX_DRAFT_ITEMS, MAX_STORED_INTEGER } from "./orders.schemas.js";
import type { OrderActor } from "./orders.service.js";
import { refusalReasons } from "./refusal-reasons.js";

const LEASE_MS = 60_000;
const MAX_SEND_QUANTITY = 9_999;
const LISTING_PAGE_SIZE = 50;
const MAX_LISTING_PAGES = 100;
const erpOrderPageSchema = erpPageSchema(erpOrderSchema);

export interface SendItem {
  id: string;
  productId: string;
  quantity: number;
  unitPriceCents: number;
  product: { erpId: string };
}

export interface HistoryEntry {
  previousStatus: OrderStatus | null;
  nextStatus: OrderStatus;
  actorId: string;
  occurredAt: Date;
  reason: string | null;
  // Set together, only on an acceptance that differs from the review.
  reviewedTotalCents?: number | null;
  erpTotalCents?: number | null;
}

export interface SendState {
  id: string;
  status: OrderStatus;
  totalCents: number;
  erpOrderNumber: number | null;
  erpTotalCents: number | null;
  erpPriceDiffers: boolean;
  sendAttempt: number;
  sendClaimedAt: Date | null;
  dispatchedAt: Date | null;
  priceReview: PriceReview | null;
  sendOutcome: StoredOutcome | null;
  customer: { erpId: string; sellerId: string | null };
  items: SendItem[];
  statusHistory: HistoryEntry[];
}

export interface SendChange {
  data?: {
    status?: OrderStatus;
    sellerId?: string | null;
    totalCents?: number;
    erpOrderNumber?: number;
    erpTotalCents?: number;
    erpPriceDiffers?: boolean;
    sendAttempt?: number;
    sendClaimedAt?: Date | null;
    dispatchedAt?: Date | null;
    priceReview?: PriceReview | null;
    sendOutcome?: StoredOutcome | null;
    justification?: string;
    rejectionReason?: string;
  };
  prices?: { id: string; unitPriceCents: number; subtotalCents: number }[];
  history?: HistoryEntry;
}

export interface OrderSendRepository {
  read: (orderId: string) => Promise<SendState | null>;
  // Runs "decide" while the order row is locked and writes its change
  // atomically. Answers null when the order does not exist.
  change: <T>(
    orderId: string,
    decide: (state: SendState) => { change?: SendChange; value: T },
  ) => Promise<{ state: SendState; value: T } | null>;
}

type Claim =
  | { kind: "current" }
  | { kind: "refused" }
  | { kind: "preflight" | "reconcile"; attempt: number };

export function conflict(
  code: string,
  detail: string,
  extensions: Record<string, unknown> = {},
) {
  return new HttpProblem(
    409,
    "Conflict",
    detail,
    `${PROBLEM_PREFIX}${code}`,
    extensions,
  );
}

// Approved while the last approval is newer than the last return to a draft.
// Any return to DRAFT voids it.
export function isFinanceApproved(state: SendState): boolean {
  for (let index = state.statusHistory.length - 1; index >= 0; index -= 1) {
    const next = state.statusHistory[index]?.nextStatus;
    if (next === "APPROVED") {
      return true;
    }
    if (next === "DRAFT") {
      return false;
    }
  }
  return false;
}

// Finance reaches an order only to submit what it approved.
function canAccess(state: SendState, actor: OrderActor): boolean {
  return (
    actor.role === "MANAGER" ||
    state.customer.sellerId === actor.id ||
    (actor.role === "FINANCE" && isFinanceApproved(state))
  );
}

function isLeaseActive(state: { sendClaimedAt: Date | null }): boolean {
  return (
    state.sendClaimedAt !== null &&
    Date.now() - state.sendClaimedAt.getTime() < LEASE_MS
  );
}

function priceChangeOf(state: SendState) {
  return state.priceReview
    ? { ...state.priceReview, totalCents: state.totalCents }
    : null;
}

function outcomeOf(state: SendState): SendResult["outcome"] {
  const outcome = state.sendOutcome;
  if (outcome?.code !== "order-price-changed") {
    return outcome;
  }
  const priceChange = priceChangeOf(state);
  return priceChange ? { code: outcome.code, priceChange } : null;
}

export function nextActionOf(state: {
  status: OrderStatus;
  sendClaimedAt: Date | null;
  dispatchedAt: Date | null;
}): SendResult["nextAction"] {
  if (state.status !== "SENDING" && state.status !== "SEND_ERROR") {
    return "none";
  }
  if (isLeaseActive(state)) {
    return "wait";
  }
  return state.dispatchedAt ? "reconcile" : "retry-send";
}

function priceDifferenceOf(
  reviewedTotalCents: number | null | undefined,
  erpTotalCents: number | null | undefined,
) {
  return typeof reviewedTotalCents === "number" &&
    typeof erpTotalCents === "number"
    ? {
        reviewedTotalCents,
        erpTotalCents,
        differenceCents: erpTotalCents - reviewedTotalCents,
      }
    : null;
}

function toResult(state: SendState): SendResult {
  return {
    orderId: state.id,
    status: state.status,
    draftRevision: state.status === "DRAFT" ? draftRevisionOf(state) : null,
    erpOrderNumber: state.erpOrderNumber,
    reviewedTotalCents: state.totalCents,
    erpTotalCents: state.erpTotalCents,
    erpPriceDiffers: state.erpPriceDiffers,
    nextAction: nextActionOf(state),
    financeApproved: isFinanceApproved(state),
    priceChange: priceChangeOf(state),
    outcome: outcomeOf(state),
    history: state.statusHistory.map(
      ({ reviewedTotalCents, erpTotalCents, ...entry }) => ({
        ...entry,
        occurredAt: entry.occurredAt.toISOString(),
        priceDifference: priceDifferenceOf(reviewedTotalCents, erpTotalCents),
      }),
    ),
  };
}

// Problems that report a persisted outcome, as opposed to a refused claim.
const outcomeProblems = new WeakSet<HttpProblem>();

// The problem that reports a persisted outcome of the current request.
function outcomeProblem(state: SendState): HttpProblem {
  const problem = describeOutcome(state);
  outcomeProblems.add(problem);
  return problem;
}

function describeOutcome(state: SendState): HttpProblem {
  const outcome = outcomeOf(state);
  switch (outcome?.code) {
    case "order-price-changed":
      return conflict(outcome.code, "The new prices need confirmation.", {
        priceChange: outcome.priceChange,
      });
    case "order-credit-blocked":
      return conflict(outcome.code, "The credit does not allow this order.", {
        creditDecision: outcome.creditDecision,
      });
    case "order-items-invalid":
      return conflict(outcome.code, "The order items cannot be sent.", {
        violations: outcome.violations,
      });
    case "order-erp-refused":
      return conflict(outcome.code, "The ERP refused the order. Adjust it.", {
        reasons: outcome.reasons,
      });
    case "order-send-unavailable":
    case "order-send-uncertain":
      return new HttpProblem(
        503,
        "Service Unavailable",
        outcome.code === "order-send-uncertain"
          ? "The ERP may have received the order. Check it again later."
          : "The order could not be sent. Try again later.",
        `${PROBLEM_PREFIX}${outcome.code}`,
      );
    default:
      throw new Error("The order has no outcome to report.");
  }
}

export function transition(
  state: SendState,
  nextStatus: OrderStatus,
  actor: OrderActor,
  reason: string,
): HistoryEntry {
  return {
    previousStatus: state.status,
    nextStatus,
    actorId: actor.id,
    occurredAt: new Date(),
    reason,
  };
}

export function localViolations(items: SendItem[]): Violation[] {
  if (items.length === 0) {
    return [{ code: "empty", productId: null }];
  }
  const violations: Violation[] =
    items.length > MAX_DRAFT_ITEMS
      ? [{ code: "too-many-items", productId: null }]
      : [];
  for (const { productId, quantity } of items) {
    if (quantity < 1 || quantity > MAX_SEND_QUANTITY) {
      violations.push({ code: "quantity-out-of-range", productId });
    }
  }
  return violations;
}

// Claims the order, or records why it cannot be claimed.
function decideClaim(
  state: SendState,
  actor: OrderActor,
  body: SendBody,
): { change?: SendChange; value: Claim } {
  if (!canAccess(state, actor)) {
    throw notFound();
  }
  const current = { value: { kind: "current" as const } };
  if (state.status === "SENT_TO_ERP") {
    return current;
  }
  if (
    state.status !== "DRAFT" &&
    actor.role !== "FINANCE" &&
    isFinanceApproved(state)
  ) {
    throw conflict(
      "order-finance-resend",
      "Finance approved this order, so only finance resends it.",
    );
  }
  if (
    state.status !== "DRAFT" &&
    state.status !== "APPROVED" &&
    state.status !== "SENDING" &&
    state.status !== "SEND_ERROR"
  ) {
    throw conflict("order-not-editable", "The order cannot be sent.");
  }
  if (state.status !== "DRAFT" && isLeaseActive(state)) {
    return current;
  }
  const attempt = state.sendAttempt + 1;
  const claim = { sendAttempt: attempt, sendClaimedAt: new Date() };
  if (state.status !== "DRAFT" && state.dispatchedAt) {
    return { change: { data: claim }, value: { kind: "reconcile", attempt } };
  }
  const preflight = { kind: "preflight" as const, attempt };
  const refuse = (sendOutcome: StoredOutcome) => ({
    change: { data: { sendOutcome } },
    value: { kind: "refused" as const },
  });

  if (state.status === "DRAFT") {
    if (body.draftRevision === undefined) {
      throw new HttpProblem(
        400,
        "Bad Request",
        "The reviewed draft revision is required.",
      );
    }
    if (body.draftRevision !== draftRevisionOf(state)) {
      throw conflict("order-draft-changed", "The draft changed. Review it.");
    }
    if (
      state.priceReview &&
      state.priceReview.confirmationId !== body.priceConfirmationId
    ) {
      return refuse({ code: "order-price-changed" });
    }
    const violations = localViolations(state.items);
    if (violations.length > 0) {
      return refuse({ code: "order-items-invalid", violations });
    }
  }

  return {
    change: {
      data: {
        ...claim,
        status: "SENDING",
        priceReview: null,
        sendOutcome: null,
      },
      // A stale claim that stays in SENDING changes no status.
      ...(state.status === "SENDING"
        ? {}
        : { history: transition(state, "SENDING", actor, "send-started") }),
    },
    value: preflight,
  };
}

// Ends an attempt that did not reach the ERP, or whose outcome is unknown.
// `clearMarker` says that the ERP is known not to hold the order.
function endAttempt(
  state: SendState,
  actor: OrderActor,
  status: "DRAFT" | "SEND_ERROR",
  sendOutcome: StoredOutcome,
  clearMarker = false,
): SendChange {
  return {
    data: {
      status,
      sendOutcome,
      sendClaimedAt: null,
      ...(clearMarker ? { dispatchedAt: null } : {}),
    },
    ...(state.status === status
      ? {}
      : { history: transition(state, status, actor, sendOutcome.code) }),
  };
}

function quantitiesOf(lines: { code: string; quantity: number }[]): string {
  const totals = new Map<string, number>();
  for (const { code, quantity } of lines) {
    totals.set(code, (totals.get(code) ?? 0) + quantity);
  }
  return JSON.stringify([...totals].sort(([a], [b]) => a.localeCompare(b)));
}

// True when the ERP order is the one this portal order describes.
function matches(state: SendState, order: ErpOrder): boolean {
  return (
    order.referenciaPortal === state.id &&
    order.cliente === state.customer.erpId &&
    quantitiesOf(
      order.itens.map((line) => ({
        code: line.produto,
        quantity: line.quantidade,
      })),
    ) ===
      quantitiesOf(
        state.items.map((item) => ({
          code: item.product.erpId,
          quantity: item.quantity,
        })),
      )
  );
}

function accept(
  state: SendState,
  actor: OrderActor,
  order: ErpOrder,
): SendChange {
  const reviewed = new Map(
    state.items.map((item) => [item.product.erpId, item.unitPriceCents]),
  );
  // Lines are compared too: differences can offset each other.
  const erpPriceDiffers =
    order.valorTotalCentavos !== state.totalCents ||
    order.itens.some(
      (line) => reviewed.get(line.produto) !== line.precoUnitarioCentavos,
    );
  return {
    data: {
      status: "SENT_TO_ERP",
      erpOrderNumber: order.numero,
      erpTotalCents: order.valorTotalCentavos,
      erpPriceDiffers,
      sendClaimedAt: null,
      sendOutcome: null,
    },
    history: {
      ...transition(state, "SENT_TO_ERP", actor, "erp-accepted"),
      ...(erpPriceDiffers
        ? {
            reviewedTotalCents: state.totalCents,
            erpTotalCents: order.valorTotalCentavos,
          }
        : {}),
    },
  };
}

type Lookup =
  | { kind: "found"; order: ErpOrder }
  // A complete listing that does not hold the order.
  | { kind: "absent" }
  // Missing, invalid, ambiguous or incomplete.
  | { kind: "unknown" };

// The only listed order with this reference, from a complete listing.
async function findErpOrder(
  session: ErpSendSession,
  state: SendState,
): Promise<Lookup> {
  const unknown: Lookup = { kind: "unknown" };
  const orders: ErpOrder[] = [];
  let totalPages = 1;
  let total = 0;
  try {
    for (let page = 1; page <= totalPages; page += 1) {
      const query = new URLSearchParams({
        pagina: String(page),
        tamanho: String(LISTING_PAGE_SIZE),
      });
      const list = await session.reads.erpGet(
        `/v1/pedidos?${query.toString()}`,
        erpOrderPageSchema,
      );
      if (page === 1) {
        totalPages = list.totalPaginas;
        total = list.total;
      }
      if (totalPages > MAX_LISTING_PAGES || list.pagina !== page) {
        return unknown;
      }
      orders.push(...list.dados);
    }
  } catch (error) {
    if (error instanceof ErpError) {
      return unknown;
    }
    throw error;
  }
  const distinct = new Set(orders.map((order) => order.numero)).size;
  if (orders.length !== total || distinct !== total) {
    return unknown;
  }
  const [match, ...others] = orders.filter(
    (order) => order.referenciaPortal === state.id,
  );
  if (!match) {
    return { kind: "absent" };
  }
  return others.length === 0 && matches(state, match)
    ? { kind: "found", order: match }
    : unknown;
}

type Verification =
  | { kind: "allowed" }
  | { kind: "unavailable" }
  | { kind: "refused"; outcome: StoredOutcome }
  | {
      kind: "price-changed";
      prices: NonNullable<SendChange["prices"]>;
      data: NonNullable<SendChange["data"]>;
    };

// Current products first, then the credit for the reviewed total.
async function verify(
  session: ErpSendSession,
  state: SendState,
): Promise<Verification> {
  const violations: Violation[] = [];
  const changed: { item: SendItem; price: number }[] = [];
  for (const item of state.items) {
    const code = item.product.erpId;
    try {
      const product = await session.reads.erpGet(
        `/v1/produtos/${encodeURIComponent(code)}`,
        erpProductSchema,
      );
      if (product.codigo !== code) {
        return { kind: "unavailable" };
      }
      if (!product.ativo) {
        violations.push({
          code: "product-unavailable",
          productId: item.productId,
        });
      } else if (product.precoTabelaCentavos !== item.unitPriceCents) {
        changed.push({ item, price: product.precoTabelaCentavos });
      }
    } catch (error) {
      if (!(error instanceof ErpError)) {
        throw error;
      }
      if (error.status !== 404) {
        return { kind: "unavailable" };
      }
      violations.push({
        code: "product-unavailable",
        productId: item.productId,
      });
    }
  }
  if (violations.length > 0) {
    return {
      kind: "refused",
      outcome: { code: "order-items-invalid", violations },
    };
  }

  if (changed.length > 0) {
    const prices = changed.map(({ item, price }) => ({
      id: item.id,
      unitPriceCents: price,
      subtotalCents: price * item.quantity,
    }));
    const newPrices = new Map(
      changed.map(({ item, price }) => [item.id, price]),
    );
    const totalCents = state.items.reduce(
      (sum, item) =>
        sum + item.quantity * (newPrices.get(item.id) ?? item.unitPriceCents),
      0,
    );
    // An amount that cannot be stored is not a verifiable price.
    if (
      totalCents > MAX_STORED_INTEGER ||
      changed.some(({ price }) => price < 0 || price > MAX_STORED_INTEGER)
    ) {
      return { kind: "unavailable" };
    }
    return {
      kind: "price-changed",
      prices,
      data: {
        totalCents,
        priceReview: {
          confirmationId: randomUUID(),
          items: changed.map(({ item, price }) => ({
            productId: item.productId,
            oldUnitPriceCents: item.unitPriceCents,
            newUnitPriceCents: price,
          })),
        },
      },
    };
  }

  const credit = await createCreditCheck(session.reads)(
    { customerErpId: state.customer.erpId, totalCents: state.totalCents },
    "erp",
  );
  if (credit.kind === "allowed" || credit.kind === "unavailable") {
    return { kind: credit.kind };
  }
  // Finance accepted the excess (RN-03); an inactive customer still refuses.
  if (credit.kind === "insufficient-credit" && isFinanceApproved(state)) {
    return { kind: "allowed" };
  }
  return {
    kind: "refused",
    outcome: { code: "order-credit-blocked", creditDecision: credit },
  };
}

export class OrderSendService {
  constructor(
    private readonly repository: OrderSendRepository,
    private readonly openErpSession: () => ErpSendSession,
  ) {}

  // Local state only; the ERP is never consulted.
  async readStatus(actor: OrderActor, orderId: string): Promise<SendResult> {
    const state = await this.repository.read(orderId);
    if (!state || !canAccess(state, actor)) {
      throw notFound();
    }
    return toResult(state);
  }

  // Submits a draft, or recovers an earlier attempt.
  async send(
    actor: OrderActor,
    orderId: string,
    body: SendBody,
  ): Promise<SendResult> {
    // The budget covers the claim too.
    const session = this.openErpSession();
    const claimed = await this.repository.change(orderId, (state) =>
      decideClaim(state, actor, body),
    );
    if (!claimed) {
      throw notFound();
    }
    const { state, value: claim } = claimed;
    switch (claim.kind) {
      case "current":
        return toResult(state);
      case "refused":
        throw outcomeProblem(state);
      case "reconcile":
        return this.reconcile(actor, session, state, claim.attempt);
      case "preflight":
        return this.dispatch(actor, session, state, claim.attempt);
    }
  }

  // Submits an order that finance approved. The approval is already recorded,
  // so a send outcome that is not SENT_TO_ERP is answered as the current state
  // instead of a problem. Any other refusal is surfaced.
  async sendApproved(actor: OrderActor, orderId: string): Promise<SendResult> {
    try {
      return await this.send(actor, orderId, {});
    } catch (error) {
      if (!(error instanceof HttpProblem) || !outcomeProblems.has(error)) {
        throw error;
      }
      // A refusal may have voided the approval, so access is not checked again.
      const state = await this.repository.read(orderId);
      if (!state) {
        throw notFound();
      }
      return toResult(state);
    }
  }

  // Writes only while this attempt still owns the order. A fenced attempt
  // reports the current state instead.
  private async finish(
    orderId: string,
    attempt: number,
    decide: (state: SendState) => SendChange,
  ): Promise<{ state: SendState; owned: boolean }> {
    const result = await this.repository.change(orderId, (state) =>
      state.sendAttempt === attempt && state.sendClaimedAt !== null
        ? { change: decide(state), value: true }
        : { value: false },
    );
    if (!result) {
      throw notFound();
    }
    return { state: result.state, owned: result.value };
  }

  private async conclude(
    orderId: string,
    attempt: number,
    decide: (state: SendState) => SendChange,
  ): Promise<SendResult> {
    const { state, owned } = await this.finish(orderId, attempt, decide);
    if (owned && state.status !== "SENT_TO_ERP") {
      throw outcomeProblem(state);
    }
    return toResult(state);
  }

  // Consults the ERP. Only a complete listing without the order allows a new
  // dispatch, in the same request and with the same key.
  private async reconcile(
    actor: OrderActor,
    session: ErpSendSession,
    claimed: SendState,
    attempt: number,
  ): Promise<SendResult> {
    const lookup = await findErpOrder(session, claimed);
    if (lookup.kind !== "absent") {
      return this.conclude(claimed.id, attempt, (state) =>
        lookup.kind === "found"
          ? accept(state, actor, lookup.order)
          : endAttempt(state, actor, "SEND_ERROR", {
              code: "order-send-uncertain",
            }),
      );
    }
    const cleared = await this.finish(claimed.id, attempt, () => ({
      data: { dispatchedAt: null },
    }));
    return cleared.owned
      ? this.dispatch(actor, session, cleared.state, attempt)
      : toResult(cleared.state);
  }

  private async dispatch(
    actor: OrderActor,
    session: ErpSendSession,
    claimed: SendState,
    attempt: number,
  ): Promise<SendResult> {
    const orderId = claimed.id;
    const unavailable = (state: SendState) =>
      endAttempt(
        state,
        actor,
        "SEND_ERROR",
        { code: "order-send-unavailable" },
        true,
      );
    const verification = await verify(session, claimed);
    switch (verification.kind) {
      case "unavailable":
        return this.conclude(orderId, attempt, unavailable);
      case "refused":
        return this.conclude(orderId, attempt, (state) =>
          endAttempt(state, actor, "DRAFT", verification.outcome),
        );
      case "price-changed":
        return this.conclude(orderId, attempt, (state) => {
          const ended = endAttempt(state, actor, "DRAFT", {
            code: "order-price-changed",
          });
          return {
            ...ended,
            prices: verification.prices,
            data: { ...ended.data, ...verification.data },
          };
        });
      case "allowed":
        break;
    }
    // The marker is committed before the only POST of this order. The budget is
    // checked under the row lock, so that waiting for it counts.
    const marker = await this.repository.change<
      "marked" | "denied" | "expired" | "fenced"
    >(orderId, (state) => {
      if (state.sendAttempt !== attempt || !isLeaseActive(state)) {
        return { value: "fenced" };
      }
      if (!canAccess(state, actor)) {
        return { change: unavailable(state), value: "denied" };
      }
      if (!session.canPost()) {
        return { change: unavailable(state), value: "expired" };
      }
      return {
        change: {
          data: {
            dispatchedAt: new Date(),
            sellerId: state.customer.sellerId,
          },
        },
        value: "marked",
      };
    });
    if (!marker || marker.value === "denied") {
      throw notFound();
    }
    const { state } = marker;
    if (marker.value === "expired") {
      throw outcomeProblem(state);
    }
    // Only the attempt that recorded the marker may post.
    if (marker.value === "fenced" || !isLeaseActive(state)) {
      return toResult(state);
    }
    const result = await session.postOrder(
      {
        cliente: state.customer.erpId,
        referenciaPortal: state.id,
        itens: state.items.map((item) => ({
          produto: item.product.erpId,
          quantidade: item.quantity,
        })),
      },
      state.id,
    );
    return this.conclude(orderId, attempt, (current) =>
      this.finalize(actor, current, result, state),
    );
  }

  // What each classified POST result does to the order.
  private finalize(
    actor: OrderActor,
    current: SendState,
    result: ErpPostResult,
    posted: SendState,
  ): SendChange {
    const uncertain = { code: "order-send-uncertain" } as const;
    switch (result.kind) {
      case "accepted":
        return matches(current, result.order)
          ? accept(current, actor, result.order)
          : endAttempt(current, actor, "SEND_ERROR", uncertain);
      case "refused": {
        const productIds = posted.items.map((item) => item.productId);
        return endAttempt(
          current,
          actor,
          "DRAFT",
          {
            code: "order-erp-refused",
            reasons: refusalReasons(result.fields, productIds),
          },
          true,
        );
      }
      case "not-created":
        return endAttempt(
          current,
          actor,
          "SEND_ERROR",
          { code: "order-send-unavailable" },
          true,
        );
      case "uncertain":
        return endAttempt(current, actor, "SEND_ERROR", uncertain);
    }
  }
}

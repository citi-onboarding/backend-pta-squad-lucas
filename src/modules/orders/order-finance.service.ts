import { isDeepStrictEqual } from "node:util";

import { HttpProblem } from "../../shared/http/problem.js";
import { draftRevisionOf } from "./draft-revision.js";
import type {
  FinanceQueue,
  FinanceQueueEntry,
  ForwardBody,
  ForwardResult,
  RejectBody,
  RejectResult,
} from "./order-finance.schemas.js";
import { notFound } from "./not-found.js";
import { PROBLEM_PREFIX } from "./order-send.schemas.js";
import type {
  OrderStatus,
  SendResult,
  StoredOutcome,
} from "./order-send.schemas.js";
import {
  conflict,
  isFinanceApproved,
  localViolations,
  nextActionOf,
  transition,
} from "./order-send.service.js";
import type { OrderSendRepository, SendState } from "./order-send.service.js";
import type { CreditCheck } from "./orders.schemas.js";
import type { OrderActor } from "./orders.service.js";

interface NamedUser {
  id: string;
  name: string;
}

export interface FinanceQueueRow {
  id: string;
  status: OrderStatus;
  sendClaimedAt: Date | null;
  dispatchedAt: Date | null;
  // The latest history entry that moved the order to APPROVED or to DRAFT, by
  // the same order as `isFinanceApproved`.
  latestDecision: "APPROVED" | "DRAFT" | null;
  totalCents: number;
  justification: string | null;
  sendOutcome: StoredOutcome | null;
  customer: { id: string; erpId: string; name: string };
  seller: NamedUser | null;
  // The last forward to finance.
  forwarded: { occurredAt: Date; actor: NamedUser } | null;
}

export interface OrderFinanceRepository {
  read: OrderSendRepository["read"];
  change: OrderSendRepository["change"];
  listQueue: () => Promise<FinanceQueueRow[]>;
}

export interface ApprovedOrderSender {
  sendApproved: (actor: OrderActor, orderId: string) => Promise<SendResult>;
}

function notAwaitingFinance(): HttpProblem {
  return conflict(
    "order-not-awaiting-finance",
    "The order is not waiting for a finance decision.",
  );
}

function forbidden(detail: string): HttpProblem {
  return new HttpProblem(403, "Forbidden", detail);
}

function assertFinance(actor: OrderActor): void {
  if (actor.role !== "FINANCE") {
    throw forbidden("Only finance can decide on orders above the limit.");
  }
}

type BlockedOutcome = Extract<StoredOutcome, { code: "order-credit-blocked" }>;

function notForwardable(): HttpProblem {
  return conflict(
    "order-not-forwardable",
    "Only a draft above the available credit can be forwarded.",
  );
}

// The stored refusal of the current revision for insufficient credit, if any.
// Saving items clears the stored outcome, so it always describes this content.
function storedBlock(state: SendState): BlockedOutcome | null {
  return state.sendOutcome?.code === "order-credit-blocked" &&
    state.sendOutcome.creditDecision.kind === "insufficient-credit"
    ? state.sendOutcome
    : null;
}

// Access, status, revision, item checks and price confirmation, checked before
// and again under the row lock.
function assertForwardable(
  state: SendState,
  actor: OrderActor,
  { draftRevision, priceConfirmationId }: ForwardBody,
): void {
  if (actor.role !== "MANAGER" && state.customer.sellerId !== actor.id) {
    throw notFound();
  }
  if (state.status !== "DRAFT") {
    throw notForwardable();
  }
  if (draftRevision !== draftRevisionOf(state)) {
    throw conflict("order-draft-changed", "The draft changed. Review it.");
  }
  if (localViolations(state.items).length > 0) {
    throw notForwardable();
  }
  if (
    state.priceReview &&
    state.priceReview.confirmationId !== priceConfirmationId
  ) {
    throw conflict(
      "order-price-changed",
      "The ERP prices changed. Confirm the new prices.",
    );
  }
}

// An interrupted APPROVED order has no lease yet, so its send starts over.
function nextActionOfRow(
  row: FinanceQueueRow,
): FinanceQueueEntry["nextAction"] {
  if (row.status === "AWAITING_FINANCE") {
    return "none";
  }
  return row.status === "APPROVED" ? "retry-send" : nextActionOf(row);
}

function toEntry(row: FinanceQueueRow): FinanceQueueEntry {
  const decision =
    row.sendOutcome?.code === "order-credit-blocked" &&
    row.sendOutcome.creditDecision.kind === "insufficient-credit"
      ? row.sendOutcome.creditDecision
      : null;
  return {
    id: row.id,
    status: row.status,
    nextAction: nextActionOfRow(row),
    customer: row.customer,
    seller: row.seller,
    totalCents: row.totalCents,
    availableCreditCents: decision?.availableCreditCents ?? null,
    excessCents: decision?.excessCents ?? null,
    justification: row.justification,
    forwardedAt: row.forwarded?.occurredAt.toISOString() ?? null,
    forwardedBy: row.forwarded?.actor ?? null,
  };
}

// Waiting for a decision, or approved by finance and not yet in the ERP.
function inQueue(row: FinanceQueueRow): boolean {
  if (row.status === "AWAITING_FINANCE") {
    return true;
  }
  return (
    (row.status === "APPROVED" ||
      row.status === "SENDING" ||
      row.status === "SEND_ERROR") &&
    row.latestDecision === "APPROVED"
  );
}

function forwardedTime(row: FinanceQueueRow): number {
  return row.forwarded?.occurredAt.getTime() ?? 0;
}

export class OrderFinanceService {
  constructor(
    private readonly repository: OrderFinanceRepository,
    private readonly sender: ApprovedOrderSender,
    // The current ERP credit for a total; it never writes local state.
    private readonly checkCurrentCredit: (order: {
      customerErpId: string;
      totalCents: number;
    }) => Promise<CreditCheck>,
  ) {}

  // The seller of the customer, or a manager, asks finance to release a draft
  // blocked for insufficient credit (RN-03).
  async forward(
    actor: OrderActor,
    orderId: string,
    body: ForwardBody,
  ): Promise<ForwardResult> {
    const { justification } = body;
    if (actor.role !== "SELLER" && actor.role !== "MANAGER") {
      throw forbidden("Only sellers and managers forward orders to finance.");
    }
    const before = await this.repository.read(orderId);
    if (!before) {
      throw notFound();
    }
    assertForwardable(before, actor, body);
    // A stored refusal of this revision decides; otherwise the current ERP
    // credit is checked, outside the row lock like a send.
    const known = storedBlock(before);
    const block = known ?? (await this.currentBlock(before));
    const result = await this.repository.change(orderId, (state) => {
      assertForwardable(state, actor, body);
      // A submission that stored another result meanwhile replaced the block.
      if (!isDeepStrictEqual(state.sendOutcome, before.sendOutcome)) {
        throw notForwardable();
      }
      return {
        change: {
          data: {
            status: "AWAITING_FINANCE",
            justification,
            ...(state.priceReview ? { priceReview: null } : {}),
            ...(known ? {} : { sendOutcome: block }),
          },
          history: transition(
            state,
            "AWAITING_FINANCE",
            actor,
            "finance-forwarded",
          ),
        },
        value: undefined,
      };
    });
    if (!result) {
      throw notFound();
    }
    return {
      orderId: result.state.id,
      status: result.state.status,
      justification,
    };
  }

  private async currentBlock(state: SendState): Promise<BlockedOutcome> {
    if (state.sendOutcome?.code === "order-credit-blocked") {
      // A stored inactive-customer refusal keeps refusing (RN-02).
      throw notForwardable();
    }
    const decision = await this.checkCurrentCredit({
      customerErpId: state.customer.erpId,
      totalCents: state.totalCents,
    });
    if (decision.kind === "unavailable") {
      throw new HttpProblem(
        503,
        "Service Unavailable",
        "The current credit could not be checked. Try again later.",
        `${PROBLEM_PREFIX}order-credit-unavailable`,
      );
    }
    if (decision.kind !== "insufficient-credit") {
      throw notForwardable();
    }
    return { code: "order-credit-blocked", creditDecision: decision };
  }

  async queue(actor: OrderActor): Promise<FinanceQueue> {
    assertFinance(actor);
    const rows = await this.repository.listQueue();
    const sorted = rows
      .filter(inQueue)
      .sort((a, b) => forwardedTime(a) - forwardedTime(b));
    return { orders: sorted.map(toEntry) };
  }

  // Records the approval, then submits through the regular send flow (RN-07).
  // An order left in APPROVED by an interrupted approval resumes its send.
  async approve(actor: OrderActor, orderId: string): Promise<SendResult> {
    assertFinance(actor);
    const result = await this.repository.change(orderId, (state) => {
      if (state.status === "APPROVED") {
        return { value: undefined };
      }
      // An approved order that is not in the ERP yet resumes (D13).
      if (
        (state.status === "SENDING" || state.status === "SEND_ERROR") &&
        isFinanceApproved(state)
      ) {
        return { value: undefined };
      }
      if (state.status !== "AWAITING_FINANCE") {
        throw notAwaitingFinance();
      }
      return {
        change: {
          data: { status: "APPROVED" },
          history: transition(state, "APPROVED", actor, "finance-approved"),
        },
        value: undefined,
      };
    });
    if (!result) {
      throw notFound();
    }
    return this.sender.sendApproved(actor, orderId);
  }

  async reject(
    actor: OrderActor,
    orderId: string,
    { reason }: RejectBody,
  ): Promise<RejectResult> {
    assertFinance(actor);
    const result = await this.repository.change(orderId, (state) => {
      if (state.status !== "AWAITING_FINANCE") {
        throw notAwaitingFinance();
      }
      return {
        change: {
          data: { status: "REJECTED", rejectionReason: reason },
          history: transition(state, "REJECTED", actor, "finance-rejected"),
        },
        value: undefined,
      };
    });
    if (!result) {
      throw notFound();
    }
    return {
      orderId: result.state.id,
      status: result.state.status,
      rejectionReason: reason,
    };
  }
}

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
import type { SendResult, StoredOutcome } from "./order-send.schemas.js";
import { conflict, transition } from "./order-send.service.js";
import type { OrderSendRepository, SendState } from "./order-send.service.js";
import type { OrderActor } from "./orders.service.js";

interface NamedUser {
  id: string;
  name: string;
}

export interface FinanceQueueRow {
  id: string;
  totalCents: number;
  justification: string | null;
  sendOutcome: StoredOutcome | null;
  customer: { id: string; erpId: string; name: string };
  seller: NamedUser | null;
  // The last forward to finance.
  forwarded: { occurredAt: Date; actor: NamedUser } | null;
}

export interface OrderFinanceRepository {
  change: OrderSendRepository["change"];
  listAwaiting: () => Promise<FinanceQueueRow[]>;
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

function isForwardable(state: SendState): boolean {
  return (
    state.status === "DRAFT" &&
    state.sendOutcome?.code === "order-credit-blocked" &&
    state.sendOutcome.creditDecision.kind === "insufficient-credit"
  );
}

function toEntry(row: FinanceQueueRow): FinanceQueueEntry {
  const decision =
    row.sendOutcome?.code === "order-credit-blocked" &&
    row.sendOutcome.creditDecision.kind === "insufficient-credit"
      ? row.sendOutcome.creditDecision
      : null;
  return {
    id: row.id,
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

function forwardedTime(row: FinanceQueueRow): number {
  return row.forwarded?.occurredAt.getTime() ?? 0;
}

export class OrderFinanceService {
  constructor(
    private readonly repository: OrderFinanceRepository,
    private readonly sender: ApprovedOrderSender,
  ) {}

  // The seller of the customer, or a manager, asks finance to release a draft
  // blocked for insufficient credit (RN-03).
  async forward(
    actor: OrderActor,
    orderId: string,
    { draftRevision, justification }: ForwardBody,
  ): Promise<ForwardResult> {
    if (actor.role !== "SELLER" && actor.role !== "MANAGER") {
      throw forbidden("Only sellers and managers forward orders to finance.");
    }
    const result = await this.repository.change(orderId, (state) => {
      if (actor.role !== "MANAGER" && state.customer.sellerId !== actor.id) {
        throw notFound();
      }
      if (!isForwardable(state)) {
        throw conflict(
          "order-not-forwardable",
          "Only a draft blocked for insufficient credit can be forwarded.",
        );
      }
      if (draftRevision !== draftRevisionOf(state)) {
        throw conflict("order-draft-changed", "The draft changed. Review it.");
      }
      return {
        change: {
          data: { status: "AWAITING_FINANCE", justification },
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

  async queue(actor: OrderActor): Promise<FinanceQueue> {
    assertFinance(actor);
    const rows = await this.repository.listAwaiting();
    const sorted = [...rows].sort(
      (a, b) => forwardedTime(a) - forwardedTime(b),
    );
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

import { describe, expect, it, vi } from "vitest";

import type { Role } from "../../shared/database/generated/enums.js";
import type { ErpSendSession } from "../../shared/erp/erp-orders.js";
import { OrderSendService } from "./order-send.service.js";
import type {
  HistoryEntry,
  OrderSendRepository,
  SendChange,
  SendState,
} from "./order-send.service.js";

// Invented identifiers, used only by this in-memory fake.
const SELLER_ID = "0b0f6d1e-6d1c-4c43-9a40-6a1f7c1d0001";
const OTHER_SELLER_ID = "0b0f6d1e-6d1c-4c43-9a40-6a1f7c1d0002";
const MANAGER_ID = "0b0f6d1e-6d1c-4c43-9a40-6a1f7c1d0003";
const FINANCE_ID = "0b0f6d1e-6d1c-4c43-9a40-6a1f7c1d0004";
const ORDER_ID = "0b0f6d1e-6d1c-4c43-9a40-6a1f7c1d0010";

const seller = { id: SELLER_ID, role: "SELLER" as Role };
const otherSeller = { id: OTHER_SELLER_ID, role: "SELLER" as Role };
const manager = { id: MANAGER_ID, role: "MANAGER" as Role };
const finance = { id: FINANCE_ID, role: "FINANCE" as Role };

function entry(
  previousStatus: HistoryEntry["previousStatus"],
  nextStatus: HistoryEntry["nextStatus"],
): HistoryEntry {
  return {
    previousStatus,
    nextStatus,
    actorId: FINANCE_ID,
    occurredAt: new Date(),
    reason: null,
  };
}

const approvedBeforeSending = [
  entry("DRAFT", "AWAITING_FINANCE"),
  entry("AWAITING_FINANCE", "APPROVED"),
];

const approvedAndFailed = [
  ...approvedBeforeSending,
  entry("APPROVED", "SENDING"),
  entry("SENDING", "SEND_ERROR"),
];

const sentWithoutApproval = [
  entry("DRAFT", "SENDING"),
  entry("SENDING", "SEND_ERROR"),
];

function orderState(overrides: Partial<SendState> = {}): SendState {
  return {
    id: ORDER_ID,
    status: "SEND_ERROR",
    totalCents: 15_000,
    erpOrderNumber: null,
    erpTotalCents: null,
    erpPriceDiffers: false,
    sendAttempt: 1,
    sendClaimedAt: null,
    dispatchedAt: null,
    priceReview: null,
    sendOutcome: { code: "order-send-unavailable" },
    customer: { erpId: "C-001", sellerId: SELLER_ID },
    items: [
      {
        id: "item-1",
        productId: "product-1",
        quantity: 15,
        unitPriceCents: 1_000,
        product: { erpId: "P-001" },
      },
    ],
    statusHistory: approvedAndFailed,
    ...overrides,
  };
}

// Applies each change as the database would, and keeps what was written.
function setup(initial: SendState) {
  let state = initial;
  const writes: SendChange[] = [];
  const repository: OrderSendRepository = {
    read: () => Promise.resolve(state),
    change: <T>(
      _orderId: string,
      decide: (current: SendState) => { change?: SendChange; value: T },
    ) => {
      const { change, value } = decide(state);
      if (change) {
        writes.push(change);
        state = {
          ...state,
          ...change.data,
          statusHistory: change.history
            ? [...state.statusHistory, change.history]
            : state.statusHistory,
        };
      }
      return Promise.resolve({ state, value });
    },
  };
  // The ERP is the external dependency; any request on it is a failure here.
  const session = {
    reads: {},
    canPost: vi.fn(() => true),
    postOrder: vi.fn(),
  };
  const openErpSession = vi.fn(() => session as unknown as ErpSendSession);
  const service = new OrderSendService(repository, openErpSession);
  return { service, session, writes, current: () => state };
}

async function problemOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { status: number; type?: string };
  }
  throw new Error("Expected a problem.");
}

describe("financeApproved in the send result", () => {
  it.each(["APPROVED", "SENDING", "SEND_ERROR"] as const)(
    "is true for the seller reading an approved order in %s",
    async (status) => {
      const { service } = setup(
        orderState({
          status,
          statusHistory:
            status === "APPROVED" ? approvedBeforeSending : approvedAndFailed,
        }),
      );

      const result = await service.readStatus(seller, ORDER_ID);

      expect(result).toMatchObject({ status, financeApproved: true });
    },
  );

  it("is false for an order that a seller sent without approval", async () => {
    const { service } = setup(
      orderState({ statusHistory: sentWithoutApproval }),
    );

    const result = await service.readStatus(seller, ORDER_ID);

    expect(result).toMatchObject({
      status: "SEND_ERROR",
      financeApproved: false,
    });
  });

  it("is false once a return to DRAFT voided the approval", async () => {
    const { service } = setup(
      orderState({
        status: "DRAFT",
        sendOutcome: null,
        statusHistory: [...approvedAndFailed, entry("SEND_ERROR", "DRAFT")],
      }),
    );

    const result = await service.readStatus(seller, ORDER_ID);

    expect(result).toMatchObject({ status: "DRAFT", financeApproved: false });
  });

  it("stays true after the approved order reached the ERP, and the seller send still answers the state", async () => {
    const { service, session, writes } = setup(
      orderState({
        status: "SENT_TO_ERP",
        sendOutcome: null,
        erpOrderNumber: 7,
        statusHistory: [
          ...approvedBeforeSending,
          entry("APPROVED", "SENDING"),
          entry("SENDING", "SENT_TO_ERP"),
        ],
      }),
    );

    const result = await service.send(seller, ORDER_ID, {});

    expect(result).toMatchObject({
      status: "SENT_TO_ERP",
      erpOrderNumber: 7,
      financeApproved: true,
    });
    expect(writes).toEqual([]);
    expect(session.postOrder).not.toHaveBeenCalled();
  });

  it("is reported when finance resumes an order whose lease is active", async () => {
    const { service, session } = setup(
      orderState({
        status: "SENDING",
        sendOutcome: null,
        sendClaimedAt: new Date(),
        statusHistory: [...approvedBeforeSending, entry("APPROVED", "SENDING")],
      }),
    );

    const result = await service.sendApproved(finance, ORDER_ID);

    expect(result).toMatchObject({
      status: "SENDING",
      nextAction: "wait",
      financeApproved: true,
    });
    expect(session.postOrder).not.toHaveBeenCalled();
  });
});

describe("a send by the seller or a manager of an approved order", () => {
  const sending = [...approvedBeforeSending, entry("APPROVED", "SENDING")];
  const cases = [
    ["APPROVED", "APPROVED", approvedBeforeSending, null],
    ["SENDING with an expired lease", "SENDING", sending, null],
    ["SENDING with an active lease", "SENDING", sending, new Date()],
    ["SEND_ERROR", "SEND_ERROR", approvedAndFailed, null],
  ] as const;

  describe.each([
    ["seller", seller],
    ["manager", manager],
  ])("by a %s", (_label, actor) => {
    it.each(cases)(
      "is refused with order-finance-resend in %s",
      async (_label, status, statusHistory, sendClaimedAt) => {
        const initial = orderState({
          status,
          statusHistory: [...statusHistory],
          sendClaimedAt,
          sendOutcome:
            status === "SEND_ERROR" ? { code: "order-send-unavailable" } : null,
        });
        const { service, session, writes, current } = setup(initial);

        const problem = await problemOf(service.send(actor, ORDER_ID, {}));

        expect(problem.status).toBe(409);
        expect(problem.type).toBe("urn:distrilux:problem:order-finance-resend");
        expect(writes).toEqual([]);
        expect(current()).toEqual(initial);
        expect(session.postOrder).not.toHaveBeenCalled();
      },
    );
  });

  it("still answers another seller's order like a missing one", async () => {
    const { service } = setup(orderState());

    const problem = await problemOf(service.send(otherSeller, ORDER_ID, {}));

    expect(problem.status).toBe(404);
  });
});

describe("sendApproved", () => {
  it("surfaces a refusal that is not an outcome of the send", async () => {
    // A concurrent change left the approved order in a status no send claims.
    const initial = orderState({
      status: "REJECTED",
      sendOutcome: null,
      statusHistory: [...approvedBeforeSending],
    });
    const { service, session, writes } = setup(initial);

    const problem = await problemOf(service.sendApproved(finance, ORDER_ID));

    expect(problem.status).toBe(409);
    expect(problem.type).toBe("urn:distrilux:problem:order-not-editable");
    expect(writes).toEqual([]);
    expect(session.postOrder).not.toHaveBeenCalled();
  });
});

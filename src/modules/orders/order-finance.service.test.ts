import { describe, expect, it, vi } from "vitest";

import type { Role } from "../../shared/database/generated/enums.js";
import { draftRevisionOf } from "./draft-revision.js";
import type {
  FinanceQueueRow,
  OrderFinanceRepository,
} from "./order-finance.service.js";
import { OrderFinanceService } from "./order-finance.service.js";
import type { StoredOutcome } from "./order-send.schemas.js";
import type { CreditCheck } from "./orders.schemas.js";
import { isFinanceApproved } from "./order-send.service.js";
import type {
  HistoryEntry,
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

const insufficientCredit: StoredOutcome = {
  code: "order-credit-blocked",
  creditDecision: {
    kind: "insufficient-credit",
    excessCents: 5_000,
    totalCents: 15_000,
    availableCreditCents: 10_000,
  },
};

function orderState(overrides: Partial<SendState> = {}): SendState {
  return {
    id: ORDER_ID,
    status: "DRAFT",
    totalCents: 15_000,
    erpOrderNumber: null,
    erpTotalCents: null,
    erpPriceDiffers: false,
    sendAttempt: 1,
    sendClaimedAt: null,
    dispatchedAt: null,
    priceReview: null,
    sendOutcome: insufficientCredit,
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
    statusHistory: [],
    ...overrides,
  };
}

// Applies each change as the database would, and keeps what was written.
function createRepository(initial: SendState | null) {
  let state = initial;
  const fields: Record<string, unknown>[] = [];
  const history: HistoryEntry[] = [];
  const queue: FinanceQueueRow[] = [];
  const repository: OrderFinanceRepository = {
    change: <T>(
      _orderId: string,
      decide: (current: SendState) => { change?: SendChange; value: T },
    ) => {
      if (!state) {
        return Promise.resolve(null);
      }
      const { change, value } = decide(state);
      if (change?.data) {
        fields.push(change.data);
        state = { ...state, ...change.data };
      }
      if (change?.history) {
        history.push(change.history);
        state = {
          ...state,
          statusHistory: [...state.statusHistory, change.history],
        };
      }
      return Promise.resolve({ state, value });
    },
    read: () => Promise.resolve(state),
    listQueue: () => Promise.resolve(queue),
  };
  return {
    repository,
    fields,
    history,
    queue,
    current: () => state,
  };
}

function createSender() {
  return {
    sendApproved: vi.fn((_actor: unknown, orderId: string) =>
      Promise.resolve({ orderId, status: "SENT_TO_ERP" }),
    ),
  };
}

// The current ERP credit, an external dependency; it allows by default.
function createCreditCheck(answer: CreditCheck = { kind: "allowed" }) {
  return vi.fn((_order: { customerErpId: string; totalCents: number }) =>
    Promise.resolve(answer),
  );
}

function setup(
  initial: SendState | null = orderState(),
  credit = createCreditCheck(),
) {
  const store = createRepository(initial);
  const sender = createSender();
  const service = new OrderFinanceService(
    store.repository,
    sender as unknown as ConstructorParameters<typeof OrderFinanceService>[1],
    credit,
  );
  return { ...store, sender, credit, service };
}

async function problemOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error as { status: number; type?: string };
  }
  throw new Error("Expected a problem.");
}

const revision = draftRevisionOf(orderState());

describe("OrderFinanceService.forward", () => {
  it("moves a credit-blocked draft to AWAITING_FINANCE with the justification and history", async () => {
    const { service, fields, history, current } = setup();

    const result = await service.forward(seller, ORDER_ID, {
      draftRevision: revision,
      justification: "Customer pays on Friday",
    });

    expect(result).toEqual({
      orderId: ORDER_ID,
      status: "AWAITING_FINANCE",
      justification: "Customer pays on Friday",
    });
    expect(fields).toEqual([
      { status: "AWAITING_FINANCE", justification: "Customer pays on Friday" },
    ]);
    expect(history).toEqual([
      {
        previousStatus: "DRAFT",
        nextStatus: "AWAITING_FINANCE",
        actorId: SELLER_ID,
        occurredAt: expect.any(Date) as Date,
        reason: "finance-forwarded",
      },
    ]);
    expect(current()?.status).toBe("AWAITING_FINANCE");
  });

  it("lets a manager forward any blocked draft", async () => {
    const { service, history } = setup();

    await service.forward(manager, ORDER_ID, {
      draftRevision: revision,
      justification: "Approved by the commercial area",
    });

    expect(history[0]?.actorId).toBe(MANAGER_ID);
  });

  it.each<[string, Partial<SendState>]>([
    ["a draft without a refusal", { sendOutcome: null }],
    [
      "a draft refused for another reason",
      { sendOutcome: { code: "order-send-unavailable" } },
    ],
    [
      "a block for an inactive customer",
      {
        sendOutcome: {
          code: "order-credit-blocked",
          creditDecision: {
            kind: "customer-not-active",
            customerStatus: "INACTIVE",
          },
        },
      },
    ],
    ["an order already waiting", { status: "AWAITING_FINANCE" }],
    ["a rejected order", { status: "REJECTED" }],
    ["an order sent to the ERP", { status: "SENT_TO_ERP" }],
  ])("refuses to forward %s", async (_case, overrides) => {
    const { service, fields, history } = setup(orderState(overrides));

    const problem = await problemOf(
      service.forward(seller, ORDER_ID, {
        draftRevision: revision,
        justification: "Please",
      }),
    );

    expect(problem.status).toBe(409);
    expect(problem.type).toMatch(/order-not-forwardable$/);
    expect(fields).toEqual([]);
    expect(history).toEqual([]);
  });

  it("uses a stored refusal without consulting the ERP", async () => {
    const { service, credit } = setup();

    await service.forward(seller, ORDER_ID, {
      draftRevision: revision,
      justification: "Please",
    });

    expect(credit).not.toHaveBeenCalled();
  });

  it("forwards a draft blocked only by the synchronized credit after the ERP confirms the excess", async () => {
    const decision =
      insufficientCredit.code === "order-credit-blocked"
        ? insufficientCredit.creditDecision
        : null;
    const credit = createCreditCheck(decision as CreditCheck);
    const {
      service,
      credit: check,
      fields,
      history,
    } = setup(orderState({ sendOutcome: null }), credit);

    const result = await service.forward(seller, ORDER_ID, {
      draftRevision: revision,
      justification: "Please",
    });

    expect(result.status).toBe("AWAITING_FINANCE");
    expect(check).toHaveBeenCalledWith({
      customerErpId: "C-001",
      totalCents: 15_000,
    });
    expect(fields).toEqual([
      {
        status: "AWAITING_FINANCE",
        justification: "Please",
        sendOutcome: insufficientCredit,
      },
    ]);
    expect(history).toHaveLength(1);
  });

  it("refuses a draft whose current ERP credit shows an inactive customer", async () => {
    const { service, history } = setup(
      orderState({ sendOutcome: null }),
      createCreditCheck({
        kind: "customer-not-active",
        customerStatus: "INACTIVE",
      }),
    );

    const problem = await problemOf(
      service.forward(seller, ORDER_ID, {
        draftRevision: revision,
        justification: "Please",
      }),
    );

    expect(problem.status).toBe(409);
    expect(problem.type).toMatch(/order-not-forwardable$/);
    expect(history).toEqual([]);
  });

  it("answers 503 when the current ERP credit cannot be checked", async () => {
    const { service, history } = setup(
      orderState({ sendOutcome: null }),
      createCreditCheck({ kind: "unavailable" }),
    );

    const problem = await problemOf(
      service.forward(seller, ORDER_ID, {
        draftRevision: revision,
        justification: "Please",
      }),
    );

    expect(problem.status).toBe(503);
    expect(problem.type).toMatch(/order-credit-unavailable$/);
    expect(history).toEqual([]);
  });

  it("refuses a revision that differs from the current draft", async () => {
    const { service, history } = setup();

    const problem = await problemOf(
      service.forward(seller, ORDER_ID, {
        draftRevision: "another-revision",
        justification: "Please",
      }),
    );

    expect(problem.status).toBe(409);
    expect(problem.type).toMatch(/order-draft-changed$/);
    expect(history).toEqual([]);
  });

  it("answers another seller's order like a missing one", async () => {
    const { service, history } = setup();

    const problem = await problemOf(
      service.forward(otherSeller, ORDER_ID, {
        draftRevision: revision,
        justification: "Please",
      }),
    );

    expect(problem.status).toBe(404);
    expect(history).toEqual([]);
  });

  it("answers a missing order with 404", async () => {
    const { service } = setup(null);

    const problem = await problemOf(
      service.forward(seller, ORDER_ID, {
        draftRevision: revision,
        justification: "Please",
      }),
    );

    expect(problem.status).toBe(404);
  });

  it.each(["FINANCE", "ADMIN"] as const)("refuses a %s user", async (role) => {
    const { service, history } = setup();

    const problem = await problemOf(
      service.forward({ id: FINANCE_ID, role }, ORDER_ID, {
        draftRevision: revision,
        justification: "Please",
      }),
    );

    expect(problem.status).toBe(403);
    expect(history).toEqual([]);
  });
});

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

// The history of an order that finance approved and that is now in `status`.
function approvedHistory(status: SendState["status"]): HistoryEntry[] {
  return [
    entry("DRAFT", "AWAITING_FINANCE"),
    entry("AWAITING_FINANCE", "APPROVED"),
    ...(status === "APPROVED" ? [] : [entry("APPROVED", "SENDING")]),
    ...(status === "SEND_ERROR" ? [entry("SENDING", "SEND_ERROR")] : []),
  ];
}

describe("OrderFinanceService.approve", () => {
  it("records the approval by finance and submits through the send flow", async () => {
    const { service, sender, fields, history } = setup(
      orderState({ status: "AWAITING_FINANCE" }),
    );

    const result = await service.approve(finance, ORDER_ID);

    expect(fields).toEqual([{ status: "APPROVED" }]);
    expect(history).toEqual([
      {
        previousStatus: "AWAITING_FINANCE",
        nextStatus: "APPROVED",
        actorId: FINANCE_ID,
        occurredAt: expect.any(Date) as Date,
        reason: "finance-approved",
      },
    ]);
    expect(sender.sendApproved).toHaveBeenCalledTimes(1);
    expect(sender.sendApproved).toHaveBeenCalledWith(finance, ORDER_ID);
    expect(result).toEqual({ orderId: ORDER_ID, status: "SENT_TO_ERP" });
  });

  it("resumes the submission of an order left in APPROVED without a new approval", async () => {
    const { service, sender, history } = setup(
      orderState({ status: "APPROVED" }),
    );

    await service.approve(finance, ORDER_ID);

    expect(history).toEqual([]);
    expect(sender.sendApproved).toHaveBeenCalledTimes(1);
  });

  it.each(["SENDING", "SEND_ERROR"] as const)(
    "resumes an approved order in %s without a new approval entry",
    async (status) => {
      const { service, sender, history, fields } = setup(
        orderState({ status, statusHistory: approvedHistory(status) }),
      );

      await service.approve(finance, ORDER_ID);

      expect(fields).toEqual([]);
      expect(history).toEqual([]);
      expect(sender.sendApproved).toHaveBeenCalledTimes(1);
      expect(sender.sendApproved).toHaveBeenCalledWith(finance, ORDER_ID);
    },
  );

  it("resumes an approved order in APPROVED that already has its approval entry", async () => {
    const { service, sender, history } = setup(
      orderState({
        status: "APPROVED",
        statusHistory: approvedHistory("APPROVED"),
      }),
    );

    await service.approve(finance, ORDER_ID);

    expect(history).toEqual([]);
    expect(sender.sendApproved).toHaveBeenCalledTimes(1);
  });

  it("refuses an order in SEND_ERROR that a seller sent without approval", async () => {
    const { service, sender, history } = setup(
      orderState({
        status: "SEND_ERROR",
        statusHistory: [
          entry("DRAFT", "SENDING"),
          entry("SENDING", "SEND_ERROR"),
        ],
      }),
    );

    const problem = await problemOf(service.approve(finance, ORDER_ID));

    expect(problem.status).toBe(409);
    expect(problem.type).toMatch(/order-not-awaiting-finance$/);
    expect(history).toEqual([]);
    expect(sender.sendApproved).not.toHaveBeenCalled();
  });

  it("refuses an order in SEND_ERROR whose approval a return to DRAFT voided", async () => {
    const { service, sender } = setup(
      orderState({
        status: "SEND_ERROR",
        statusHistory: [
          entry("AWAITING_FINANCE", "APPROVED"),
          entry("SENDING", "DRAFT"),
          entry("DRAFT", "SENDING"),
          entry("SENDING", "SEND_ERROR"),
        ],
      }),
    );

    const problem = await problemOf(service.approve(finance, ORDER_ID));

    expect(problem.status).toBe(409);
    expect(problem.type).toMatch(/order-not-awaiting-finance$/);
    expect(sender.sendApproved).not.toHaveBeenCalled();
  });

  it.each([
    "DRAFT",
    "REJECTED",
    "SENDING",
    "SENT_TO_ERP",
    "SEND_ERROR",
  ] as const)("refuses an order in %s without an approval", async (status) => {
    const { service, sender, history } = setup(orderState({ status }));

    const problem = await problemOf(service.approve(finance, ORDER_ID));

    expect(problem.status).toBe(409);
    expect(problem.type).toMatch(/order-not-awaiting-finance$/);
    expect(history).toEqual([]);
    expect(sender.sendApproved).not.toHaveBeenCalled();
  });

  it.each(["SELLER", "MANAGER", "ADMIN"] as const)(
    "refuses a %s user",
    async (role) => {
      const { service, sender, history } = setup(
        orderState({ status: "AWAITING_FINANCE" }),
      );

      const problem = await problemOf(
        service.approve({ id: SELLER_ID, role }, ORDER_ID),
      );

      expect(problem.status).toBe(403);
      expect(history).toEqual([]);
      expect(sender.sendApproved).not.toHaveBeenCalled();
    },
  );

  it("answers a missing order with 404", async () => {
    const { service, sender } = setup(null);

    const problem = await problemOf(service.approve(finance, ORDER_ID));

    expect(problem.status).toBe(404);
    expect(sender.sendApproved).not.toHaveBeenCalled();
  });
});

describe("OrderFinanceService.reject", () => {
  it("records the reason and moves the order to REJECTED", async () => {
    const { service, fields, history } = setup(
      orderState({ status: "AWAITING_FINANCE" }),
    );

    const result = await service.reject(finance, ORDER_ID, {
      reason: "Customer has overdue invoices",
    });

    expect(result).toEqual({
      orderId: ORDER_ID,
      status: "REJECTED",
      rejectionReason: "Customer has overdue invoices",
    });
    expect(fields).toEqual([
      { status: "REJECTED", rejectionReason: "Customer has overdue invoices" },
    ]);
    expect(history).toEqual([
      {
        previousStatus: "AWAITING_FINANCE",
        nextStatus: "REJECTED",
        actorId: FINANCE_ID,
        occurredAt: expect.any(Date) as Date,
        reason: "finance-rejected",
      },
    ]);
  });

  it.each(["DRAFT", "APPROVED", "REJECTED", "SENT_TO_ERP"] as const)(
    "refuses an order in %s",
    async (status) => {
      const { service, history } = setup(orderState({ status }));

      const problem = await problemOf(
        service.reject(finance, ORDER_ID, { reason: "No" }),
      );

      expect(problem.status).toBe(409);
      expect(problem.type).toMatch(/order-not-awaiting-finance$/);
      expect(history).toEqual([]);
    },
  );

  it.each(["SELLER", "MANAGER", "ADMIN"] as const)(
    "refuses a %s user",
    async (role) => {
      const { service, history } = setup(
        orderState({ status: "AWAITING_FINANCE" }),
      );

      const problem = await problemOf(
        service.reject({ id: SELLER_ID, role }, ORDER_ID, { reason: "No" }),
      );

      expect(problem.status).toBe(403);
      expect(history).toEqual([]);
    },
  );
});

describe("OrderFinanceService.queue", () => {
  const forwardedAt = (iso: string) => ({
    occurredAt: new Date(iso),
    actor: { id: SELLER_ID, name: "Ana Souza" },
  });

  function row(id: string, iso: string): FinanceQueueRow {
    return {
      id,
      status: "AWAITING_FINANCE",
      sendClaimedAt: null,
      dispatchedAt: null,
      latestDecision: null,
      totalCents: 15_000,
      justification: "Customer pays on Friday",
      sendOutcome: insufficientCredit,
      customer: { id: "customer-1", erpId: "C-001", name: "Loja Centro" },
      seller: { id: SELLER_ID, name: "Ana Souza" },
      forwarded: forwardedAt(iso),
    };
  }

  it("lists the waiting orders, the first forwarded at the top, with the credit snapshot", async () => {
    const { service, queue } = setup();
    queue.push(
      row("order-late", "2026-12-09T15:00:00.000Z"),
      row("order-early", "2026-12-09T09:00:00.000Z"),
    );

    const result = await service.queue(finance);

    expect(result.orders.map((order) => order.id)).toEqual([
      "order-early",
      "order-late",
    ]);
    expect(result.orders[0]).toEqual({
      id: "order-early",
      status: "AWAITING_FINANCE",
      nextAction: "none",
      customer: { id: "customer-1", erpId: "C-001", name: "Loja Centro" },
      seller: { id: SELLER_ID, name: "Ana Souza" },
      totalCents: 15_000,
      availableCreditCents: 10_000,
      excessCents: 5_000,
      justification: "Customer pays on Friday",
      forwardedAt: "2026-12-09T09:00:00.000Z",
      forwardedBy: { id: SELLER_ID, name: "Ana Souza" },
    });
  });

  it("answers an empty list when nothing waits", async () => {
    const { service } = setup();

    await expect(service.queue(finance)).resolves.toEqual({ orders: [] });
  });

  it.each(["SELLER", "MANAGER", "ADMIN"] as const)(
    "refuses a %s user",
    async (role) => {
      const { service } = setup();

      const problem = await problemOf(service.queue({ id: SELLER_ID, role }));

      expect(problem.status).toBe(403);
    },
  );
});

describe("OrderFinanceService.queue with approved orders", () => {
  const NOW = new Date("2026-12-11T12:00:00.000Z");
  const at = (iso: string) => new Date(iso);

  function approvedRow(
    id: string,
    forwardedIso: string,
    overrides: Partial<FinanceQueueRow> = {},
  ): FinanceQueueRow {
    return {
      id,
      status: "SEND_ERROR",
      sendClaimedAt: at("2026-12-11T11:00:00.000Z"),
      dispatchedAt: null,
      latestDecision: "APPROVED",
      totalCents: 15_000,
      justification: "Customer pays on Friday",
      sendOutcome: { code: "order-send-unavailable" },
      customer: { id: "customer-1", erpId: "C-001", name: "Loja Centro" },
      seller: { id: SELLER_ID, name: "Ana Souza" },
      forwarded: {
        occurredAt: at(forwardedIso),
        actor: { id: SELLER_ID, name: "Ana Souza" },
      },
      ...overrides,
    };
  }

  async function entryOf(row: FinanceQueueRow) {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      const { service, queue } = setup();
      queue.push(row);
      const result = await service.queue(finance);
      return result.orders[0];
    } finally {
      vi.useRealTimers();
    }
  }

  it("shows an approved order in SEND_ERROR to retry, with the credit values cleared", async () => {
    const result = await entryOf(
      approvedRow("order-1", "2026-12-09T09:00:00.000Z"),
    );

    expect(result).toMatchObject({
      id: "order-1",
      status: "SEND_ERROR",
      nextAction: "retry-send",
      totalCents: 15_000,
      availableCreditCents: null,
      excessCents: null,
      justification: "Customer pays on Friday",
      forwardedAt: "2026-12-09T09:00:00.000Z",
    });
  });

  it("asks to reconcile when the ERP may already hold the order", async () => {
    const result = await entryOf(
      approvedRow("order-1", "2026-12-09T09:00:00.000Z", {
        dispatchedAt: at("2026-12-11T10:59:00.000Z"),
        sendClaimedAt: at("2026-12-11T10:59:00.000Z"),
      }),
    );

    expect(result).toMatchObject({
      status: "SEND_ERROR",
      nextAction: "reconcile",
    });
  });

  it("asks to wait while a submission holds an active lease", async () => {
    const result = await entryOf(
      approvedRow("order-1", "2026-12-09T09:00:00.000Z", {
        status: "SENDING",
        sendClaimedAt: at("2026-12-11T11:59:30.000Z"),
        dispatchedAt: at("2026-12-11T11:59:30.000Z"),
        sendOutcome: null,
      }),
    );

    expect(result).toMatchObject({ status: "SENDING", nextAction: "wait" });
  });

  it("asks to reconcile an interrupted SENDING with an expired lease and a marker", async () => {
    const result = await entryOf(
      approvedRow("order-1", "2026-12-09T09:00:00.000Z", {
        status: "SENDING",
        sendClaimedAt: at("2026-12-11T11:58:00.000Z"),
        dispatchedAt: at("2026-12-11T11:58:00.000Z"),
        sendOutcome: null,
      }),
    );

    expect(result).toMatchObject({
      status: "SENDING",
      nextAction: "reconcile",
    });
  });

  it("asks to retry an interrupted APPROVED order", async () => {
    const result = await entryOf(
      approvedRow("order-1", "2026-12-09T09:00:00.000Z", {
        status: "APPROVED",
        sendClaimedAt: null,
        sendOutcome: insufficientCredit,
      }),
    );

    expect(result).toMatchObject({
      status: "APPROVED",
      nextAction: "retry-send",
      availableCreditCents: 10_000,
      excessCents: 5_000,
    });
  });

  it("leaves out sent orders, unapproved send errors and voided approvals", async () => {
    const { service, queue } = setup();
    queue.push(
      approvedRow("order-sent", "2026-12-09T09:00:00.000Z", {
        status: "SENT_TO_ERP",
        sendOutcome: null,
      }),
      approvedRow("order-unapproved", "2026-12-09T10:00:00.000Z", {
        latestDecision: null,
      }),
      approvedRow("order-voided", "2026-12-09T11:00:00.000Z", {
        latestDecision: "DRAFT",
      }),
      approvedRow("order-approved", "2026-12-09T12:00:00.000Z"),
    );

    const result = await service.queue(finance);

    expect(result.orders.map((order) => order.id)).toEqual(["order-approved"]);
  });

  it("lists waiting and approved orders together, the oldest forward first", async () => {
    const { service, queue } = setup();
    queue.push(
      approvedRow("order-approved-late", "2026-12-09T15:00:00.000Z"),
      {
        ...approvedRow("order-waiting", "2026-12-09T12:00:00.000Z"),
        status: "AWAITING_FINANCE",
        latestDecision: null,
        sendClaimedAt: null,
        sendOutcome: insufficientCredit,
      },
      approvedRow("order-approved-early", "2026-12-09T08:00:00.000Z"),
    );

    const result = await service.queue(finance);

    expect(
      result.orders.map(({ id, status, nextAction }) => ({
        id,
        status,
        nextAction,
      })),
    ).toEqual([
      {
        id: "order-approved-early",
        status: "SEND_ERROR",
        nextAction: "retry-send",
      },
      { id: "order-waiting", status: "AWAITING_FINANCE", nextAction: "none" },
      {
        id: "order-approved-late",
        status: "SEND_ERROR",
        nextAction: "retry-send",
      },
    ]);
  });
});

// A pending price review, as the send flow stores it after the ERP prices moved.
const pendingReview = {
  confirmationId: "confirmation-1",
  items: [
    {
      productId: "0b0f6d1e-6d1c-4c43-9a40-6a1f7c1d0020",
      oldUnitPriceCents: 900,
      newUnitPriceCents: 1_000,
    },
  ],
};

// A body with a field the current type does not know yet (Red phase).
function forwardBodyWith(priceConfirmationId?: string) {
  return {
    draftRevision: draftRevisionOf(orderState({ priceReview: pendingReview })),
    justification: "Customer pays on Friday",
    ...(priceConfirmationId === undefined ? {} : { priceConfirmationId }),
  };
}

describe("OrderFinanceService.forward with the submission checks", () => {
  it.each([
    ["no confirmation", undefined],
    ["a different confirmation", "confirmation-other"],
  ])(
    "refuses a draft with a pending price review and %s",
    async (_name, confirmation) => {
      const { service, history, fields } = setup(
        orderState({ priceReview: pendingReview }),
      );

      const problem = await problemOf(
        service.forward(seller, ORDER_ID, forwardBodyWith(confirmation)),
      );

      expect(problem).toMatchObject({
        status: 409,
        type: "urn:distrilux:problem:order-price-changed",
      });
      expect(fields).toEqual([]);
      expect(history).toEqual([]);
    },
  );

  it("forwards with the matching confirmation and clears the pending review", async () => {
    const { service, fields, current } = setup(
      orderState({ priceReview: pendingReview }),
    );

    await service.forward(
      seller,
      ORDER_ID,
      forwardBodyWith(pendingReview.confirmationId),
    );

    expect(fields).toEqual([
      {
        status: "AWAITING_FINANCE",
        justification: "Customer pays on Friday",
        priceReview: null,
      },
    ]);
    expect(current()?.priceReview).toBeNull();
  });

  it.each<[string, Partial<SendState>]>([
    ["no items", { items: [], totalCents: 0 }],
    [
      "a quantity above the submission range",
      {
        items: [
          {
            id: "item-1",
            productId: "product-1",
            quantity: 10_000,
            unitPriceCents: 1_000,
            product: { erpId: "P-001" },
          },
        ],
      },
    ],
    [
      "a quantity below the submission range",
      {
        items: [
          {
            id: "item-1",
            productId: "product-1",
            quantity: 0,
            unitPriceCents: 1_000,
            product: { erpId: "P-001" },
          },
        ],
      },
    ],
  ])("refuses a blocked draft with %s", async (_name, overrides) => {
    const state = orderState(overrides);
    const { service, history } = setup(state);

    const problem = await problemOf(
      service.forward(seller, ORDER_ID, {
        draftRevision: draftRevisionOf(state),
        justification: "Please",
      }),
    );

    expect(problem).toMatchObject({
      status: 409,
      type: "urn:distrilux:problem:order-not-forwardable",
    });
    expect(history).toEqual([]);
  });

  it("refuses when a concurrent submission replaced the stored block under the lock", async () => {
    const { service, repository, history, current } = setup();
    const change = repository.change;
    repository.change = (orderId, decide) =>
      change(orderId, (state) =>
        decide({ ...state, sendOutcome: { code: "order-send-unavailable" } }),
      );

    const problem = await problemOf(
      service.forward(seller, ORDER_ID, {
        draftRevision: revision,
        justification: "Please",
      }),
    );

    expect(problem).toMatchObject({
      status: 409,
      type: "urn:distrilux:problem:order-not-forwardable",
    });
    expect(history).toEqual([]);
    expect(current()?.status).toBe("DRAFT");
  });
});

describe("OrderFinanceService.forward with a current-credit block", () => {
  it.each<[string, StoredOutcome]>([
    ["a send failure", { code: "order-send-unavailable" }],
    [
      "an inactive customer",
      {
        code: "order-credit-blocked",
        creditDecision: {
          kind: "customer-not-active",
          customerStatus: "INACTIVE",
        },
      },
    ],
  ])(
    "refuses when a concurrent submission stored %s under the lock",
    async (_name, replaced) => {
      const state = orderState({ sendOutcome: null });
      const { service, repository, history, current } = setup(
        state,
        createCreditCheck({
          kind: "insufficient-credit",
          excessCents: 5_000,
          totalCents: 15_000,
          availableCreditCents: 10_000,
        }),
      );
      const change = repository.change;
      repository.change = (orderId, decide) =>
        change(orderId, (locked) =>
          decide({ ...locked, sendOutcome: replaced }),
        );

      const problem = await problemOf(
        service.forward(seller, ORDER_ID, {
          draftRevision: draftRevisionOf(state),
          justification: "Please",
        }),
      );

      expect(problem).toMatchObject({
        status: 409,
        type: "urn:distrilux:problem:order-not-forwardable",
      });
      expect(history).toEqual([]);
      expect(current()?.status).toBe("DRAFT");
    },
  );
});

describe("isFinanceApproved", () => {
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

  it("is true when the approval is newer than the last draft", () => {
    expect(
      isFinanceApproved(
        orderState({
          statusHistory: [
            entry("DRAFT", "AWAITING_FINANCE"),
            entry("AWAITING_FINANCE", "APPROVED"),
          ],
        }),
      ),
    ).toBe(true);
  });

  it("is false when a return to DRAFT is newer than the approval", () => {
    expect(
      isFinanceApproved(
        orderState({
          statusHistory: [
            entry("AWAITING_FINANCE", "APPROVED"),
            entry("APPROVED", "SENDING"),
            entry("SENDING", "DRAFT"),
          ],
        }),
      ),
    ).toBe(false);
  });

  it("is false without any approval", () => {
    expect(isFinanceApproved(orderState())).toBe(false);
  });

  it("is kept across APPROVED, SENDING and SEND_ERROR", () => {
    expect(
      isFinanceApproved(
        orderState({
          statusHistory: [
            entry("AWAITING_FINANCE", "APPROVED"),
            entry("APPROVED", "SENDING"),
            entry("SENDING", "SEND_ERROR"),
          ],
        }),
      ),
    ).toBe(true);
  });
});

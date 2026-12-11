import { createHash, randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  customerData,
  orderData,
  productData,
  userData,
} from "../../tests/support/data-factories.js";
import { createFakeOrderErp } from "../../tests/support/fake-order-erp.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Invented data that exists only inside the isolated test database and app. The
// ERP is simulated at `fetch`; the API and PostgreSQL are real.
const ORDERS = "/api/v1/orders";
const DOMAIN_PROBLEM = "urn:distrilux:problem:";
// The order totals 2 x R$ 100,00 against a limit of R$ 150,00.
const UNIT_PRICE_CENTS = 10_000;
const LIMIT_CENTS = 15_000;
// Leaves the field out of the request body.
const MISSING = Symbol("missing");

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;
let erp: ReturnType<typeof createFakeOrderErp>;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers", "products" CASCADE',
  );
  erp = createFakeOrderErp();
  vi.spyOn(globalThis, "fetch").mockImplementation(erp.fetch);
  app = createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    erpSyncService: {
      startRun: vi.fn(),
      getStatus: vi.fn(),
      listRuns: vi.fn(),
      recoverInterruptedRuns: vi.fn(),
      waitForIdle: vi.fn(),
    },
  });
});

async function createUser(role: Role) {
  const user = await testDatabase.database.user.create({
    data: userData({ role }),
  });
  const token = randomBytes(32).toString("base64url");
  await testDatabase.database.session.create({
    data: {
      userId: user.id,
      tokenDigest: createHash("sha256").update(token).digest("hex"),
      lastUsedAt: new Date(),
    },
  });
  return { id: user.id, name: user.name, authorization: `Bearer ${token}` };
}

type Actor = Awaited<ReturnType<typeof createUser>>;

// A draft of 2 units at R$ 100,00 for a customer whose ERP limit is R$ 150,00.
async function arrangeDraft() {
  const seller = await createUser("SELLER");
  const customer = await testDatabase.database.customer.create({
    data: customerData({ sellerId: seller.id }),
  });
  erp.state.customers.set(customer.erpId, {
    limiteCreditoCentavos: LIMIT_CENTS,
  });
  const product = await testDatabase.database.product.create({
    data: productData({ listPriceCents: UNIT_PRICE_CENTS }),
  });
  erp.state.products.set(product.erpId, {
    price: UNIT_PRICE_CENTS,
    active: true,
  });
  const order = await testDatabase.database.order.create({
    data: {
      ...orderData({ sendKey: randomUUID(), totalCents: 2 * UNIT_PRICE_CENTS }),
      sellerId: seller.id,
      customerId: customer.id,
      items: {
        create: [
          {
            productId: product.id,
            quantity: 2,
            unitPriceCents: UNIT_PRICE_CENTS,
            subtotalCents: 2 * UNIT_PRICE_CENTS,
          },
        ],
      },
    },
  });
  return { seller, customer, order };
}

async function revisionOf(actor: Actor, orderId: string): Promise<string> {
  const response = await request(app)
    .get(`${ORDERS}/${orderId}`)
    .set("Authorization", actor.authorization);
  expect(response.status).toBe(200);
  return (response.body as { draftRevision: string }).draftRevision;
}

async function send(actor: Actor, orderId: string, body?: object) {
  return request(app)
    .post(`${ORDERS}/${orderId}/send`)
    .set("Authorization", actor.authorization)
    .send(body ?? { draftRevision: await revisionOf(actor, orderId) });
}

async function forward(
  actor: Actor,
  orderId: string,
  justification: unknown = "Customer pays on Friday",
  draftRevision?: string,
) {
  return request(app)
    .post(`${ORDERS}/${orderId}/forward`)
    .set("Authorization", actor.authorization)
    .send({
      draftRevision: draftRevision ?? (await revisionOf(actor, orderId)),
      ...(justification === MISSING ? {} : { justification }),
    });
}

function approve(actor: Actor, orderId: string) {
  return request(app)
    .post(`${ORDERS}/${orderId}/approve`)
    .set("Authorization", actor.authorization)
    .send({});
}

function reject(actor: Actor, orderId: string, reason?: unknown) {
  return request(app)
    .post(`${ORDERS}/${orderId}/reject`)
    .set("Authorization", actor.authorization)
    .send(reason === undefined ? {} : { reason });
}

function readQueue(actor: Actor) {
  return request(app)
    .get(`${ORDERS}/finance-queue`)
    .set("Authorization", actor.authorization);
}

function readTracked(actor: Actor, orderId: string) {
  return request(app)
    .get(`${ORDERS}/mine/${orderId}`)
    .set("Authorization", actor.authorization);
}

async function statusOf(orderId: string) {
  const order = await testDatabase.database.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { status: true, justification: true, rejectionReason: true },
  });
  return order;
}

async function historyOf(orderId: string) {
  return testDatabase.database.orderStatusHistory.findMany({
    where: { orderId },
    orderBy: [{ occurredAt: "asc" }, { sequence: "asc" }],
    select: {
      previousStatus: true,
      nextStatus: true,
      actorId: true,
      occurredAt: true,
      reason: true,
    },
  });
}

function countEntries(
  history: Awaited<ReturnType<typeof historyOf>>,
  nextStatus: string,
): number {
  return history.filter((entry) => entry.nextStatus === nextStatus).length;
}

// The entries from the finance approval on: the seller's first send attempt,
// blocked by credit, already moved the draft through SENDING before.
function sinceApproval(
  history: Awaited<ReturnType<typeof historyOf>>,
): Awaited<ReturnType<typeof historyOf>> {
  return history.slice(
    history.findIndex((entry) => entry.nextStatus === "APPROVED"),
  );
}

function saveItems(actor: Actor, orderId: string, items: object[]) {
  return request(app)
    .put(`${ORDERS}/${orderId}/items`)
    .set("Authorization", actor.authorization)
    .send({ items });
}

async function itemsOf(orderId: string) {
  return testDatabase.database.order.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      totalCents: true,
      items: {
        orderBy: { productId: "asc" },
        select: {
          productId: true,
          quantity: true,
          unitPriceCents: true,
          subtotalCents: true,
        },
      },
    },
  });
}

function expectProblem(
  response: request.Response,
  status: number,
  code?: string,
) {
  expect(response.status).toBe(status);
  expect(response.type).toBe("application/problem+json");
  if (code) {
    expect((response.body as { type: string }).type).toBe(
      `${DOMAIN_PROBLEM}${code}`,
    );
  }
}

// The draft is refused for insufficient credit, as the S2-06 flow leaves it.
async function arrangeBlocked() {
  const arranged = await arrangeDraft();
  const refused = await send(arranged.seller, arranged.order.id);
  expectProblem(refused, 409, "order-credit-blocked");
  return arranged;
}

async function arrangeWaiting() {
  const arranged = await arrangeBlocked();
  const forwarded = await forward(arranged.seller, arranged.order.id);
  expect(forwarded.status).toBe(200);
  return { ...arranged, finance: await createUser("FINANCE") };
}

describe("forward a credit-blocked draft to finance", () => {
  it("moves the blocked draft to AWAITING_FINANCE and records who and when", async () => {
    const { seller, order } = await arrangeBlocked();
    const before = Date.now();

    const response = await forward(
      seller,
      order.id,
      "  Customer pays on Friday  ",
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      orderId: order.id,
      status: "AWAITING_FINANCE",
      justification: "Customer pays on Friday",
    });
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "AWAITING_FINANCE",
      justification: "Customer pays on Friday",
    });
    const last = (await historyOf(order.id)).at(-1);
    expect(last).toMatchObject({
      previousStatus: "DRAFT",
      nextStatus: "AWAITING_FINANCE",
      actorId: seller.id,
      reason: "finance-forwarded",
    });
    expect(last?.occurredAt.getTime()).toBeGreaterThanOrEqual(before - 1_000);
  });

  it("lets a manager forward a seller's blocked draft", async () => {
    const { order } = await arrangeBlocked();
    const manager = await createUser("MANAGER");

    const response = await forward(manager, order.id);

    expect(response.status).toBe(200);
    expect((await historyOf(order.id)).at(-1)?.actorId).toBe(manager.id);
  });

  it("forwards a draft above the limit that was never sent, with the ERP amounts", async () => {
    const { seller, order } = await arrangeDraft();
    const finance = await createUser("FINANCE");

    const response = await forward(seller, order.id);

    expect(response.status).toBe(200);
    const queue = await readQueue(finance);
    expect(queue.body).toMatchObject({
      orders: [
        {
          id: order.id,
          totalCents: 2 * UNIT_PRICE_CENTS,
          availableCreditCents: LIMIT_CENTS,
          excessCents: 2 * UNIT_PRICE_CENTS - LIMIT_CENTS,
        },
      ],
    });
    expect(erp.state.posts).toHaveLength(0);
  });

  it("answers 503 when the current credit cannot be checked", async () => {
    const { seller, order } = await arrangeDraft();
    erp.state.unavailable.add("customer");

    expectProblem(
      await forward(seller, order.id),
      503,
      "order-credit-unavailable",
    );
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "DRAFT",
    });
  });

  it("refuses a draft within the limit", async () => {
    const { seller, customer, order } = await arrangeDraft();
    erp.state.customers.set(customer.erpId, {
      limiteCreditoCentavos: 10 * UNIT_PRICE_CENTS,
    });

    expectProblem(
      await forward(seller, order.id),
      409,
      "order-not-forwardable",
    );
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "DRAFT",
    });
  });

  it("refuses a block for an inactive customer", async () => {
    const { seller, customer, order } = await arrangeDraft();
    erp.state.customers.set(customer.erpId, { status: "INATIVO" });
    expectProblem(await send(seller, order.id), 409, "order-credit-blocked");

    expectProblem(
      await forward(seller, order.id),
      409,
      "order-not-forwardable",
    );
  });

  it("refuses a revision that differs from the current draft", async () => {
    const { seller, order } = await arrangeBlocked();

    expectProblem(
      await forward(seller, order.id, "Please", "another-revision"),
      409,
      "order-draft-changed",
    );
  });

  it.each([MISSING, null, "", "   ", "x".repeat(501)])(
    "refuses the justification %s",
    async (justification) => {
      const { seller, order } = await arrangeBlocked();

      expectProblem(await forward(seller, order.id, justification), 400);
      await expect(statusOf(order.id)).resolves.toMatchObject({
        status: "DRAFT",
        justification: null,
      });
    },
  );

  it("answers another seller's order like a missing one", async () => {
    const { order } = await arrangeBlocked();
    const other = await createUser("SELLER");

    expect((await forward(other, order.id, "Please", "any")).status).toBe(404);
  });

  it.each(["FINANCE", "ADMIN"] as const)("refuses a %s user", async (role) => {
    const { order } = await arrangeBlocked();
    const user = await createUser(role);

    expectProblem(await forward(user, order.id, "Please", "any"), 403);
  });
});

describe("finance queue", () => {
  it("lists the waiting orders with customer, seller, credit snapshot and justification", async () => {
    const first = await arrangeWaiting();
    const second = await arrangeWaiting();
    await arrangeBlocked();

    const response = await readQueue(first.finance);

    expect(response.status).toBe(200);
    const { orders } = response.body as {
      orders: Record<string, unknown>[];
    };
    expect(orders.map((order) => order.id)).toEqual([
      first.order.id,
      second.order.id,
    ]);
    expect(orders[0]).toEqual({
      id: first.order.id,
      status: "AWAITING_FINANCE",
      nextAction: "none",
      customer: {
        id: first.customer.id,
        erpId: first.customer.erpId,
        name: first.customer.name,
      },
      seller: { id: first.seller.id, name: first.seller.name },
      totalCents: 2 * UNIT_PRICE_CENTS,
      availableCreditCents: LIMIT_CENTS,
      excessCents: 2 * UNIT_PRICE_CENTS - LIMIT_CENTS,
      justification: "Customer pays on Friday",
      forwardedAt: expect.any(String) as string,
      forwardedBy: { id: first.seller.id, name: first.seller.name },
    });
  });

  it("answers an empty list when nothing waits", async () => {
    const finance = await createUser("FINANCE");

    const response = await readQueue(finance);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ orders: [] });
  });

  it.each(["SELLER", "MANAGER", "ADMIN"] as const)(
    "refuses a %s user",
    async (role) => {
      expectProblem(await readQueue(await createUser(role)), 403);
    },
  );
});

describe("finance approval", () => {
  it("sends the approved order to the ERP once and records every step", async () => {
    const { finance, order } = await arrangeWaiting();

    const response = await approve(finance, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      orderId: order.id,
      status: "SENT_TO_ERP",
      erpOrderNumber: expect.any(Number) as number,
    });
    expect(erp.state.posts).toHaveLength(1);
    expect(erp.state.posts[0]?.body.referenciaPortal).toBe(order.id);
    const steps = (await historyOf(order.id)).slice(-3);
    expect(steps).toMatchObject([
      {
        previousStatus: "AWAITING_FINANCE",
        nextStatus: "APPROVED",
        actorId: finance.id,
        reason: "finance-approved",
      },
      { previousStatus: "APPROVED", nextStatus: "SENDING" },
      { previousStatus: "SENDING", nextStatus: "SENT_TO_ERP" },
    ]);
    expectProblem(
      await approve(finance, order.id),
      409,
      "order-not-awaiting-finance",
    );
    expect(erp.state.posts).toHaveLength(1);
  });

  it("dispatches exactly once when two approvals run together", async () => {
    const { finance, order } = await arrangeWaiting();

    const responses = await Promise.all([
      approve(finance, order.id),
      approve(finance, order.id),
    ]);

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(erp.state.posts).toHaveLength(1);
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "SENT_TO_ERP",
    });
    const history = sinceApproval(await historyOf(order.id));
    expect(countEntries(history, "APPROVED")).toBe(1);
    expect(countEntries(history, "SENDING")).toBe(1);
    expect(countEntries(history, "SENT_TO_ERP")).toBe(1);
  });

  it("answers a second approval that arrives during the POST with the running send", async () => {
    const { finance, order } = await arrangeWaiting();
    const post = erp.hold("post");
    // Supertest sends only once the request is awaited.
    const first = approve(finance, order.id).then((response) => response);
    await post.reached;

    const second = await approve(finance, order.id);

    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({
      orderId: order.id,
      status: "SENDING",
      nextAction: "wait",
      financeApproved: true,
    });
    post.release();
    const firstResponse = await first;
    expect(firstResponse.status).toBe(200);
    expect(firstResponse.body).toMatchObject({ status: "SENT_TO_ERP" });
    expect(erp.state.posts).toHaveLength(1);
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "SENT_TO_ERP",
    });
    const history = sinceApproval(await historyOf(order.id));
    expect(countEntries(history, "APPROVED")).toBe(1);
    expect(countEntries(history, "SENDING")).toBe(1);
  });

  it("decides once when an approval and a rejection run together", async () => {
    const { finance, order } = await arrangeWaiting();

    const [approved, rejected] = await Promise.all([
      approve(finance, order.id),
      reject(finance, order.id, "Customer has overdue invoices"),
    ]);

    const approvalWon = approved.status === 200;
    expect(approvalWon ? approved.status : rejected.status).toBe(200);
    expectProblem(
      approvalWon ? rejected : approved,
      409,
      "order-not-awaiting-finance",
    );
    const decisions = (await historyOf(order.id)).filter(
      (entry) =>
        entry.nextStatus === "APPROVED" || entry.nextStatus === "REJECTED",
    );
    expect(decisions).toHaveLength(1);
    if (approvalWon) {
      expect(decisions[0]?.nextStatus).toBe("APPROVED");
      expect(erp.state.posts).toHaveLength(1);
      await expect(statusOf(order.id)).resolves.toMatchObject({
        status: "SENT_TO_ERP",
        rejectionReason: null,
      });
    } else {
      expect(decisions[0]?.nextStatus).toBe("REJECTED");
      expect(erp.state.posts).toHaveLength(0);
      await expect(statusOf(order.id)).resolves.toMatchObject({
        status: "REJECTED",
        rejectionReason: "Customer has overdue invoices",
      });
    }
  });

  it("answers the send error and lets finance retry it without a credit block or a new approval", async () => {
    const { finance, order } = await arrangeWaiting();
    erp.state.postMode = "unavailable-503";

    const response = await approve(finance, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "SEND_ERROR",
      outcome: { code: "order-send-unavailable" },
    });
    const approvalsBefore = (await historyOf(order.id)).filter(
      (entry) => entry.reason === "finance-approved",
    );
    expect(approvalsBefore).toHaveLength(1);

    erp.state.postMode = "accept";
    const retried = await approve(finance, order.id);

    expect(retried.status).toBe(200);
    expect(retried.body).toMatchObject({
      status: "SENT_TO_ERP",
      financeApproved: true,
    });
    // The ERP registered the order once, whatever the failed attempts were.
    expect(
      erp.state.orders.filter((entry) => entry.referenciaPortal === order.id),
    ).toHaveLength(1);
    const approvalsAfter = (await historyOf(order.id)).filter(
      (entry) => entry.reason === "finance-approved",
    );
    expect(approvalsAfter).toHaveLength(1);
  });

  it("refuses an approval of an order in SEND_ERROR that a seller sent without approval", async () => {
    const { seller, customer, order } = await arrangeDraft();
    erp.state.customers.set(customer.erpId, {
      limiteCreditoCentavos: 10 * UNIT_PRICE_CENTS,
    });
    erp.state.postMode = "unavailable-503";
    expectProblem(await send(seller, order.id), 503, "order-send-unavailable");
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "SEND_ERROR",
    });
    const finance = await createUser("FINANCE");
    const historyBefore = await historyOf(order.id);

    expectProblem(
      await approve(finance, order.id),
      409,
      "order-not-awaiting-finance",
    );

    expect(await historyOf(order.id)).toEqual(historyBefore);
  });

  it("still refuses a customer that is no longer active (RN-02)", async () => {
    const { finance, customer, order } = await arrangeWaiting();
    erp.state.customers.set(customer.erpId, { status: "INATIVO" });

    const response = await approve(finance, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "DRAFT",
      outcome: {
        code: "order-credit-blocked",
        creditDecision: { kind: "customer-not-active" },
      },
    });
    expect(erp.state.posts).toHaveLength(0);
  });

  it("refuses an order that does not wait for finance", async () => {
    const { order } = await arrangeBlocked();
    const finance = await createUser("FINANCE");

    expectProblem(
      await approve(finance, order.id),
      409,
      "order-not-awaiting-finance",
    );
  });

  it.each(["SELLER", "MANAGER", "ADMIN"] as const)(
    "refuses a %s user",
    async (role) => {
      const { order } = await arrangeWaiting();

      expectProblem(await approve(await createUser(role), order.id), 403);
      await expect(statusOf(order.id)).resolves.toMatchObject({
        status: "AWAITING_FINANCE",
      });
      expect(erp.state.posts).toHaveLength(0);
    },
  );

  it("refuses the order's own seller", async () => {
    const { seller, order } = await arrangeWaiting();

    expectProblem(await approve(seller, order.id), 403);
    expect(erp.state.posts).toHaveLength(0);
  });
});

describe("finance rejection", () => {
  it("records the reason and the seller reads it in My orders", async () => {
    const { finance, seller, order } = await arrangeWaiting();

    const response = await reject(
      finance,
      order.id,
      "  Customer has overdue invoices ",
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      orderId: order.id,
      status: "REJECTED",
      rejectionReason: "Customer has overdue invoices",
    });
    expect((await historyOf(order.id)).at(-1)).toMatchObject({
      previousStatus: "AWAITING_FINANCE",
      nextStatus: "REJECTED",
      actorId: finance.id,
      reason: "finance-rejected",
    });

    const tracked = await readTracked(seller, order.id);
    expect(tracked.status).toBe(200);
    expect(tracked.body).toMatchObject({
      status: "REJECTED",
      justification: "Customer pays on Friday",
      rejectionReason: "Customer has overdue invoices",
    });
    expectProblem(await send(seller, order.id, {}), 409, "order-not-editable");
  });

  it.each([undefined, "", "  ", "x".repeat(501)])(
    "refuses the reason %j",
    async (reason) => {
      const { finance, order } = await arrangeWaiting();

      expectProblem(await reject(finance, order.id, reason), 400);
      await expect(statusOf(order.id)).resolves.toMatchObject({
        status: "AWAITING_FINANCE",
        rejectionReason: null,
      });
    },
  );

  it("refuses an order already decided", async () => {
    const { finance, order } = await arrangeWaiting();
    expect((await reject(finance, order.id, "No")).status).toBe(200);

    expectProblem(
      await reject(finance, order.id, "No"),
      409,
      "order-not-awaiting-finance",
    );
    expectProblem(
      await approve(finance, order.id),
      409,
      "order-not-awaiting-finance",
    );
  });

  it("records one rejection when two rejections run together", async () => {
    const { finance, order } = await arrangeWaiting();

    const [first, second] = await Promise.all([
      reject(finance, order.id, "First reason"),
      reject(finance, order.id, "Second reason"),
    ]);

    const firstWon = first.status === 200;
    expect(firstWon ? first.status : second.status).toBe(200);
    expectProblem(firstWon ? second : first, 409, "order-not-awaiting-finance");
    const rejections = (await historyOf(order.id)).filter(
      (entry) => entry.nextStatus === "REJECTED",
    );
    expect(rejections).toHaveLength(1);
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "REJECTED",
      rejectionReason: firstWon ? "First reason" : "Second reason",
    });
    expect(erp.state.posts).toHaveLength(0);
  });

  it.each(["SELLER", "MANAGER", "ADMIN"] as const)(
    "refuses a %s user",
    async (role) => {
      const { order } = await arrangeWaiting();

      expectProblem(await reject(await createUser(role), order.id, "No"), 403);
      await expect(statusOf(order.id)).resolves.toMatchObject({
        status: "AWAITING_FINANCE",
      });
    },
  );
});

describe("an order in the finance flow is no draft", () => {
  it("refuses editing items and sending while the order awaits finance or is approved", async () => {
    const { seller, finance, order } = await arrangeWaiting();
    const manager = await createUser("MANAGER");
    const before = await itemsOf(order.id);
    const changed = before.items.map((item) => ({
      productId: item.productId,
      quantity: 1,
    }));

    for (const actor of [seller, manager]) {
      expectProblem(
        await saveItems(actor, order.id, changed),
        409,
        "order-not-editable",
      );
    }
    expect(await itemsOf(order.id)).toEqual(before);
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "AWAITING_FINANCE",
    });

    erp.state.postMode = "unavailable-503";
    const approved = await approve(finance, order.id);
    expect(approved.body).toMatchObject({
      status: "SEND_ERROR",
      financeApproved: true,
    });
    erp.state.postMode = "accept";
    const postsBefore = erp.state.posts.length;

    for (const actor of [seller, manager]) {
      expectProblem(
        await saveItems(actor, order.id, changed),
        409,
        "order-not-editable",
      );
    }
    expect(await itemsOf(order.id)).toEqual(before);
    expectProblem(
      await send(seller, order.id, {}),
      409,
      "order-finance-resend",
    );
    expect(erp.state.posts).toHaveLength(postsBefore);
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "SEND_ERROR",
    });
  });
});

describe("tracked order detail", () => {
  it("shows null justification and rejection reason for an order never forwarded", async () => {
    const { seller, order } = await arrangeDraft();

    const tracked = await readTracked(seller, order.id);

    expect(tracked.status).toBe(200);
    expect(tracked.body).toMatchObject({
      justification: null,
      rejectionReason: null,
    });
  });
});

// The ERP prices moved: the draft already holds the new price and waits for the
// seller's confirmation, as the send flow leaves it.
const NEW_PRICE_CENTS = 11_000;
const CONFIRMATION_ID = "confirmation-for-the-new-prices";

async function arrangeRepriced() {
  const arranged = await arrangeBlocked();
  const item = await testDatabase.database.orderItem.findFirstOrThrow({
    where: { orderId: arranged.order.id },
  });
  erp.state.products.set(
    (
      await testDatabase.database.product.findUniqueOrThrow({
        where: { id: item.productId },
      })
    ).erpId,
    { price: NEW_PRICE_CENTS, active: true },
  );
  await testDatabase.database.orderItem.update({
    where: { id: item.id },
    data: {
      unitPriceCents: NEW_PRICE_CENTS,
      subtotalCents: 2 * NEW_PRICE_CENTS,
    },
  });
  await testDatabase.database.order.update({
    where: { id: arranged.order.id },
    data: {
      totalCents: 2 * NEW_PRICE_CENTS,
      priceReview: {
        confirmationId: CONFIRMATION_ID,
        items: [
          {
            productId: item.productId,
            oldUnitPriceCents: UNIT_PRICE_CENTS,
            newUnitPriceCents: NEW_PRICE_CENTS,
          },
        ],
      },
    },
  });
  return arranged;
}

// Raw JSON, so the body may carry fields the current types do not know yet.
async function forwardWith(actor: Actor, orderId: string, extra: object) {
  return request(app)
    .post(`${ORDERS}/${orderId}/forward`)
    .set("Authorization", actor.authorization)
    .send({
      draftRevision: await revisionOf(actor, orderId),
      justification: "Customer pays on Friday",
      ...extra,
    });
}

async function reviewOf(orderId: string) {
  return (
    await testDatabase.database.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { priceReview: true, status: true },
    })
  ).priceReview;
}

describe("forward with the submission checks", () => {
  it.each([
    ["no price confirmation", {}],
    ["a different price confirmation", { priceConfirmationId: "another" }],
  ])("refuses a repriced draft with %s", async (_name, extra) => {
    const { seller, order } = await arrangeRepriced();

    expectProblem(
      await forwardWith(seller, order.id, extra),
      409,
      "order-price-changed",
    );
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "DRAFT",
    });
    await expect(reviewOf(order.id)).resolves.not.toBeNull();
  });

  it("confirms the new prices at the forward and sends them once after the approval", async () => {
    const { seller, order } = await arrangeRepriced();
    const finance = await createUser("FINANCE");

    const forwarded = await forwardWith(seller, order.id, {
      priceConfirmationId: CONFIRMATION_ID,
    });

    expect(forwarded.status).toBe(200);
    expect(forwarded.body).toMatchObject({ status: "AWAITING_FINANCE" });
    await expect(reviewOf(order.id)).resolves.toBeNull();

    const approved = await approve(finance, order.id);

    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: "SENT_TO_ERP" });
    expect(erp.state.posts).toHaveLength(1);
    expect(erp.state.orders).toHaveLength(1);
    expect(erp.state.orders[0]?.itens[0]?.precoUnitarioCentavos).toBe(
      NEW_PRICE_CENTS,
    );
  });

  it.each([
    [
      "without items",
      async (orderId: string) => {
        await testDatabase.database.orderItem.deleteMany({
          where: { orderId },
        });
      },
    ],
    [
      "with a quantity above the submission range",
      async (orderId: string) => {
        await testDatabase.database.orderItem.updateMany({
          where: { orderId },
          data: { quantity: 10_000 },
        });
      },
    ],
  ])("refuses a blocked draft %s", async (_name, damage) => {
    const { seller, order } = await arrangeBlocked();
    await damage(order.id);

    expectProblem(
      await forward(seller, order.id),
      409,
      "order-not-forwardable",
    );
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "DRAFT",
    });
  });
});

describe("approval voided by a return to draft", () => {
  it("refuses the repriced draft when the credit is still insufficient", async () => {
    const { seller, order, finance } = await arrangeWaiting();
    // The ERP price rises before the approval is submitted.
    const item = await testDatabase.database.orderItem.findFirstOrThrow({
      where: { orderId: order.id },
      include: { product: true },
    });
    erp.state.products.set(item.product.erpId, {
      price: NEW_PRICE_CENTS,
      active: true,
    });

    const approved = await approve(finance, order.id);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: "DRAFT" });
    const review = (
      (await readSendStatus(seller, order.id)).body as {
        priceChange: { confirmationId: string } | null;
      }
    ).priceChange;
    expect(review).not.toBeNull();

    const resent = await send(seller, order.id, {
      draftRevision: await revisionOf(seller, order.id),
      priceConfirmationId: review?.confirmationId,
    });

    expectProblem(resent, 409, "order-credit-blocked");
    expect(resent.body).toMatchObject({
      creditDecision: { kind: "insufficient-credit" },
    });
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "DRAFT",
    });
    expect(erp.state.posts).toHaveLength(0);
  });
});

function readSendStatus(actor: Actor, orderId: string) {
  return request(app)
    .get(`${ORDERS}/${orderId}/send`)
    .set("Authorization", actor.authorization);
}

describe("finance on the seller send route", () => {
  async function arrangeApprovedWithError() {
    const arranged = await arrangeWaiting();
    erp.state.postMode = "unavailable-503";
    const approved = await approve(arranged.finance, arranged.order.id);
    expect(approved.body).toMatchObject({ status: "SEND_ERROR" });
    erp.state.postMode = "accept";
    return arranged;
  }

  it.each(["SELLER", "MANAGER"] as const)(
    "refuses the %s sending an approved order in SEND_ERROR with order-finance-resend",
    async (role) => {
      const { seller, order } = await arrangeApprovedWithError();
      const actor = role === "SELLER" ? seller : await createUser("MANAGER");
      const postsBefore = erp.state.posts.length;
      const historyBefore = await historyOf(order.id);

      const response = await send(actor, order.id, {});

      expectProblem(response, 409, "order-finance-resend");
      expect(erp.state.posts).toHaveLength(postsBefore);
      expect(erp.state.orders).toHaveLength(0);
      await expect(statusOf(order.id)).resolves.toMatchObject({
        status: "SEND_ERROR",
      });
      expect(await historyOf(order.id)).toEqual(historyBefore);
    },
  );

  it("lets the seller read the send status of an approved order, telling that finance resends it", async () => {
    const { seller, order } = await arrangeApprovedWithError();

    const response = await readSendStatus(seller, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "SEND_ERROR",
      nextAction: "retry-send",
      financeApproved: true,
    });
  });

  it("refuses finance sending an approved order", async () => {
    const { finance, order } = await arrangeApprovedWithError();
    const postsBefore = erp.state.posts.length;

    expectProblem(await send(finance, order.id, {}), 403);

    expect(erp.state.posts).toHaveLength(postsBefore);
    await expect(statusOf(order.id)).resolves.toMatchObject({
      status: "SEND_ERROR",
    });
  });

  it("refuses finance reading the send status of an approved order", async () => {
    const { finance, order } = await arrangeApprovedWithError();
    const postsBefore = erp.state.posts.length;

    expectProblem(await readSendStatus(finance, order.id), 403);

    expect(erp.state.posts).toHaveLength(postsBefore);
  });
});

describe("finance queue with approved orders", () => {
  async function arrangeApprovedWithError() {
    const arranged = await arrangeWaiting();
    erp.state.postMode = "unavailable-503";
    const approved = await approve(arranged.finance, arranged.order.id);
    expect(approved.body).toMatchObject({ status: "SEND_ERROR" });
    erp.state.postMode = "accept";
    return arranged;
  }

  it("lists the approved order in SEND_ERROR with its status and next action", async () => {
    const approved = await arrangeApprovedWithError();
    const waiting = await arrangeWaiting();

    const response = await readQueue(approved.finance);

    expect(response.status).toBe(200);
    const { orders } = response.body as {
      orders: Record<string, unknown>[];
    };
    expect(orders.map((order) => order.id)).toEqual([
      approved.order.id,
      waiting.order.id,
    ]);
    expect(orders[0]).toMatchObject({
      id: approved.order.id,
      status: "SEND_ERROR",
      nextAction: "retry-send",
      totalCents: 2 * UNIT_PRICE_CENTS,
      availableCreditCents: null,
      excessCents: null,
      justification: "Customer pays on Friday",
      forwardedBy: { id: approved.seller.id, name: approved.seller.name },
    });
    expect(orders[1]).toMatchObject({
      id: waiting.order.id,
      status: "AWAITING_FINANCE",
      nextAction: "none",
    });
  });

  it("leaves out the sent order and the send error that a seller sent without approval", async () => {
    const sent = await arrangeWaiting();
    expect((await approve(sent.finance, sent.order.id)).body).toMatchObject({
      status: "SENT_TO_ERP",
    });
    const unapproved = await arrangeDraft();
    erp.state.customers.set(unapproved.customer.erpId, {
      limiteCreditoCentavos: 10 * UNIT_PRICE_CENTS,
    });
    erp.state.postMode = "unavailable-503";
    expectProblem(
      await send(unapproved.seller, unapproved.order.id),
      503,
      "order-send-unavailable",
    );
    erp.state.postMode = "accept";
    const retryable = await arrangeApprovedWithError();

    const response = await readQueue(retryable.finance);

    expect(response.status).toBe(200);
    expect(
      (response.body as { orders: { id: string }[] }).orders.map(
        (order) => order.id,
      ),
    ).toEqual([retryable.order.id]);
  });
});

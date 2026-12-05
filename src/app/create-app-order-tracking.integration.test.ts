import { createHash, randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import type { Response } from "supertest";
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
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import { insertUnassignedOrder } from "../../tests/support/unassigned-order.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createApp } from "./create-app.js";

// Invented data that exists only inside the isolated test database and app.
const ORDERS = "/api/v1/orders";
const MY_ORDERS = `${ORDERS}/mine`;

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
  // The ERP service is an external boundary and is never called here.
  const erpSyncService = {
    startRun: vi.fn(),
    getStatus: vi.fn(),
    listRuns: vi.fn(),
    recoverInterruptedRuns: vi.fn(),
    waitForIdle: vi.fn(),
  } as unknown as ErpSyncService;
  app = createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    erpSyncService,
  });
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers", "products" CASCADE',
  );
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
  return { id: user.id, authorization: `Bearer ${token}` };
}

type TestUser = Awaited<ReturnType<typeof createUser>>;

function createCustomer(sellerId: string) {
  return testDatabase.database.customer.create({
    data: customerData({ sellerId }),
  });
}

// Saved state is arranged directly so that tracking does not depend on the
// draft or submission operations.
function createOrder(order: {
  customerId: string;
  createdById: string;
  sellerId: string | null;
  updatedAt?: Date;
}) {
  return testDatabase.database.order.create({
    data: { ...orderData({ sendKey: randomUUID(), totalCents: 0 }), ...order },
  });
}

// An order saved before the creator was recorded.
async function createOrderWithoutCreator(
  customerId: string,
  sellerId: string | null,
) {
  const { id } = await insertUnassignedOrder(testDatabase.database, customerId);
  if (sellerId) {
    await testDatabase.database.$executeRaw`
      UPDATE "orders" SET "seller_id" = ${sellerId} WHERE "id" = ${id}`;
  }
  return { id };
}

function listMine(user: TestUser, query: Record<string, string> = {}) {
  return request(app)
    .get(MY_ORDERS)
    .query(query)
    .set("Authorization", user.authorization);
}

function readMine(user: TestUser, orderId: string) {
  return request(app)
    .get(`${MY_ORDERS}/${orderId}`)
    .set("Authorization", user.authorization);
}

// Which orders are listed; their content and order are separate requirements.
async function expectListed(user: TestUser, orderIds: string[]) {
  const response = await listMine(user);

  expect(response.status).toBe(200);
  const { orders } = response.body as { orders: { id: string }[] };
  expect(orders.map((order) => order.id).sort()).toEqual([...orderIds].sort());
}

async function expectDetail(user: TestUser, orderId: string) {
  const response = await readMine(user, orderId);

  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({ id: orderId });
}

// The shared 404 of the orders capability, not the one of an unknown route.
function expectNotFound(response: Response) {
  expect(response.status).toBe(404);
  expect(response.headers["content-type"]).toMatch(
    /application\/problem\+json/,
  );
  expect(response.body).toMatchObject({
    type: "about:blank",
    title: "Not Found",
    detail: "The requested resource was not found.",
  });
  expectProblemOnly(response);
}

// A refusal carries the problem fields and nothing about any order.
function expectProblemOnly(response: Response) {
  expect(Object.keys(response.body as object).sort()).toEqual([
    "detail",
    "instance",
    "requestId",
    "status",
    "title",
    "type",
  ]);
}

describe("order tracking access by role", () => {
  async function arrangeExistingOrder() {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const order = await createOrder({
      customerId: customer.id,
      createdById: seller.id,
      sellerId: seller.id,
    });
    return [MY_ORDERS, `${MY_ORDERS}/${order.id}`];
  }

  // Guard: the role guard of the orders router already covers these paths.
  it("answers 401 without a session on both routes", async () => {
    for (const path of await arrangeExistingOrder()) {
      const response = await request(app).get(path);

      expect(response.status).toBe(401);
      expectProblemOnly(response);
    }
  });

  // Guard: the role guard of the orders router already covers these paths.
  it.each(["FINANCE", "ADMIN"] as const)(
    "answers 403 to %s on both routes",
    async (role) => {
      const user = await createUser(role);

      for (const path of await arrangeExistingOrder()) {
        const response = await request(app)
          .get(path)
          .set("Authorization", user.authorization);

        expect(response.status).toBe(403);
        expectProblemOnly(response);
      }
    },
  );

  it.each(["SELLER", "MANAGER"] as const)(
    "answers the order list to %s",
    async (role) => {
      const user = await createUser(role);

      const response = await listMine(user);

      expect(response.status).toBe(200);
    },
  );
});

describe("orders are limited to the user who created them", () => {
  it("lists only the orders the seller created", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const own = [
      await createOrder({
        customerId: customer.id,
        createdById: seller.id,
        sellerId: seller.id,
      }),
      await createOrder({
        customerId: customer.id,
        createdById: seller.id,
        sellerId: seller.id,
      }),
    ];
    // Same portfolio customer, created by someone else.
    await createOrder({
      customerId: customer.id,
      createdById: otherSeller.id,
      sellerId: otherSeller.id,
    });

    await expectListed(
      seller,
      own.map((order) => order.id),
    );
  });

  it("answers another user's order like a missing one", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const customer = await createCustomer(otherSeller.id);
    const foreign = await createOrder({
      customerId: customer.id,
      createdById: otherSeller.id,
      sellerId: otherSeller.id,
    });

    const denied = await readMine(seller, foreign.id);
    const missing = await readMine(seller, randomUUID());

    expectNotFound(denied);
    expectNotFound(missing);
    // The order exists: only its owner reaches it.
    await expectDetail(otherSeller, foreign.id);
  });

  it("keeps a manager draft assigned to a portfolio seller as the manager's order", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const draftId = randomUUID();
    const created = await request(app)
      .post(ORDERS)
      .set("Authorization", manager.authorization)
      .send({ draftId, customerId: customer.id });
    expect(created.status).toBe(201);
    expect(
      await testDatabase.database.order.findUniqueOrThrow({
        where: { id: draftId },
        select: { createdById: true, sellerId: true },
      }),
    ).toEqual({ createdById: manager.id, sellerId: seller.id });

    await expectListed(manager, [draftId]);
    await expectDetail(manager, draftId);
    await expectListed(seller, []);
    expectNotFound(await readMine(seller, draftId));
  });

  it("limits a manager to the orders the manager created", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const sellerOrder = await createOrder({
      customerId: customer.id,
      createdById: seller.id,
      sellerId: seller.id,
    });
    const managerOrder = await createOrder({
      customerId: customer.id,
      createdById: manager.id,
      sellerId: seller.id,
    });

    await expectListed(manager, [managerOrder.id]);
    expectNotFound(await readMine(manager, sellerOrder.id));
  });

  it("gives an order without a recorded creator to its assigned seller, or to no one", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const assigned = await createOrderWithoutCreator(customer.id, seller.id);
    const unassigned = await createOrderWithoutCreator(customer.id, null);

    await expectListed(seller, [assigned.id]);
    await expectDetail(seller, assigned.id);
    await expectListed(otherSeller, []);
    await expectListed(manager, []);
    expectNotFound(await readMine(otherSeller, assigned.id));
    expectNotFound(await readMine(manager, assigned.id));
    for (const user of [seller, otherSeller, manager]) {
      expectNotFound(await readMine(user, unassigned.id));
    }
  });

  it("follows the recorded creator over the assigned seller", async () => {
    const creator = await createUser("SELLER");
    const assignee = await createUser("SELLER");
    const customer = await createCustomer(assignee.id);
    const order = await createOrder({
      customerId: customer.id,
      createdById: creator.id,
      sellerId: assignee.id,
    });

    await expectListed(creator, [order.id]);
    await expectDetail(creator, order.id);
    await expectListed(assignee, []);
    expectNotFound(await readMine(assignee, order.id));
  });

  it("keeps the order with its creator after the customer changes portfolio", async () => {
    const seller = await createUser("SELLER");
    const newSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const order = await createOrder({
      customerId: customer.id,
      createdById: seller.id,
      sellerId: seller.id,
    });
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { sellerId: newSeller.id },
    });

    await expectListed(seller, [order.id]);
    await expectDetail(seller, order.id);
    await expectListed(newSeller, []);
    expectNotFound(await readMine(newSeller, order.id));
  });

  it.each(["sellerId", "createdById"])(
    "refuses the %s query parameter",
    async (parameter) => {
      const seller = await createUser("SELLER");
      const otherSeller = await createUser("SELLER");

      const response = await listMine(seller, {
        [parameter]: otherSeller.id,
      });

      expect(response.status).toBe(400);
      // The parameter itself is refused, not the path read as an order ID.
      expect((response.body as { errors: unknown }).errors).toEqual([
        expect.objectContaining({
          message: expect.stringContaining(parameter) as unknown,
        }),
      ]);
    },
  );
});

describe("order tracking next to the draft routes", () => {
  it("answers the list path with the order list, not as an order ID", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const order = await createOrder({
      customerId: customer.id,
      createdById: seller.id,
      sellerId: seller.id,
    });

    await expectListed(seller, [order.id]);
  });

  // Guard: these routes exist today and must not change.
  it("keeps the draft list and the draft read, a manager's draft included", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const own = await createOrder({
      customerId: customer.id,
      createdById: seller.id,
      sellerId: seller.id,
      updatedAt: new Date("2026-11-20T10:00:00.000Z"),
    });
    const fromManager = await createOrder({
      customerId: customer.id,
      createdById: manager.id,
      sellerId: seller.id,
      updatedAt: new Date("2026-11-21T10:00:00.000Z"),
    });
    const summary = (order: typeof own) => ({
      id: order.id,
      customerId: customer.id,
      status: "DRAFT",
      totalCents: 0,
      updatedAt: order.updatedAt.toISOString(),
    });

    const list = await request(app)
      .get(ORDERS)
      .query({ customerId: customer.id, status: "DRAFT" })
      .set("Authorization", seller.authorization);

    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      orders: [summary(fromManager), summary(own)],
    });

    for (const order of [own, fromManager]) {
      const draft = await request(app)
        .get(`${ORDERS}/${order.id}`)
        .set("Authorization", seller.authorization);

      expect(draft.status).toBe(200);
      expect(draft.body).toEqual({
        ...summary(order),
        sellerId: seller.id,
        draftRevision: expect.any(String) as unknown,
        createdAt: order.createdAt.toISOString(),
        customer: {
          id: customer.id,
          erpId: customer.erpId,
          name: customer.name,
        },
        availableCreditCents: customer.creditLimitCents,
        creditDecision: { kind: "allowed" },
        items: [],
      });
    }
  });
});

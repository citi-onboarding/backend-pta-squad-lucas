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
  onTestFinished,
  vi,
} from "vitest";

import {
  customerData,
  orderData,
  productData,
  userData,
} from "../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import { insertUnassignedOrder } from "../../tests/support/unassigned-order.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { OrderStatus, Role } from "../shared/database/generated/enums.js";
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
  return { id: user.id, name: user.name, authorization: `Bearer ${token}` };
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

// Moves the customer to another portfolio, as the portfolio reconciliation does.
function moveCustomer(customerId: string, sellerId: string) {
  return testDatabase.database.customer.update({
    where: { id: customerId },
    data: { sellerId },
  });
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

  it("answers 403 to ADMIN on both routes", async () => {
    const user = await createUser("ADMIN");

    for (const path of await arrangeExistingOrder()) {
      const response = await request(app)
        .get(path)
        .set("Authorization", user.authorization);

      expect(response.status).toBe(403);
      expectProblemOnly(response);
    }
  });

  it.each(["SELLER", "MANAGER", "FINANCE"] as const)(
    "answers the order list to %s",
    async (role) => {
      const user = await createUser(role);

      const response = await listMine(user);

      expect(response.status).toBe(200);
    },
  );

  it("keeps FINANCE strictly read-only by answering 403 on draft and send routes", async () => {
    const finance = await createUser("FINANCE");
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const order = await createOrder({
      customerId: customer.id,
      createdById: seller.id,
      sellerId: seller.id,
    });

    const createRes = await request(app)
      .post(ORDERS)
      .set("Authorization", finance.authorization)
      .send({ draftId: randomUUID(), customerId: customer.id });
    const editRes = await request(app)
      .put(`${ORDERS}/${order.id}/items`)
      .set("Authorization", finance.authorization)
      .send({ items: [] });
    const sendRes = await request(app)
      .post(`${ORDERS}/${order.id}/send`)
      .set("Authorization", finance.authorization)
      .send({ revision: "rev" });

    expect(createRes.status).toBe(403);
    expect(editRes.status).toBe(403);
    expect(sendRes.status).toBe(403);
  });
});

describe("orders are scoped by role (RN-08, S3-08)", () => {
  it("lists only the orders assigned to the seller's portfolio", async () => {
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
    // Assigned to another seller -> excluded for `seller`.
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

  it("answers another seller's order like a missing one", async () => {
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
    await expectDetail(otherSeller, foreign.id);
  });

  it("exposes a manager draft assigned to a portfolio seller to both manager and that seller", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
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
    await expectListed(seller, [draftId]);
    await expectDetail(seller, draftId);
    await expectListed(otherSeller, []);
    expectNotFound(await readMine(otherSeller, draftId));
  });

  it.each(["MANAGER", "FINANCE"] as const)(
    "lists and opens orders from all sellers for %s and filters by sellerId",
    async (role) => {
      const viewer = await createUser(role);
      const sellerA = await createUser("SELLER");
      const sellerB = await createUser("SELLER");
      const customerA = await createCustomer(sellerA.id);
      const customerB = await createCustomer(sellerB.id);
      const orderA = await createOrder({
        customerId: customerA.id,
        createdById: sellerA.id,
        sellerId: sellerA.id,
      });
      const orderB = await createOrder({
        customerId: customerB.id,
        createdById: sellerB.id,
        sellerId: sellerB.id,
      });

      await expectListed(viewer, [orderA.id, orderB.id]);
      await expectDetail(viewer, orderA.id);
      await expectDetail(viewer, orderB.id);

      const filtered = await listMine(viewer, { sellerId: sellerA.id });
      expect(filtered.status).toBe(200);
      expect(
        (
          filtered.body as {
            orders: {
              id: string;
              seller: { id: string; name: string } | null;
            }[];
          }
        ).orders,
      ).toEqual([
        expect.objectContaining({
          id: orderA.id,
          seller: expect.objectContaining({ id: sellerA.id }),
        }),
      ]);
    },
  );

  it("allows MANAGER and FINANCE to see unassigned orders while SELLER only sees assigned ones", async () => {
    const manager = await createUser("MANAGER");
    const finance = await createUser("FINANCE");
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const assigned = await createOrderWithoutCreator(customer.id, seller.id);
    const unassigned = await createOrderWithoutCreator(customer.id, null);

    await expectListed(seller, [assigned.id]);
    await expectDetail(seller, assigned.id);
    await expectListed(otherSeller, []);
    await expectListed(manager, [assigned.id, unassigned.id]);
    await expectListed(finance, [assigned.id, unassigned.id]);
    expectNotFound(await readMine(otherSeller, assigned.id));
    expectNotFound(await readMine(seller, unassigned.id));
    expectNotFound(await readMine(otherSeller, unassigned.id));
  });

  it("removes the order from the former seller after the customer changes portfolio", async () => {
    const seller = await createUser("SELLER");
    const newSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const order = await createOrder({
      customerId: customer.id,
      createdById: seller.id,
      sellerId: seller.id,
    });
    await moveCustomer(customer.id, newSeller.id);

    await expectListed(seller, []);
    expectNotFound(await readMine(seller, order.id));
    await expectListed(newSeller, []);
    expectNotFound(await readMine(newSeller, order.id));
  });

  it("removes an order without a recorded creator from the former seller after a portfolio move", async () => {
    const seller = await createUser("SELLER");
    const newSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const order = await createOrderWithoutCreator(customer.id, seller.id);
    await moveCustomer(customer.id, newSeller.id);

    await expectListed(seller, []);
    expectNotFound(await readMine(seller, order.id));
  });

  it("keeps a manager's visibility after the customer changes portfolio", async () => {
    const manager = await createUser("MANAGER");
    const seller = await createUser("SELLER");
    const newSeller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const order = await createOrder({
      customerId: customer.id,
      createdById: manager.id,
      sellerId: seller.id,
    });
    await moveCustomer(customer.id, newSeller.id);

    await expectListed(manager, [order.id]);
    await expectDetail(manager, order.id);
  });

  it("never lets a SELLER use sellerId to inspect another seller's orders", async () => {
    const seller = await createUser("SELLER");
    const otherSeller = await createUser("SELLER");
    const customer = await createCustomer(otherSeller.id);
    await createOrder({
      customerId: customer.id,
      createdById: otherSeller.id,
      sellerId: otherSeller.id,
    });

    const response = await listMine(seller, { sellerId: otherSeller.id });

    expect(response.status).toBe(200);
    expect((response.body as { orders: unknown[] }).orders).toEqual([]);
  });

  it("refuses malformed sellerId and unknown createdById query parameters", async () => {
    const manager = await createUser("MANAGER");

    const badSeller = await listMine(manager, { sellerId: "not-a-uuid" });
    const unknownCreator = await listMine(manager, {
      createdById: randomUUID(),
    });

    expect(badSeller.status).toBe(400);
    expect(unknownCreator.status).toBe(400);
  });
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

// Creation instants one minute apart, so a larger number is a newer order.
const at = (minute: number) => new Date(Date.UTC(2026, 10, 1, 0, minute));

// IDs that differ only in their last digits sort alike in every collation.
const fixedId = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function trackedRow(
  userId: string,
  customerId: string,
  overrides: {
    id?: string;
    status?: OrderStatus;
    createdAt?: Date;
    totalCents?: number;
    erpTotalCents?: number;
    erpOrderNumber?: number;
  } = {},
) {
  return {
    ...orderData({ sendKey: randomUUID(), totalCents: 0 }),
    id: randomUUID(),
    customerId,
    createdById: userId,
    sellerId: userId,
    ...overrides,
  };
}

function saveOrders(rows: ReturnType<typeof trackedRow>[]) {
  return testDatabase.database.order.createMany({ data: rows });
}

// Saves one order per minute and answers their IDs, newest first.
async function saveSeries(
  userId: string,
  customerId: string,
  count: number,
  firstMinute = 1,
) {
  const rows = Array.from({ length: count }, (_, index) =>
    trackedRow(userId, customerId, { createdAt: at(firstMinute + index) }),
  );
  await saveOrders(rows);
  return rows.map((row) => row.id).reverse();
}

async function arrangeSeller() {
  const seller = await createUser("SELLER");
  const customer = await createCustomer(seller.id);
  return { seller, customer };
}

async function readPage(user: TestUser, query: Record<string, string> = {}) {
  const response = await listMine(user, query);

  expect(response.status).toBe(200);
  const { orders, nextCursor } = response.body as {
    orders: { id: string }[];
    nextCursor: string | null;
  };
  return { ids: orders.map((order) => order.id), nextCursor };
}

// The first page of a list that has more orders than fit in it.
async function readFirstPage(
  user: TestUser,
  query: Record<string, string> = {},
) {
  const page = await readPage(user, query);

  expect(page.ids).toHaveLength(20);
  expect(page.nextCursor).toEqual(expect.any(String));
  return { ids: page.ids, cursor: String(page.nextCursor) };
}

// A refused query value, named by the validation error.
function expectInvalid(response: Response, parameter: string) {
  expect(response.status).toBe(400);
  expect(response.headers["content-type"]).toMatch(
    /application\/problem\+json/,
  );
  expect((response.body as { errors: unknown }).errors).toEqual([
    expect.objectContaining({ path: parameter }),
  ]);
}

describe("order list content and order", () => {
  it("lists a draft, a sent order and a failed send with their fields", async () => {
    const { seller, customer } = await arrangeSeller();
    const draft = trackedRow(seller.id, customer.id, {
      createdAt: at(3),
      totalCents: 1000,
    });
    const sent = trackedRow(seller.id, customer.id, {
      status: "SENT_TO_ERP",
      createdAt: at(2),
      totalCents: 2000,
      erpTotalCents: 2000,
      erpOrderNumber: 4321,
    });
    const failed = trackedRow(seller.id, customer.id, {
      status: "SEND_ERROR",
      createdAt: at(1),
      totalCents: 3000,
    });
    await saveOrders([draft, sent, failed]);
    const entry = (
      order: ReturnType<typeof trackedRow>,
      erpOrderNumber: number | null,
    ) => ({
      id: order.id,
      status: order.status,
      createdAt: order.createdAt?.toISOString(),
      customer: {
        id: customer.id,
        erpId: customer.erpId,
        name: customer.name,
      },
      seller: {
        id: seller.id,
        name: seller.name,
      },
      totalCents: order.totalCents,
      erpOrderNumber,
    });

    const response = await listMine(seller);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      orders: [entry(draft, null), entry(sent, 4321), entry(failed, null)],
      nextCursor: null,
    });
  });

  it("lists an order in every status", async () => {
    const { seller, customer } = await arrangeSeller();
    const statuses = [
      "DRAFT",
      "SENDING",
      "SEND_ERROR",
      "SENT_TO_ERP",
      "CREDIT_BLOCKED",
      "AWAITING_FINANCE",
      "APPROVED",
      "REJECTED",
    ] as const;
    const rows = statuses.map((status, index) =>
      trackedRow(seller.id, customer.id, {
        status,
        createdAt: at(statuses.length - index),
      }),
    );
    await saveOrders(rows);

    const response = await listMine(seller);

    expect(response.status).toBe(200);
    const { orders } = response.body as {
      orders: { id: string; status: string }[];
    };
    expect(orders.map(({ id, status }) => ({ id, status }))).toEqual(
      rows.map(({ id, status }) => ({ id, status })),
    );
  });

  it("lists the newest creation first", async () => {
    const { seller, customer } = await arrangeSeller();
    const created = (minute: number) =>
      trackedRow(seller.id, customer.id, { createdAt: at(minute) });
    const middle = created(2);
    const oldest = created(1);
    const newest = created(3);
    // Saved out of order, so that the storage order cannot pass by chance.
    await saveOrders([middle, oldest, newest]);

    const page = await readPage(seller);

    expect(page.ids).toEqual([newest.id, middle.id, oldest.id]);
  });

  it("orders the same creation instant by descending ID on every request", async () => {
    const { seller, customer } = await arrangeSeller();
    await saveOrders(
      [1, 2, 3].map((n) =>
        trackedRow(seller.id, customer.id, {
          id: fixedId(n),
          createdAt: at(1),
        }),
      ),
    );

    for (let read = 0; read < 2; read += 1) {
      const page = await readPage(seller);

      expect(page.ids).toEqual([fixedId(3), fixedId(2), fixedId(1)]);
    }
  });

  it("shows the ERP total of an accepted order", async () => {
    const { seller, customer } = await arrangeSeller();
    await saveOrders([
      trackedRow(seller.id, customer.id, {
        status: "SENT_TO_ERP",
        totalCents: 10_000,
        erpTotalCents: 10_500,
        erpOrderNumber: 4321,
      }),
    ]);

    const response = await listMine(seller);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ orders: [{ totalCents: 10_500 }] });
  });

  it("answers an empty list to a user without orders", async () => {
    const seller = await createUser("SELLER");

    const response = await listMine(seller);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ orders: [], nextCursor: null });
  });
});

describe("order list filters", () => {
  // Orders of two customers in two statuses, plus another user's order that
  // matches every filter.
  async function arrangeFilterable() {
    const { seller, customer } = await arrangeSeller();
    const otherCustomer = await createCustomer(seller.id);
    const otherSeller = await createUser("SELLER");
    const draft = trackedRow(seller.id, customer.id, { createdAt: at(4) });
    const sent = trackedRow(seller.id, customer.id, {
      status: "SENT_TO_ERP",
      createdAt: at(3),
    });
    const otherDraft = trackedRow(seller.id, otherCustomer.id, {
      createdAt: at(2),
    });
    await saveOrders([
      draft,
      sent,
      otherDraft,
      trackedRow(otherSeller.id, customer.id),
      trackedRow(otherSeller.id, customer.id, { status: "SENT_TO_ERP" }),
    ]);
    return { seller, customer, draft, sent, otherDraft };
  }

  it("filters by customer", async () => {
    const { seller, customer, draft, sent } = await arrangeFilterable();

    const page = await readPage(seller, { customerId: customer.id });

    expect(page.ids).toEqual([draft.id, sent.id]);
  });

  it("filters by status", async () => {
    const { seller, sent } = await arrangeFilterable();

    const page = await readPage(seller, { status: "SENT_TO_ERP" });

    expect(page.ids).toEqual([sent.id]);
  });

  it("combines the customer and status filters", async () => {
    const { seller, customer, draft } = await arrangeFilterable();

    const page = await readPage(seller, {
      customerId: customer.id,
      status: "DRAFT",
    });

    expect(page.ids).toEqual([draft.id]);
  });

  it("answers an empty list for a customer without own orders", async () => {
    const { seller } = await arrangeSeller();
    const otherSeller = await createUser("SELLER");
    const foreignCustomer = await createCustomer(otherSeller.id);
    await saveOrders([trackedRow(otherSeller.id, foreignCustomer.id)]);

    for (const customerId of [foreignCustomer.id, randomUUID()]) {
      const response = await listMine(seller, { customerId });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ orders: [], nextCursor: null });
    }
  });

  it.each([
    ["customerId", "not-a-uuid"],
    ["status", "UNKNOWN"],
  ])("refuses an invalid %s filter", async (parameter, value) => {
    const seller = await createUser("SELLER");

    const response = await listMine(seller, { [parameter]: value });

    expectInvalid(response, parameter);
  });
});

describe("order list pages", () => {
  it("walks 45 orders in pages of 20, 20 and 5", async () => {
    const { seller, customer } = await arrangeSeller();
    const newestFirst = await saveSeries(seller.id, customer.id, 45);

    const pages: Awaited<ReturnType<typeof readPage>>[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof readPage>> = await readPage(
        seller,
        cursor ? { cursor } : {},
      );
      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor && pages.length < 5);

    expect(pages.map((page) => page.ids.length)).toEqual([20, 20, 5]);
    expect(pages.flatMap((page) => page.ids)).toEqual(newestFirst);
    expect(pages.map((page) => page.nextCursor)).toEqual([
      expect.any(String),
      expect.any(String),
      null,
    ]);
  });

  it("gives no cursor for exactly one full page", async () => {
    const { seller, customer } = await arrangeSeller();
    const newestFirst = await saveSeries(seller.id, customer.id, 20);

    const page = await readPage(seller);

    expect(page.ids).toEqual(newestFirst);
    expect(page.nextCursor).toBeNull();
  });

  it("splits orders of one instant across pages without repeating or skipping", async () => {
    const { seller, customer } = await arrangeSeller();
    const numbers = Array.from({ length: 25 }, (_, index) => index + 1);
    await saveOrders(
      numbers.map((n) =>
        trackedRow(seller.id, customer.id, {
          id: fixedId(n),
          createdAt: at(1),
        }),
      ),
    );

    const first = await readFirstPage(seller);
    const second = await readPage(seller, { cursor: first.cursor });

    expect([...first.ids, ...second.ids]).toEqual(
      numbers.reverse().map(fixedId),
    );
    expect(second.nextCursor).toBeNull();
  });

  it("continues after the last order when a new one is created between pages", async () => {
    const { seller, customer } = await arrangeSeller();
    const newestFirst = await saveSeries(seller.id, customer.id, 25);

    const first = await readFirstPage(seller);
    await saveOrders([
      trackedRow(seller.id, customer.id, { createdAt: at(100) }),
    ]);
    const second = await readPage(seller, { cursor: first.cursor });

    expect(second.ids).toEqual(newestFirst.slice(20));
  });

  it("keeps the filters on the following pages", async () => {
    const { seller, customer } = await arrangeSeller();
    const sent = Array.from({ length: 25 }, (_, index) =>
      trackedRow(seller.id, customer.id, {
        status: "SENT_TO_ERP",
        createdAt: at(2 * index),
      }),
    );
    // Drafts interleaved with the sent orders, across both pages.
    const drafts = [1, 3, 31, 33, 35].map((minute) =>
      trackedRow(seller.id, customer.id, { createdAt: at(minute) }),
    );
    await saveOrders([...sent, ...drafts]);
    const filter = { status: "SENT_TO_ERP" };

    const first = await readFirstPage(seller, filter);
    const second = await readPage(seller, {
      ...filter,
      cursor: first.cursor,
    });

    expect([...first.ids, ...second.ids]).toEqual(
      sent.map((order) => order.id).reverse(),
    );
    expect(second.nextCursor).toBeNull();
  });

  it("gives no access to another user's orders through their cursor", async () => {
    const { seller, customer } = await arrangeSeller();
    await saveSeries(seller.id, customer.id, 25, 101);
    const otherSeller = await createUser("SELLER");
    const otherCustomer = await createCustomer(otherSeller.id);
    // Older than the cursor position, so they follow it.
    const own = await saveSeries(otherSeller.id, otherCustomer.id, 3);

    const first = await readFirstPage(seller);
    const other = await readPage(otherSeller, { cursor: first.cursor });

    expect(other.ids).toEqual(own);
  });

  const encoded = (position: object) =>
    Buffer.from(JSON.stringify(position)).toString("base64url");

  it.each([
    ["random text", "random-text"],
    [
      "an invalid date",
      encoded({
        createdAt: "yesterday",
        id: "00000000-0000-4000-8000-000000000001",
      }),
    ],
    [
      "an invalid ID",
      encoded({ createdAt: "2026-11-01T00:00:00.000Z", id: "1" }),
    ],
    [
      // Well formed, but PostgreSQL has no year zero.
      "a date in year 0000",
      encoded({
        createdAt: "0000-12-31T23:59:59.999Z",
        id: "00000000-0000-4000-8000-000000000001",
      }),
    ],
  ])("refuses a cursor with %s", async (_case, cursor) => {
    const seller = await createUser("SELLER");

    const response = await listMine(seller, { cursor });

    expectInvalid(response, "cursor");
  });
});

function createProduct(erpId: string, active = true) {
  return testDatabase.database.product.create({
    data: productData({ erpId, active }),
  });
}

type TestProduct = Awaited<ReturnType<typeof createProduct>>;

function addItem(
  orderId: string,
  product: TestProduct,
  quantity: number,
  unitPriceCents: number,
  id: string = randomUUID(),
) {
  return testDatabase.database.orderItem.create({
    data: {
      id,
      orderId,
      productId: product.id,
      quantity,
      unitPriceCents,
      subtotalCents: quantity * unitPriceCents,
    },
  });
}

type SavedItem = Awaited<ReturnType<typeof addItem>>;

const itemEntry = (item: SavedItem, product: TestProduct) => ({
  id: item.id,
  productId: product.id,
  product: {
    erpId: product.erpId,
    description: product.description,
    unit: product.unit,
    active: product.active,
  },
  quantity: item.quantity,
  unitPriceCents: item.unitPriceCents,
  subtotalCents: item.subtotalCents,
});

// Entries are saved one by one, so each call records after the previous one.
function recordChange(entry: {
  orderId: string;
  actorId: string;
  previousStatus: OrderStatus | null;
  nextStatus: OrderStatus;
  occurredAt: Date;
  reason?: string;
  reviewedTotalCents?: number;
  erpTotalCents?: number;
}) {
  return testDatabase.database.orderStatusHistory.create({ data: entry });
}

async function saveOrder(row: ReturnType<typeof trackedRow>) {
  await saveOrders([row]);
  return row;
}

async function readHistory(user: TestUser, orderId: string) {
  const response = await readMine(user, orderId);

  expect(response.status).toBe(200);
  return (response.body as { history?: unknown }).history;
}

async function userName(userId: string) {
  const { name } = await testDatabase.database.user.findUniqueOrThrow({
    where: { id: userId },
    select: { name: true },
  });
  return name;
}

describe("order detail content", () => {
  it("shows a sent order with its totals and its items by product code", async () => {
    const { seller, customer } = await arrangeSeller();
    const order = await saveOrder(
      trackedRow(seller.id, customer.id, {
        status: "SENT_TO_ERP",
        createdAt: at(1),
        totalCents: 10_000,
        erpTotalCents: 10_500,
        erpOrderNumber: 4321,
      }),
    );
    await testDatabase.database.order.update({
      where: { id: order.id },
      data: { updatedAt: at(2) },
    });
    // Added out of code order, so that the storage order cannot pass by chance.
    const later = await createProduct("P90002", false);
    const earlier = await createProduct("P90001");
    const second = await addItem(order.id, later, 3, 2000);
    const first = await addItem(order.id, earlier, 2, 2000);

    const response = await readMine(seller, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: order.id,
      status: "SENT_TO_ERP",
      createdAt: at(1).toISOString(),
      updatedAt: at(2).toISOString(),
      customer: {
        id: customer.id,
        erpId: customer.erpId,
        name: customer.name,
      },
      seller: {
        id: seller.id,
        name: seller.name,
      },
      totalCents: 10_500,
      reviewedTotalCents: 10_000,
      justification: null,
      rejectionReason: null,
      erpTotalCents: 10_500,
      erpOrderNumber: 4321,
      items: [itemEntry(first, earlier), itemEntry(second, later)],
      history: [],
    });
  });

  it("orders lines of the same product by item ID", async () => {
    const { seller, customer } = await arrangeSeller();
    const order = await saveOrder(trackedRow(seller.id, customer.id));
    const product = await createProduct("P90001");
    await addItem(order.id, product, 1, 100, fixedId(2));
    await addItem(order.id, product, 1, 100, fixedId(1));

    const response = await readMine(seller, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      items: [{ id: fixedId(1) }, { id: fixedId(2) }],
    });
  });

  it("shows a draft without changing it or contacting the ERP", async () => {
    const { seller, customer } = await arrangeSeller();
    const order = await saveOrder(
      trackedRow(seller.id, customer.id, { totalCents: 1000 }),
    );
    const product = await createProduct("P90001");
    const item = await addItem(order.id, product, 2, 500);
    const saved = () =>
      testDatabase.database.order.findUniqueOrThrow({
        where: { id: order.id },
        include: { items: true, statusHistory: true },
      });
    const before = await saved();
    const erp = vi.spyOn(globalThis, "fetch");
    onTestFinished(() => {
      erp.mockRestore();
    });

    const response = await readMine(seller, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "DRAFT",
      totalCents: 1000,
      reviewedTotalCents: 1000,
      erpTotalCents: null,
      erpOrderNumber: null,
      items: [itemEntry(item, product)],
    });
    expect(erp).not.toHaveBeenCalled();
    expect(await saved()).toEqual(before);
  });

  // Guard: the route already validates the ID.
  it("refuses a malformed order ID", async () => {
    const seller = await createUser("SELLER");

    const response = await readMine(seller, "not-a-uuid");

    expectInvalid(response, "id");
  });
});

describe("order status history with its actor", () => {
  it("lists every change from creation to acceptance, oldest first, with who made it", async () => {
    const { seller, customer } = await arrangeSeller();
    const manager = await createUser("MANAGER");
    const order = await saveOrder(
      trackedRow(seller.id, customer.id, {
        status: "SENT_TO_ERP",
        totalCents: 10_000,
        erpTotalCents: 10_500,
        erpOrderNumber: 4321,
      }),
    );
    const changes = [
      {
        actorId: seller.id,
        previousStatus: null,
        nextStatus: "DRAFT",
        reason: null,
      },
      {
        actorId: seller.id,
        previousStatus: "DRAFT",
        nextStatus: "SENDING",
        reason: "send-started",
      },
      {
        actorId: seller.id,
        previousStatus: "SENDING",
        nextStatus: "SEND_ERROR",
        reason: "order-send-uncertain",
      },
      {
        actorId: manager.id,
        previousStatus: "SEND_ERROR",
        nextStatus: "SENT_TO_ERP",
        reason: "erp-accepted",
      },
    ] as const;
    for (const [index, { reason, ...change }] of changes.entries()) {
      await recordChange({
        ...change,
        ...(reason ? { reason } : {}),
        orderId: order.id,
        occurredAt: at(index + 1),
        // Stored on the acceptance, and not part of this history.
        ...(change.nextStatus === "SENT_TO_ERP"
          ? { reviewedTotalCents: 10_000, erpTotalCents: 10_500 }
          : {}),
      });
    }
    const names = new Map([
      [seller.id, await userName(seller.id)],
      [manager.id, await userName(manager.id)],
    ]);

    const history = await readHistory(seller, order.id);

    expect(history).toEqual(
      changes.map(({ actorId, ...change }, index) => ({
        ...change,
        occurredAt: at(index + 1).toISOString(),
        actor: { id: actorId, name: names.get(actorId) },
      })),
    );
  });

  it("keeps entries of the same instant in the order they were recorded", async () => {
    const { seller, customer } = await arrangeSeller();
    const order = await saveOrder(trackedRow(seller.id, customer.id));
    const entry = { orderId: order.id, actorId: seller.id };
    // Recorded first, but it happened last.
    await recordChange({
      ...entry,
      previousStatus: "SEND_ERROR",
      nextStatus: "SENT_TO_ERP",
      occurredAt: at(2),
    });
    await recordChange({
      ...entry,
      previousStatus: "DRAFT",
      nextStatus: "SENDING",
      occurredAt: at(1),
    });
    await recordChange({
      ...entry,
      previousStatus: "SENDING",
      nextStatus: "SEND_ERROR",
      occurredAt: at(1),
    });

    const history = await readHistory(seller, order.id);

    expect(history).toMatchObject([
      { nextStatus: "SENDING" },
      { nextStatus: "SEND_ERROR" },
      { nextStatus: "SENT_TO_ERP" },
    ]);
  });

  it("answers an empty history for an order saved without one", async () => {
    const { seller, customer } = await arrangeSeller();
    const order = await saveOrder(
      trackedRow(seller.id, customer.id, { totalCents: 1000 }),
    );
    const product = await createProduct("P90001");
    const item = await addItem(order.id, product, 2, 500);

    const response = await readMine(seller, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      history: [],
      totalCents: 1000,
      items: [itemEntry(item, product)],
    });
  });

  it("shows the current name of a renamed actor", async () => {
    const { seller, customer } = await arrangeSeller();
    const order = await saveOrder(trackedRow(seller.id, customer.id));
    await recordChange({
      orderId: order.id,
      actorId: seller.id,
      previousStatus: null,
      nextStatus: "DRAFT",
      occurredAt: at(1),
    });
    const before = await userName(seller.id);

    expect(await readHistory(seller, order.id)).toMatchObject([
      { actor: { id: seller.id, name: before } },
    ]);

    await testDatabase.database.user.update({
      where: { id: seller.id },
      data: { name: "Renamed Seller" },
    });

    expect(await readHistory(seller, order.id)).toMatchObject([
      { actor: { id: seller.id, name: "Renamed Seller" } },
    ]);
  });
});

// Characterization: added after the history read already ordered by sequence,
// so it passed from the start. It fails if that tie-break is removed.
describe("order history tie-break (characterization)", () => {
  it("orders entries of one instant by recording sequence, not by saving order", async () => {
    const { seller, customer } = await arrangeSeller();
    const order = await saveOrder(trackedRow(seller.id, customer.id));
    // Saved with the sequence numbers out of order, all at the same instant.
    for (const [sequence, nextStatus] of [
      [3000, "SENT_TO_ERP"],
      [1000, "SENDING"],
      [2000, "SEND_ERROR"],
    ] as const) {
      await testDatabase.database.orderStatusHistory.create({
        data: {
          sequence,
          orderId: order.id,
          actorId: seller.id,
          nextStatus,
          occurredAt: at(1),
        },
      });
    }

    const history = await readHistory(seller, order.id);

    expect(history).toMatchObject([
      { nextStatus: "SENDING" },
      { nextStatus: "SEND_ERROR" },
      { nextStatus: "SENT_TO_ERP" },
    ]);
  });
});

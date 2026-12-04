import { createHash, randomBytes, randomUUID } from "node:crypto";

import request from "supertest";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";

import {
  customerData,
  orderData,
  productData,
  receivableData,
  userData,
} from "../../tests/support/data-factories.js";
import { erpCustomer, erpReceivable } from "../../tests/support/fake-erp.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import { insertUnassignedOrder } from "../../tests/support/unassigned-order.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createOpenApiDocument } from "../shared/http/openapi.js";
import { createApp } from "./create-app.js";

// Invented data that exists only inside the isolated test database and app.
const ORDERS = "/api/v1/orders";
const PRODUCTS = "/api/v1/products";
const VALIDATION_ERROR =
  "https://node-boilerplate.dev/problems/validation-error";
const DOMAIN_PROBLEM = "urn:distrilux:problem:";
// Largest value of the integer columns that store cents.
const MAX_CENTS = 2_147_483_647;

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

function createSeller() {
  return createUser("SELLER");
}

function createCustomer(sellerId: string, creditLimitCents = 5_000_000) {
  return testDatabase.database.customer.create({
    data: customerData({ sellerId, creditLimitCents }),
  });
}

function createProduct(overrides: Parameters<typeof productData>[0] = {}) {
  return testDatabase.database.product.create({
    data: productData(overrides),
  });
}

// Saved state is arranged directly so that reading and editing do not depend on
// the creation operation.
function createSavedDraft(
  sellerId: string,
  customerId: string,
  items: { productId: string; quantity: number; unitPriceCents: number }[] = [],
  updatedAt = new Date(),
) {
  const lines = items.map((item) => ({
    ...item,
    subtotalCents: item.quantity * item.unitPriceCents,
  }));
  return testDatabase.database.order.create({
    data: {
      ...orderData({
        sendKey: randomUUID(),
        totalCents: lines.reduce((sum, line) => sum + line.subtotalCents, 0),
      }),
      sellerId,
      customerId,
      updatedAt,
      items: { create: lines },
    },
  });
}

function startDraft(
  authorization: string,
  draftId: string,
  customerId: string,
) {
  return request(app)
    .post(ORDERS)
    .set("Authorization", authorization)
    .send({ draftId, customerId });
}

function savedOrders() {
  return testDatabase.database.order.findMany({
    include: { items: { orderBy: { id: "asc" } } },
    orderBy: { id: "asc" },
  });
}

describe("order draft creation", () => {
  it("creates an empty draft owned by the seller of the session", async () => {
    const seller = await createSeller();
    const customer = await createCustomer(seller.id);
    const draftId = randomUUID();

    const response = await startDraft(
      seller.authorization,
      draftId,
      customer.id,
    );

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ id: draftId });
    expect(await savedOrders()).toMatchObject([
      {
        id: draftId,
        sellerId: seller.id,
        customerId: customer.id,
        status: "DRAFT",
        totalCents: 0,
        items: [],
      },
    ]);
  });

  it("answers a retry with 200 and the same draft", async () => {
    const seller = await createSeller();
    const customer = await createCustomer(seller.id);
    const draftId = randomUUID();

    const first = await startDraft(seller.authorization, draftId, customer.id);
    const retry = await startDraft(seller.authorization, draftId, customer.id);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ id: draftId });
    expect(await savedOrders()).toHaveLength(1);
  });

  it("keeps one draft when the same creation is sent concurrently", async () => {
    const seller = await createSeller();
    const customer = await createCustomer(seller.id);
    const draftId = randomUUID();

    const responses = await Promise.all([
      startDraft(seller.authorization, draftId, customer.id),
      startDraft(seller.authorization, draftId, customer.id),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 201,
    ]);
    expect(responses.map((response) => response.body as unknown)).toEqual([
      { id: draftId },
      { id: draftId },
    ]);
    expect(await savedOrders()).toHaveLength(1);
  });

  it("starts a second independent draft for the same customer", async () => {
    const seller = await createSeller();
    const customer = await createCustomer(seller.id);
    const draftIds = [randomUUID(), randomUUID()];

    for (const draftId of draftIds) {
      const response = await startDraft(
        seller.authorization,
        draftId,
        customer.id,
      );

      expect(response.status).toBe(201);
      expect(response.body).toEqual({ id: draftId });
    }

    for (const draftId of draftIds) {
      const reopened = await request(app)
        .get(`${ORDERS}/${draftId}`)
        .set("Authorization", seller.authorization);

      expect(reopened.status).toBe(200);
      expect(reopened.body).toMatchObject({
        id: draftId,
        customerId: customer.id,
        status: "DRAFT",
        totalCents: 0,
        items: [],
      });
    }
  });
});

describe("saved order drafts", () => {
  it("lists every draft of a portfolio customer and reopens one with its items", async () => {
    const seller = await createSeller();
    const otherSeller = await createSeller();
    const customer = await createCustomer(seller.id);
    const otherCustomer = await createCustomer(seller.id);
    const product = await createProduct();
    const older = await createSavedDraft(
      seller.id,
      customer.id,
      [{ productId: product.id, quantity: 2, unitPriceCents: 500 }],
      new Date("2026-11-20T10:00:00.000Z"),
    );
    const newer = await createSavedDraft(
      seller.id,
      customer.id,
      [],
      new Date("2026-11-21T10:00:00.000Z"),
    );
    await createSavedDraft(seller.id, otherCustomer.id);
    // Recorded for a previous seller: the current portfolio decides access.
    const inherited = await createSavedDraft(
      otherSeller.id,
      customer.id,
      [],
      new Date("2026-11-22T10:00:00.000Z"),
    );

    const list = await request(app)
      .get(ORDERS)
      .query({ customerId: customer.id, status: "DRAFT" })
      .set("Authorization", seller.authorization);

    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      orders: [inherited, newer, older].map((order) => ({
        id: order.id,
        customerId: customer.id,
        status: "DRAFT",
        totalCents: order.totalCents,
        updatedAt: order.updatedAt.toISOString(),
      })),
    });

    const reopened = await request(app)
      .get(`${ORDERS}/${older.id}`)
      .set("Authorization", seller.authorization);

    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({
      id: older.id,
      sellerId: seller.id,
      customerId: customer.id,
      status: "DRAFT",
      customer: {
        id: customer.id,
        erpId: customer.erpId,
        name: customer.name,
      },
      availableCreditCents: customer.creditLimitCents,
      creditDecision: { kind: "allowed" },
      totalCents: 1000,
      items: [
        {
          productId: product.id,
          product: {
            erpId: product.erpId,
            description: product.description,
            unit: product.unit,
            active: true,
          },
          quantity: 2,
          unitPriceCents: 500,
          subtotalCents: 1000,
        },
      ],
    });
  });
});

describe("order building role access", () => {
  // Every order-building operation, against an existing customer and draft.
  async function arrangeOperations() {
    const owner = await createSeller();
    const customer = await createCustomer(owner.id);
    const product = await createProduct();
    const draft = await createSavedDraft(owner.id, customer.id);
    return [
      () =>
        request(app)
          .post(ORDERS)
          .send({ draftId: randomUUID(), customerId: customer.id }),
      () =>
        request(app)
          .get(ORDERS)
          .query({ customerId: customer.id, status: "DRAFT" }),
      () => request(app).get(`${ORDERS}/${draft.id}`),
      () =>
        request(app)
          .put(`${ORDERS}/${draft.id}/items`)
          .send({ items: [{ productId: product.id, quantity: 1 }] }),
      () => request(app).get(PRODUCTS).query({ q: "product" }),
    ];
  }

  it("refuses every operation without a session with 401", async () => {
    const operations = await arrangeOperations();
    const before = await savedOrders();

    for (const operation of operations) {
      const response = await operation();

      expect(response.status).toBe(401);
      expect(response.type).toBe("application/problem+json");
    }
    expect(await savedOrders()).toEqual(before);
  });

  it.each(["FINANCE", "ADMIN"] as const)(
    "forbids every operation to the role %s with 403",
    async (role) => {
      const operations = await arrangeOperations();
      const user = await createUser(role);
      const before = await savedOrders();

      for (const operation of operations) {
        const response = await operation().set(
          "Authorization",
          user.authorization,
        );

        expect(response.status).toBe(403);
        expect(response.type).toBe("application/problem+json");
      }
      expect(await savedOrders()).toEqual(before);
    },
  );
});

describe("order draft portfolio access", () => {
  it("denies a customer outside the portfolio with the response of a missing one", async () => {
    const seller = await createSeller();
    const otherSeller = await createSeller();
    const ownCustomer = await createCustomer(seller.id);
    const foreignCustomer = await createCustomer(otherSeller.id);
    const foreignDraft = await createSavedDraft(
      otherSeller.id,
      foreignCustomer.id,
    );
    const before = await savedOrders();

    // Positive control: an unimplemented route would also answer 404.
    const control = await request(app)
      .get(ORDERS)
      .query({ customerId: ownCustomer.id, status: "DRAFT" })
      .set("Authorization", seller.authorization);
    expect(control.status).toBe(200);

    const attempts = [
      await startDraft(seller.authorization, randomUUID(), foreignCustomer.id),
      await startDraft(seller.authorization, randomUUID(), randomUUID()),
      await request(app)
        .get(ORDERS)
        .query({ customerId: foreignCustomer.id, status: "DRAFT" })
        .set("Authorization", seller.authorization),
      await request(app)
        .get(`${ORDERS}/${foreignDraft.id}`)
        .set("Authorization", seller.authorization),
      await request(app)
        .put(`${ORDERS}/${foreignDraft.id}/items`)
        .set("Authorization", seller.authorization)
        .send({ items: [] }),
    ];

    for (const response of attempts) {
      expect(response.status).toBe(404);
      expect(response.type).toBe("application/problem+json");
    }
    const [foreign, missing] = attempts.map((response) => {
      const { type, title, detail } = response.body as Record<string, unknown>;
      return { type, title, detail };
    });
    expect(foreign).toEqual(missing);
    expect(await savedOrders()).toEqual(before);
  });
});

describe("order draft items", () => {
  it("replaces the item set above the available credit, keeping the saved price and removing omitted items", async () => {
    const seller = await createSeller();
    // Available credit is 2000: the open title counts and the paid one does not.
    const customer = await createCustomer(seller.id, 5_000);
    const openTitle = receivableData({ amountCents: 3_000 });
    const paidTitle = receivableData({
      amountCents: 1_000,
      status: "PAID" as const,
      paidAt: new Date("2026-11-01"),
    });
    await testDatabase.database.receivable.createMany({
      data: [openTitle, paidTitle].map((title) => ({
        ...title,
        customerId: customer.id,
      })),
    });
    const kept = await createProduct({ listPriceCents: 600 });
    const removed = await createProduct();
    const added = await createProduct({ listPriceCents: 800 });
    const draft = await createSavedDraft(seller.id, customer.id, [
      { productId: kept.id, quantity: 1, unitPriceCents: 500 },
      { productId: removed.id, quantity: 1, unitPriceCents: 1050 },
    ]);
    const replacement = {
      items: [
        { productId: kept.id, quantity: 3 },
        { productId: added.id, quantity: 1 },
      ],
    };

    // Sending the same replacement twice must not accumulate quantities.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(app)
        .put(`${ORDERS}/${draft.id}/items`)
        .set("Authorization", seller.authorization)
        .send(replacement);

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: draft.id,
        status: "DRAFT",
        totalCents: 2300,
        availableCreditCents: 2000,
      });
      const { items } = response.body as { items: unknown[] };
      expect(items).toHaveLength(2);
      expect(items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            productId: kept.id,
            quantity: 3,
            unitPriceCents: 500,
            subtotalCents: 1500,
          }),
          expect.objectContaining({
            productId: added.id,
            quantity: 1,
            unitPriceCents: 800,
            subtotalCents: 800,
          }),
        ]),
      );
    }

    const [saved] = await savedOrders();
    expect(saved?.totalCents).toBe(2300);
    expect(saved?.items.map((item) => item.productId).sort()).toEqual(
      [kept.id, added.id].sort(),
    );
  });
});

describe("active product search", () => {
  it("finds active products by partial code or description, ignoring case", async () => {
    const seller = await createSeller();
    const byDescription = await createProduct({
      erpId: "P0002",
      description: "Suco ABC",
    });
    const byCode = await createProduct({
      erpId: "ABC01",
      description: "Agua",
    });
    await createProduct({
      erpId: "ABC02",
      description: "Suco ABC",
      active: false,
    });
    await createProduct({ erpId: "P0003", description: "Cafe" });

    const response = await request(app)
      .get(PRODUCTS)
      .query({ q: "abc" })
      .set("Authorization", seller.authorization);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      products: [byCode, byDescription].map((product) => ({
        id: product.id,
        erpId: product.erpId,
        description: product.description,
        unit: product.unit,
        listPriceCents: product.listPriceCents,
      })),
    });
  });

  it("returns an empty list for a blank query", async () => {
    const seller = await createSeller();
    await createProduct();

    const response = await request(app)
      .get(PRODUCTS)
      .query({ q: "   " })
      .set("Authorization", seller.authorization);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ products: [] });
  });
});

function saveItems(authorization: string, orderId: string, body: object) {
  return request(app)
    .put(`${ORDERS}/${orderId}/items`)
    .set("Authorization", authorization)
    .send(body);
}

function readDraft(authorization: string, orderId: string) {
  return request(app)
    .get(`${ORDERS}/${orderId}`)
    .set("Authorization", authorization);
}

function listDrafts(authorization: string, customerId: string) {
  return request(app)
    .get(ORDERS)
    .query({ customerId, status: "DRAFT" })
    .set("Authorization", authorization);
}

function expectProblem(
  response: request.Response,
  status: number,
  type: string,
) {
  expect(response.status).toBe(status);
  expect(response.type).toBe("application/problem+json");
  expect(response.body).toMatchObject({ status, type });
}

// The parts of a problem that must not tell a missing resource from a denied one.
function publicProblem(response: request.Response) {
  const { type, title, detail } = response.body as Record<string, unknown>;
  return { type, title, detail };
}

describe("current portfolio and draft authorship", () => {
  async function arrangeSellers() {
    const seller = await createSeller();
    const otherSeller = await createSeller();
    const customer = await createCustomer(seller.id);
    const draft = await createSavedDraft(seller.id, customer.id);
    return { seller, otherSeller, customer, draft };
  }

  it.each(["another seller", "no seller"] as const)(
    "denies the author once the customer is assigned to %s",
    async (assignment) => {
      const { seller, otherSeller, customer, draft } = await arrangeSellers();
      const control = await readDraft(seller.authorization, draft.id);
      expect(control.status).toBe(200);

      await testDatabase.database.customer.update({
        where: { id: customer.id },
        data: {
          sellerId: assignment === "no seller" ? null : otherSeller.id,
        },
      });
      const before = await savedOrders();
      const missing = await readDraft(seller.authorization, randomUUID());
      const denied = [
        await readDraft(seller.authorization, draft.id),
        await saveItems(seller.authorization, draft.id, { items: [] }),
        await listDrafts(seller.authorization, customer.id),
        await startDraft(seller.authorization, randomUUID(), customer.id),
      ];

      for (const response of [missing, ...denied]) {
        expectProblem(response, 404, "about:blank");
        expect(publicProblem(response)).toEqual(publicProblem(missing));
      }
      expect(await savedOrders()).toEqual(before);
    },
  );

  it("lets the new portfolio seller continue a draft after a portfolio move", async () => {
    const { otherSeller, customer, draft } = await arrangeSellers();
    const product = await createProduct({ listPriceCents: 300 });
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { sellerId: otherSeller.id },
    });

    const list = await listDrafts(otherSeller.authorization, customer.id);
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ orders: [{ id: draft.id }] });

    const detail = await readDraft(otherSeller.authorization, draft.id);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ id: draft.id });

    const saved = await saveItems(otherSeller.authorization, draft.id, {
      items: [{ productId: product.id, quantity: 3 }],
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ id: draft.id, totalCents: 900 });
  });
});

describe("order draft creation conflicts", () => {
  it("refuses a draft ID already used for another customer", async () => {
    const seller = await createSeller();
    const customer = await createCustomer(seller.id);
    const otherCustomer = await createCustomer(seller.id);
    const draft = await createSavedDraft(seller.id, customer.id);
    const before = await savedOrders();

    const response = await startDraft(
      seller.authorization,
      draft.id,
      otherCustomer.id,
    );

    expectProblem(response, 409, `${DOMAIN_PROBLEM}draft-id-conflict`);
    expect(await savedOrders()).toEqual(before);
  });

  it("refuses a draft ID of another seller without disclosing that draft", async () => {
    const seller = await createSeller();
    const otherSeller = await createSeller();
    const customer = await createCustomer(seller.id);
    const foreignCustomer = await createCustomer(otherSeller.id);
    const foreignDraft = await createSavedDraft(
      otherSeller.id,
      foreignCustomer.id,
    );
    const before = await savedOrders();

    const response = await startDraft(
      seller.authorization,
      foreignDraft.id,
      customer.id,
    );

    expectProblem(response, 409, `${DOMAIN_PROBLEM}draft-id-conflict`);
    expect(response.text).not.toContain(foreignCustomer.id);
    expect(response.text).not.toContain(otherSeller.id);
    expect(await savedOrders()).toEqual(before);
  });

  it.each(["BLOCKED", "INACTIVE", "PROSPECT"] as const)(
    "refuses a new draft for a %s customer",
    async (status) => {
      const seller = await createSeller();
      const customer = await createCustomer(seller.id);
      await testDatabase.database.customer.update({
        where: { id: customer.id },
        data: { status },
      });

      const response = await startDraft(
        seller.authorization,
        randomUUID(),
        customer.id,
      );

      expectProblem(response, 409, `${DOMAIN_PROBLEM}customer-not-active`);
      expect(await savedOrders()).toEqual([]);
    },
  );
});

// The saved order is seeded directly, so each case exercises only the replay.
describe("order draft creation replay", () => {
  it.each(["another seller", "no seller"] as const)(
    "hides the replay once the customer is assigned to %s",
    async (assignment) => {
      const { seller, customer, draft } = await arrangeDraftWithItem();
      const otherSeller = await createSeller();
      const foreignCustomer = await createCustomer(otherSeller.id);

      // Positive control: the same request is a replay before the change.
      const control = await startDraft(
        seller.authorization,
        draft.id,
        customer.id,
      );
      expect(control.status).toBe(200);
      expect(control.body).toEqual({ id: draft.id });

      await testDatabase.database.customer.update({
        where: { id: customer.id },
        data: {
          sellerId: assignment === "no seller" ? null : otherSeller.id,
        },
      });
      const before = await savedOrders();

      const replay = await startDraft(
        seller.authorization,
        draft.id,
        customer.id,
      );
      const inaccessible = await startDraft(
        seller.authorization,
        randomUUID(),
        foreignCustomer.id,
      );

      expectProblem(replay, 404, "about:blank");
      expectProblem(inaccessible, 404, "about:blank");
      expect(publicProblem(replay)).toEqual(publicProblem(inaccessible));
      expect(await savedOrders()).toEqual(before);
    },
  );

  it("returns the original ID when the customer became inactive", async () => {
    const { seller, customer, draft } = await arrangeDraftWithItem();
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { status: "INACTIVE" },
    });
    const before = await savedOrders();

    const replay = await startDraft(
      seller.authorization,
      draft.id,
      customer.id,
    );

    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ id: draft.id });
    expect(await savedOrders()).toEqual(before);
  });

  it("returns the original ID of an order that left draft status", async () => {
    const { seller, customer, product, draft } = await arrangeDraftWithItem();
    await testDatabase.database.order.update({
      where: { id: draft.id },
      data: { status: "SENDING" },
    });
    const before = await savedOrders();

    const replay = await startDraft(
      seller.authorization,
      draft.id,
      customer.id,
    );

    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ id: draft.id });

    // The replay does not reopen the order for the draft operations.
    const refused = [
      await readDraft(seller.authorization, draft.id),
      await saveItems(seller.authorization, draft.id, {
        items: [{ productId: product.id, quantity: 9 }],
      }),
    ];

    for (const response of refused) {
      expectProblem(response, 409, `${DOMAIN_PROBLEM}order-not-editable`);
    }
    expect(await savedOrders()).toEqual(before);
  });
});

// A draft with one saved line, used to prove what a request leaves behind.
async function arrangeDraftWithItem() {
  const seller = await createSeller();
  const customer = await createCustomer(seller.id);
  const product = await createProduct();
  const draft = await createSavedDraft(seller.id, customer.id, [
    { productId: product.id, quantity: 2, unitPriceCents: 500 },
  ]);
  return { seller, customer, product, draft };
}

describe("orders that left draft status", () => {
  it.each(["SENDING", "SENT_TO_ERP"] as const)(
    "refuses to read or edit a %s order and preserves it",
    async (status) => {
      const { seller, product, draft } = await arrangeDraftWithItem();
      await testDatabase.database.order.update({
        where: { id: draft.id },
        data: { status },
      });
      const before = await savedOrders();

      const responses = [
        await readDraft(seller.authorization, draft.id),
        await saveItems(seller.authorization, draft.id, {
          items: [{ productId: product.id, quantity: 9 }],
        }),
        await saveItems(seller.authorization, draft.id, { items: [] }),
      ];

      for (const response of responses) {
        expectProblem(response, 409, `${DOMAIN_PROBLEM}order-not-editable`);
      }
      expect(await savedOrders()).toEqual(before);
    },
  );

  it("leaves a sending order out of the draft list", async () => {
    const { seller, customer, draft } = await arrangeDraftWithItem();
    await testDatabase.database.order.update({
      where: { id: draft.id },
      data: { status: "SENDING" },
    });

    const response = await listDrafts(seller.authorization, customer.id);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ orders: [] });
  });
});

describe("order draft item validation", () => {
  it.each([
    ["a missing quantity", undefined],
    ["a zero quantity", 0],
    ["a negative quantity", -1],
    ["a fractional quantity", 1.5],
  ])("refuses %s and preserves the draft", async (_case, quantity) => {
    const { seller, product, draft } = await arrangeDraftWithItem();
    const before = await savedOrders();

    const response = await saveItems(seller.authorization, draft.id, {
      items: [{ productId: product.id, quantity }],
    });

    expectProblem(response, 400, VALIDATION_ERROR);
    expect(await savedOrders()).toEqual(before);
  });

  it("refuses a body without the items array and preserves the draft", async () => {
    const { seller, draft } = await arrangeDraftWithItem();
    const before = await savedOrders();

    const response = await saveItems(seller.authorization, draft.id, {});

    expectProblem(response, 400, VALIDATION_ERROR);
    expect(await savedOrders()).toEqual(before);
  });

  it("refuses a duplicated product and preserves the draft", async () => {
    const { seller, product, draft } = await arrangeDraftWithItem();
    const before = await savedOrders();

    const response = await saveItems(seller.authorization, draft.id, {
      items: [
        { productId: product.id, quantity: 1 },
        { productId: product.id, quantity: 2 },
      ],
    });

    expectProblem(response, 400, VALIDATION_ERROR);
    expect(await savedOrders()).toEqual(before);
  });

  async function createLines(count: number) {
    const data = Array.from({ length: count }, () => productData());
    const products = await testDatabase.database.product.createManyAndReturn({
      data,
    });
    return products.map((product) => ({
      productId: product.id,
      quantity: 1,
    }));
  }

  it("accepts 50 distinct products", async () => {
    const { seller, draft } = await arrangeDraftWithItem();
    const items = await createLines(50);

    const response = await saveItems(seller.authorization, draft.id, { items });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ totalCents: 50 * 1050 });
    const [saved] = await savedOrders();
    expect(saved?.totalCents).toBe(50 * 1050);
    expect(saved?.items.map((item) => item.productId).sort()).toEqual(
      items.map((item) => item.productId).sort(),
    );
  });

  it("refuses 51 distinct products and preserves the draft", async () => {
    const { seller, draft } = await arrangeDraftWithItem();
    const items = await createLines(51);
    const before = await savedOrders();

    const response = await saveItems(seller.authorization, draft.id, { items });

    expectProblem(response, 400, VALIDATION_ERROR);
    expect(await savedOrders()).toEqual(before);
  });

  it.each(["missing", "inactive"] as const)(
    "refuses a %s product and preserves the draft",
    async (kind) => {
      const { seller, product, draft } = await arrangeDraftWithItem();
      const productId =
        kind === "missing"
          ? randomUUID()
          : (await createProduct({ active: false })).id;
      const before = await savedOrders();

      // The valid line must not be saved on its own.
      const response = await saveItems(seller.authorization, draft.id, {
        items: [
          { productId: product.id, quantity: 7 },
          { productId, quantity: 1 },
        ],
      });

      expectProblem(response, 400, `${DOMAIN_PROBLEM}invalid-draft-product`);
      expect(await savedOrders()).toEqual(before);
    },
  );

  it("refuses a saved product that became inactive and preserves the draft", async () => {
    const { seller, product, draft } = await arrangeDraftWithItem();
    await testDatabase.database.product.update({
      where: { id: product.id },
      data: { active: false },
    });
    const before = await savedOrders();

    const response = await saveItems(seller.authorization, draft.id, {
      items: [{ productId: product.id, quantity: 3 }],
    });

    expectProblem(response, 400, `${DOMAIN_PROBLEM}invalid-draft-product`);
    expect(await savedOrders()).toEqual(before);
  });

  it("clears the draft with an empty items array", async () => {
    const { seller, draft } = await arrangeDraftWithItem();

    const response = await saveItems(seller.authorization, draft.id, {
      items: [],
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: draft.id,
      status: "DRAFT",
      totalCents: 0,
      items: [],
    });
    expect(await savedOrders()).toMatchObject([
      { id: draft.id, status: "DRAFT", totalCents: 0, items: [] },
    ]);
  });
});

describe("order draft amount range", () => {
  it("accepts a total equal to the largest supported value", async () => {
    const { seller, draft } = await arrangeDraftWithItem();
    const product = await createProduct({ listPriceCents: MAX_CENTS });

    const response = await saveItems(seller.authorization, draft.id, {
      items: [{ productId: product.id, quantity: 1 }],
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ totalCents: MAX_CENTS });
    expect(await savedOrders()).toMatchObject([{ totalCents: MAX_CENTS }]);
  });

  it.each([
    ["a subtotal", [{ price: 2_000_000_000, quantity: 2 }]],
    [
      "a total of subtotals that fit",
      [
        { price: 1_500_000_000, quantity: 1 },
        { price: 1_500_000_000, quantity: 1 },
      ],
    ],
  ])(
    "refuses %s above the range and preserves the draft",
    async (_case, lines) => {
      const { seller, draft } = await arrangeDraftWithItem();
      const items = [];
      for (const { price, quantity } of lines) {
        const product = await createProduct({ listPriceCents: price });
        items.push({ productId: product.id, quantity });
      }
      const before = await savedOrders();

      const response = await saveItems(seller.authorization, draft.id, {
        items,
      });

      expectProblem(
        response,
        400,
        `${DOMAIN_PROBLEM}draft-amount-out-of-range`,
      );
      expect(await savedOrders()).toEqual(before);
    },
  );
});

function createManager() {
  return createUser("MANAGER");
}

// A customer whose portfolio seller is optional, as a manager may find it.
function createManagedCustomer(sellerId: string | null = null) {
  return testDatabase.database.customer.create({
    data: customerData({ sellerId }),
  });
}

describe("manager draft creation", () => {
  it.each(["with", "without"] as const)(
    "assigns a manager draft for a customer %s a portfolio seller to that portfolio",
    async (portfolio) => {
      const manager = await createManager();
      const seller = await createSeller();
      const customer = await createManagedCustomer(
        portfolio === "with" ? seller.id : null,
      );
      const assignedSellerId = portfolio === "with" ? seller.id : null;
      const product = await createProduct({ listPriceCents: 700 });
      const draftId = randomUUID();

      const created = await startDraft(
        manager.authorization,
        draftId,
        customer.id,
      );

      expect(created.status).toBe(201);
      expect(created.body).toEqual({ id: draftId });
      expect(await savedOrders()).toMatchObject([
        {
          id: draftId,
          customerId: customer.id,
          sellerId: assignedSellerId,
          status: "DRAFT",
          totalCents: 0,
          items: [],
        },
      ]);

      const detail = await readDraft(manager.authorization, draftId);
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({
        id: draftId,
        sellerId: assignedSellerId,
        items: [],
      });

      const saved = await saveItems(manager.authorization, draftId, {
        items: [{ productId: product.id, quantity: 2 }],
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({
        sellerId: assignedSellerId,
        totalCents: 1400,
      });
      expect(await savedOrders()).toMatchObject([
        { sellerId: assignedSellerId, totalCents: 1400 },
      ]);
    },
  );

  it("starts two independent drafts for the same customer", async () => {
    const manager = await createManager();
    const customer = await createManagedCustomer();
    const draftIds = [randomUUID(), randomUUID()];

    for (const draftId of draftIds) {
      const created = await startDraft(
        manager.authorization,
        draftId,
        customer.id,
      );
      expect(created.status).toBe(201);
    }
    for (const draftId of draftIds) {
      const reopened = await readDraft(manager.authorization, draftId);
      expect(reopened.status).toBe(200);
      expect(reopened.body).toMatchObject({ id: draftId, sellerId: null });
    }
  });

  it.each(["BLOCKED", "INACTIVE", "PROSPECT"] as const)(
    "refuses a new draft for a %s customer",
    async (status) => {
      const manager = await createManager();
      const customer = await createManagedCustomer();
      await testDatabase.database.customer.update({
        where: { id: customer.id },
        data: { status },
      });

      const response = await startDraft(
        manager.authorization,
        randomUUID(),
        customer.id,
      );

      expectProblem(response, 409, `${DOMAIN_PROBLEM}customer-not-active`);
      expect(await savedOrders()).toEqual([]);
    },
  );

  it("answers 404 for a missing customer or order", async () => {
    const manager = await createManager();

    const responses = [
      await startDraft(manager.authorization, randomUUID(), randomUUID()),
      await listDrafts(manager.authorization, randomUUID()),
      await readDraft(manager.authorization, randomUUID()),
      await saveItems(manager.authorization, randomUUID(), { items: [] }),
    ];

    for (const response of responses) {
      expectProblem(response, 404, "about:blank");
    }
    expect(await savedOrders()).toEqual([]);
  });
});

describe("manager draft creation replay", () => {
  async function arrangeManagerDraft() {
    const manager = await createManager();
    const seller = await createSeller();
    const customer = await createManagedCustomer(seller.id);
    const draftId = randomUUID();
    const created = await startDraft(
      manager.authorization,
      draftId,
      customer.id,
    );
    expect(created.status).toBe(201);
    return { manager, seller, customer, draftId };
  }

  it("answers a retry by the same manager with 200 and the same draft", async () => {
    const { manager, customer, draftId } = await arrangeManagerDraft();
    const before = await savedOrders();

    const retry = await startDraft(manager.authorization, draftId, customer.id);

    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ id: draftId });
    expect(await savedOrders()).toEqual(before);
  });

  it("keeps one unassigned draft when a manager creation is sent concurrently", async () => {
    const manager = await createManager();
    const customer = await createManagedCustomer();
    const draftId = randomUUID();

    const responses = await Promise.all([
      startDraft(manager.authorization, draftId, customer.id),
      startDraft(manager.authorization, draftId, customer.id),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([
      200, 201,
    ]);
    expect(responses.map((response) => response.body as unknown)).toEqual([
      { id: draftId },
      { id: draftId },
    ]);
    expect(await savedOrders()).toMatchObject([
      { id: draftId, sellerId: null },
    ]);
  });

  it("returns the original ID after the customer became inactive", async () => {
    const { manager, customer, draftId } = await arrangeManagerDraft();
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { status: "INACTIVE" },
    });
    const before = await savedOrders();

    const retry = await startDraft(manager.authorization, draftId, customer.id);

    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ id: draftId });
    expect(await savedOrders()).toEqual(before);
  });

  it("returns the original ID of an order that left draft status", async () => {
    const { manager, customer, draftId } = await arrangeManagerDraft();
    await testDatabase.database.order.update({
      where: { id: draftId },
      data: { status: "SENDING" },
    });
    const before = await savedOrders();

    const retry = await startDraft(manager.authorization, draftId, customer.id);

    expect(retry.status).toBe(200);
    expect(retry.body).toEqual({ id: draftId });
    expectProblem(
      await readDraft(manager.authorization, draftId),
      409,
      `${DOMAIN_PROBLEM}order-not-editable`,
    );
    expect(await savedOrders()).toEqual(before);
  });

  it.each(["another manager", "the portfolio seller"] as const)(
    "refuses a manager's draft ID reused by %s",
    async (actor) => {
      const { seller, customer, draftId } = await arrangeManagerDraft();
      const other =
        actor === "another manager" ? await createManager() : seller;
      const before = await savedOrders();

      const response = await startDraft(
        other.authorization,
        draftId,
        customer.id,
      );

      expectProblem(response, 409, `${DOMAIN_PROBLEM}draft-id-conflict`);
      expect(await savedOrders()).toEqual(before);
    },
  );

  it("refuses a manager's draft ID reused for another customer", async () => {
    const { manager, draftId } = await arrangeManagerDraft();
    const otherCustomer = await createManagedCustomer();
    const before = await savedOrders();

    const response = await startDraft(
      manager.authorization,
      draftId,
      otherCustomer.id,
    );

    expectProblem(response, 409, `${DOMAIN_PROBLEM}draft-id-conflict`);
    expect(await savedOrders()).toEqual(before);
  });

  // The saved draft is seeded without a recorded creator, as earlier orders are.
  it("refuses a seller's earlier draft ID reused by a manager", async () => {
    const { customer, draft } = await arrangeDraftWithItem();
    const manager = await createManager();
    const before = await savedOrders();

    const response = await startDraft(
      manager.authorization,
      draft.id,
      customer.id,
    );

    expectProblem(response, 409, `${DOMAIN_PROBLEM}draft-id-conflict`);
    expect(await savedOrders()).toEqual(before);
  });

  it("refuses a seller's new draft ID reused by a manager", async () => {
    const seller = await createSeller();
    const manager = await createManager();
    const customer = await createCustomer(seller.id);
    const draftId = randomUUID();
    const created = await startDraft(
      seller.authorization,
      draftId,
      customer.id,
    );
    expect(created.status).toBe(201);
    const before = await savedOrders();

    const response = await startDraft(
      manager.authorization,
      draftId,
      customer.id,
    );

    expectProblem(response, 409, `${DOMAIN_PROBLEM}draft-id-conflict`);
    expect(await savedOrders()).toEqual(before);
  });
});

describe("manager access to saved drafts", () => {
  it("lists assigned and unassigned drafts of the customer and reopens each", async () => {
    const manager = await createManager();
    const { seller, customer, product, draft } = await arrangeDraftWithItem();
    const unassigned = await insertUnassignedOrder(
      testDatabase.database,
      customer.id,
      new Date(draft.updatedAt.getTime() + 60_000),
    );
    const sending = await createSavedDraft(seller.id, customer.id);
    await testDatabase.database.order.update({
      where: { id: sending.id },
      data: { status: "SENDING" },
    });
    const otherCustomer = await createCustomer(seller.id);
    await createSavedDraft(seller.id, otherCustomer.id);

    const list = await listDrafts(manager.authorization, customer.id);

    expect(list.status).toBe(200);
    expect(list.body).toEqual({
      orders: [unassigned, draft].map((order) => ({
        id: order.id,
        customerId: customer.id,
        status: "DRAFT",
        totalCents: order.totalCents,
        updatedAt: order.updatedAt.toISOString(),
      })),
    });

    const assignedDetail = await readDraft(manager.authorization, draft.id);
    expect(assignedDetail.status).toBe(200);
    expect(assignedDetail.body).toMatchObject({
      sellerId: seller.id,
      items: [{ productId: product.id, quantity: 2, unitPriceCents: 500 }],
    });
    const unassignedDetail = await readDraft(
      manager.authorization,
      unassigned.id,
    );
    expect(unassignedDetail.status).toBe(200);
    expect(unassignedDetail.body).toMatchObject({ sellerId: null, items: [] });
  });

  it("edits a seller's draft without changing its assignment", async () => {
    const manager = await createManager();
    const { seller, product, draft } = await arrangeDraftWithItem();

    const response = await saveItems(manager.authorization, draft.id, {
      items: [{ productId: product.id, quantity: 3 }],
    });

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      sellerId: seller.id,
      totalCents: 1500,
    });
    expect(await savedOrders()).toMatchObject([
      { id: draft.id, sellerId: seller.id, totalCents: 1500 },
    ]);
    const reopened = await readDraft(seller.authorization, draft.id);
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({
      sellerId: seller.id,
      totalCents: 1500,
    });
  });

  it.each(["SENDING", "SENT_TO_ERP"] as const)(
    "refuses to read or edit a %s order and preserves it",
    async (status) => {
      const manager = await createManager();
      const { product, draft } = await arrangeDraftWithItem();
      await testDatabase.database.order.update({
        where: { id: draft.id },
        data: { status },
      });
      const before = await savedOrders();

      const responses = [
        await readDraft(manager.authorization, draft.id),
        await saveItems(manager.authorization, draft.id, {
          items: [{ productId: product.id, quantity: 9 }],
        }),
      ];

      for (const response of responses) {
        expectProblem(response, 409, `${DOMAIN_PROBLEM}order-not-editable`);
      }
      expect(await savedOrders()).toEqual(before);
    },
  );

  it("searches the active catalog", async () => {
    const manager = await createManager();
    const active = await createProduct({ description: "Suco ABC" });
    await createProduct({ description: "Suco ABC", active: false });
    const search = (q: string) =>
      request(app)
        .get(PRODUCTS)
        .query({ q })
        .set("Authorization", manager.authorization);

    const response = await search("abc");
    const blank = await search("   ");

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ products: [{ id: active.id }] });
    expect((response.body as { products: unknown[] }).products).toHaveLength(1);
    expect(blank.status).toBe(200);
    expect(blank.body).toEqual({ products: [] });
  });
});

describe("seller access to every draft of a portfolio customer", () => {
  it("lets the portfolio seller continue manager and unassigned drafts", async () => {
    const { seller, customer, product, draft } = await arrangeDraftWithItem();
    const manager = await createManager();
    const managerDraftId = randomUUID();
    const created = await startDraft(
      manager.authorization,
      managerDraftId,
      customer.id,
    );
    expect(created.status).toBe(201);
    const unassigned = await insertUnassignedOrder(
      testDatabase.database,
      customer.id,
    );

    const list = await listDrafts(seller.authorization, customer.id);
    expect(list.status).toBe(200);
    const listedIds = (list.body as { orders: { id: string }[] }).orders.map(
      (order) => order.id,
    );
    expect(listedIds.sort()).toEqual(
      [draft.id, managerDraftId, unassigned.id].sort(),
    );

    for (const draftId of [managerDraftId, unassigned.id]) {
      const detail = await readDraft(seller.authorization, draftId);
      expect(detail.status).toBe(200);

      const saved = await saveItems(seller.authorization, draftId, {
        items: [{ productId: product.id, quantity: 1 }],
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ id: draftId });
    }
  });
});

// Available credit is the limit minus any unpaid titles; every unit costs 100.
async function arrangeCreditDraft(creditLimitCents: number, quantity: number) {
  const seller = await createSeller();
  const customer = await createCustomer(seller.id, creditLimitCents);
  const product = await createProduct({ listPriceCents: 100 });
  const draft = await createSavedDraft(
    seller.id,
    customer.id,
    quantity === 0
      ? []
      : [{ productId: product.id, quantity, unitPriceCents: 100 }],
  );
  const saveAs = (authorization: string, units: number) =>
    saveItems(authorization, draft.id, {
      items: [{ productId: product.id, quantity: units }],
    });
  const readAs = (authorization: string) => readDraft(authorization, draft.id);
  const save = (units: number) => saveAs(seller.authorization, units);
  const read = () => readAs(seller.authorization);
  return { seller, customer, draft, save, read, saveAs, readAs };
}

function expectDraftCredit(
  response: request.Response,
  totalCents: number,
  availableCreditCents: number,
  creditDecision: object,
) {
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject({
    status: "DRAFT",
    totalCents,
    availableCreditCents,
  });
  expect(response.body).toHaveProperty("creditDecision", creditDecision);
}

async function expectStillDraft(totalCents: number) {
  expect(await savedOrders()).toMatchObject([{ status: "DRAFT", totalCents }]);
}

describe("synchronized credit decision on saved drafts", () => {
  // The ERP is reached through the global fetch; draft operations must not use it.
  beforeEach(() => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("Draft operations must not contact the ERP."),
    );
  });

  afterEach(() => {
    expect(globalThis.fetch).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("allows a draft below the available credit and one saved exactly at it", async () => {
    const { save, read } = await arrangeCreditDraft(1_000, 9);

    expectDraftCredit(await read(), 900, 1_000, { kind: "allowed" });
    expectDraftCredit(await save(10), 1_000, 1_000, { kind: "allowed" });
    await expectStillDraft(1_000);
  });

  it("saves and reopens an above-limit draft, then allows its correction", async () => {
    const { save, read } = await arrangeCreditDraft(1_000, 1);
    const blocked = { kind: "insufficient-credit", excessCents: 200 };

    expectDraftCredit(await save(12), 1_200, 1_000, blocked);
    await expectStillDraft(1_200);
    expectDraftCredit(await read(), 1_200, 1_000, blocked);
    expectDraftCredit(await save(10), 1_000, 1_000, { kind: "allowed" });
    await expectStillDraft(1_000);
  });

  it("reports the excess of an empty draft over a negative available credit", async () => {
    const { customer, read } = await arrangeCreditDraft(0, 0);
    await testDatabase.database.receivable.create({
      data: {
        ...receivableData({ amountCents: 100 }),
        customerId: customer.id,
      },
    });

    expectDraftCredit(await read(), 0, -100, {
      kind: "insufficient-credit",
      excessCents: 100,
    });
    await expectStillDraft(0);
  });

  it.each(["BLOCKED", "INACTIVE", "PROSPECT"] as const)(
    "reports the status of a customer that became %s, even above the limit",
    async (status) => {
      const { customer, save, read } = await arrangeCreditDraft(1_000, 12);
      await testDatabase.database.customer.update({
        where: { id: customer.id },
        data: { status },
      });
      const blocked = { kind: "customer-not-active", customerStatus: status };

      expectDraftCredit(await read(), 1_200, 1_000, blocked);
      expectDraftCredit(await save(13), 1_300, 1_000, blocked);
      await expectStillDraft(1_300);
    },
  );

  it("decides for a manager on an unassigned draft of a customer without a seller", async () => {
    const manager = await createManager();
    const customer = await testDatabase.database.customer.create({
      data: customerData({ sellerId: null, creditLimitCents: 1_000 }),
    });
    const product = await createProduct({ listPriceCents: 100 });
    const draft = await insertUnassignedOrder(
      testDatabase.database,
      customer.id,
    );
    const save = (units: number) =>
      saveItems(manager.authorization, draft.id, {
        items: [{ productId: product.id, quantity: units }],
      });

    const opened = await readDraft(manager.authorization, draft.id);
    expect(opened.body).toMatchObject({ sellerId: null });
    expectDraftCredit(opened, 0, 1_000, { kind: "allowed" });
    const above = await save(12);
    expect(above.body).toMatchObject({ sellerId: null });
    expectDraftCredit(above, 1_200, 1_000, {
      kind: "insufficient-credit",
      excessCents: 200,
    });
    const corrected = await save(10);
    expect(corrected.body).toMatchObject({ sellerId: null });
    expectDraftCredit(corrected, 1_000, 1_000, { kind: "allowed" });
    await expectStillDraft(1_000);
  });

  it("decides for a manager on a seller's draft and keeps its assignment", async () => {
    const manager = await createManager();
    const { seller, customer, readAs, saveAs } = await arrangeCreditDraft(
      1_000,
      12,
    );

    const opened = await readAs(manager.authorization);
    expect(opened.body).toMatchObject({ sellerId: seller.id });
    expectDraftCredit(opened, 1_200, 1_000, {
      kind: "insufficient-credit",
      excessCents: 200,
    });
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { status: "BLOCKED" },
    });
    const saved = await saveAs(manager.authorization, 13);
    expect(saved.body).toMatchObject({ sellerId: seller.id });
    expectDraftCredit(saved, 1_300, 1_000, {
      kind: "customer-not-active",
      customerStatus: "BLOCKED",
    });
    await expectStillDraft(1_300);
  });

  it("decides for the portfolio seller on drafts recorded for no seller or another seller", async () => {
    const { seller, customer } = await arrangeCreditDraft(1_000, 12);
    const otherSeller = await createSeller();
    const drafts = [
      await insertUnassignedOrder(testDatabase.database, customer.id),
      await createSavedDraft(otherSeller.id, customer.id),
    ];
    const product = await createProduct({ listPriceCents: 100 });

    for (const { id } of drafts) {
      const saved = await saveItems(seller.authorization, id, {
        items: [{ productId: product.id, quantity: 12 }],
      });
      for (const response of [
        saved,
        await readDraft(seller.authorization, id),
      ]) {
        expectDraftCredit(response, 1_200, 1_000, {
          kind: "insufficient-credit",
          excessCents: 200,
        });
      }
    }
  });

  it("returns no credit information when access or editability is refused", async () => {
    const { customer, draft, save, read, saveAs, readAs } =
      await arrangeCreditDraft(1_000, 12);
    const otherSeller = await createSeller();
    const manager = await createManager();
    // The customer is outside the other seller's portfolio.
    const refused = [
      { status: 404, response: await readAs(otherSeller.authorization) },
      { status: 404, response: await saveAs(otherSeller.authorization, 1) },
    ];
    await testDatabase.database.order.update({
      where: { id: draft.id },
      data: { status: "SENDING" },
    });
    refused.push(
      { status: 409, response: await read() },
      { status: 409, response: await save(1) },
      { status: 409, response: await readAs(manager.authorization) },
      { status: 409, response: await saveAs(manager.authorization, 1) },
    );
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { sellerId: otherSeller.id },
    });
    refused.push(
      { status: 404, response: await read() },
      { status: 404, response: await save(1) },
    );

    for (const { status, response } of refused) {
      expect(response.status).toBe(status);
      expect(response.type).toBe("application/problem+json");
      expect(response.text).not.toMatch(
        /creditDecision|availableCredit|excess/,
      );
    }
  });
});

// Inlines component references so each operation can be inspected on its own.
describe("credit check of a saved draft", () => {
  let transport: MockInstance<typeof fetch>;

  // Unless a case simulates an answer, any ERP access fails.
  beforeEach(() => {
    transport = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected ERP access."));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function checkCredit(authorization: string, orderId: string, query = {}) {
    return request(app)
      .get(`${ORDERS}/${orderId}/credit-check`)
      .query(query)
      .set("Authorization", authorization);
  }

  function simulateErp(
    code: string,
    {
      customer = {},
      titleAmounts = [],
    }: { customer?: Record<string, unknown>; titleAmounts?: number[] } = {},
  ) {
    const requested: string[] = [];
    transport.mockImplementation((input) => {
      const url = new URL(input);
      requested.push(url.pathname);
      const titles = titleAmounts.map((valorCentavos, index) =>
        erpReceivable(index, code, { valorCentavos }),
      );
      const body =
        url.pathname === `/v1/clientes/${code}`
          ? erpCustomer(1, {
              codigo: code,
              limiteCreditoCentavos: 1_000,
              ...customer,
            })
          : {
              dados: titles,
              pagina: 1,
              tamanho: 50,
              total: titles.length,
              totalPaginas: 1,
            };
      return Promise.resolve(new Response(JSON.stringify(body)));
    });
    return requested;
  }

  async function storedState() {
    return {
      orders: await savedOrders(),
      customers: await testDatabase.database.customer.findMany(),
      receivables: await testDatabase.database.receivable.findMany(),
    };
  }

  function expectCheck(response: request.Response, decision: object) {
    expect(response.status).toBe(200);
    expect(response.body).toEqual(decision);
  }

  const excess = (totalCents: number, availableCreditCents: number) => ({
    kind: "insufficient-credit",
    totalCents,
    availableCreditCents,
    excessCents: totalCents - availableCreditCents,
  });

  it.each([{}, { source: "cache" }])(
    "decides from the synchronized data for the query %o",
    async (query) => {
      const { seller, draft, save } = await arrangeCreditDraft(1_000, 10);

      expectCheck(await checkCredit(seller.authorization, draft.id, query), {
        kind: "allowed",
      });
      await save(12);
      expectCheck(
        await checkCredit(seller.authorization, draft.id, query),
        excess(1_200, 1_000),
      );
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it("allows a total exactly at the current ERP credit", async () => {
    const { seller, customer, draft } = await arrangeCreditDraft(1_000, 7);
    const requested = simulateErp(customer.erpId, { titleAmounts: [300] });

    expectCheck(
      await checkCredit(seller.authorization, draft.id, { source: "erp" }),
      { kind: "allowed" },
    );
    expect(requested).toEqual([
      `/v1/clientes/${customer.erpId}`,
      "/v1/titulos",
    ]);
  });

  it("blocks by the current ERP titles that are not synchronized yet", async () => {
    const { seller, customer, draft, read } = await arrangeCreditDraft(
      1_000,
      10,
    );
    simulateErp(customer.erpId, { titleAmounts: [100, 200] });
    const before = await storedState();

    expectCheck(
      await checkCredit(seller.authorization, draft.id, { source: "erp" }),
      excess(1_000, 700),
    );
    expectDraftCredit(await read(), 1_000, 1_000, { kind: "allowed" });
    expect(await storedState()).toEqual(before);
  });

  it.each([
    ["BLOQUEADO", "BLOCKED"],
    ["INATIVO", "INACTIVE"],
  ])(
    "blocks a customer that became %s only in the ERP",
    async (status, customerStatus) => {
      const { seller, customer, draft } = await arrangeCreditDraft(1_000, 1);
      simulateErp(customer.erpId, { customer: { status } });
      const before = await storedState();

      expectCheck(
        await checkCredit(seller.authorization, draft.id, { source: "erp" }),
        { kind: "customer-not-active", customerStatus },
      );
      expect(await storedState()).toEqual(before);
    },
  );

  it("releases by the current ERP limit although the copy still blocks", async () => {
    const { seller, customer, draft } = await arrangeCreditDraft(1_000, 12);
    simulateErp(customer.erpId, { customer: { limiteCreditoCentavos: 2_000 } });

    expectCheck(
      await checkCredit(seller.authorization, draft.id, { source: "erp" }),
      { kind: "allowed" },
    );
  });

  it.each([
    ["does not find the customer", 404, { title: "Invented failure" }],
    ["answers with an invalid record", 200, {}],
  ])(
    "reports unavailable when the ERP %s, never allowing",
    async (_case, status, body) => {
      const { seller, draft } = await arrangeCreditDraft(1_000, 1);
      transport.mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify(body), { status })),
      );
      const before = await storedState();

      expectCheck(
        await checkCredit(seller.authorization, draft.id, { source: "erp" }),
        { kind: "unavailable" },
      );
      expect(transport).toHaveBeenCalled();
      expect(await storedState()).toEqual(before);
    },
  );

  it("answers a manager on an unassigned draft", async () => {
    const manager = await createManager();
    const customer = await testDatabase.database.customer.create({
      data: customerData({ sellerId: null, creditLimitCents: 1_000 }),
    });
    const draft = await insertUnassignedOrder(
      testDatabase.database,
      customer.id,
    );
    simulateErp(customer.erpId);

    for (const source of ["cache", "erp"]) {
      expectCheck(
        await checkCredit(manager.authorization, draft.id, { source }),
        { kind: "allowed" },
      );
    }
  });

  it("follows the current portfolio and hides other drafts", async () => {
    const { seller, customer, draft } = await arrangeCreditDraft(1_000, 1);
    const next = await createSeller();
    // Positive control: a missing route would also answer 404.
    expectCheck(await checkCredit(seller.authorization, draft.id), {
      kind: "allowed",
    });
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { sellerId: next.id },
    });

    for (const source of ["cache", "erp"]) {
      const denied = await checkCredit(seller.authorization, draft.id, {
        source,
      });
      const missing = await checkCredit(seller.authorization, randomUUID(), {
        source,
      });

      expect(denied.status).toBe(404);
      expect(missing.status).toBe(404);
      expect(publicProblem(denied)).toEqual(publicProblem(missing));
    }
    expectCheck(await checkCredit(next.authorization, draft.id), {
      kind: "allowed",
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses an order that left draft status", async () => {
    const { seller, draft } = await arrangeCreditDraft(1_000, 1);
    await testDatabase.database.order.update({
      where: { id: draft.id },
      data: { status: "SENT_TO_ERP" },
    });

    for (const source of ["cache", "erp"]) {
      const response = await checkCredit(seller.authorization, draft.id, {
        source,
      });

      expect(response.status).toBe(409);
      expect(response.body).toMatchObject({
        type: `${DOMAIN_PROBLEM}order-not-editable`,
      });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses a missing session and other roles", async () => {
    const { draft } = await arrangeCreditDraft(1_000, 1);
    const url = `${ORDERS}/${draft.id}/credit-check?source=erp`;

    expect((await request(app).get(url)).status).toBe(401);
    for (const role of ["FINANCE", "ADMIN"] as const) {
      const user = await createUser(role);
      const response = await request(app)
        .get(url)
        .set("Authorization", user.authorization);

      expect(response.status).toBe(403);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([{ source: "live" }, { source: "" }])(
    "rejects the query %o as invalid",
    async (query) => {
      const { seller, draft } = await arrangeCreditDraft(1_000, 1);
      const response = await checkCredit(seller.authorization, draft.id, query);

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ type: VALIDATION_ERROR });
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it("rejects an identifier that is not a UUID", async () => {
    const seller = await createSeller();
    const response = await checkCredit(seller.authorization, "not-a-uuid");

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ type: VALIDATION_ERROR });
  });

  it("describes the operation, its source, access and answers", () => {
    const document = createOpenApiDocument();
    const operation = document.paths?.["/api/v1/orders/{id}/credit-check"]?.get;

    expect(operation?.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    for (const status of [400, 401, 403, 404, 409, 500]) {
      expect(operation?.responses).toHaveProperty(String(status));
    }
    expect(operation?.parameters).toContainEqual(
      expect.objectContaining({ in: "query", name: "source", required: false }),
    );
    const described = inlineReferences(
      operation,
      document.components?.schemas ?? {},
    ) as DraftOperationDescription & {
      parameters: { name: string; schema: ObjectDescription }[];
    };
    const source = described.parameters.find(({ name }) => name === "source");
    expect(literals(source?.schema)).toEqual(["cache", "erp"]);
    const answer =
      described.responses["200"].content["application/json"].schema;
    const variants = (answer.oneOf ?? answer.anyOf ?? []).map((variant) => ({
      kind: literals(variant.properties?.kind),
      required: [...(variant.required ?? [])].sort(),
    }));
    expect(variants).toHaveLength(4);
    expect(variants).toEqual(
      expect.arrayContaining([
        { kind: ["allowed"], required: ["kind"] },
        {
          kind: ["customer-not-active"],
          required: ["customerStatus", "kind"],
        },
        {
          kind: ["insufficient-credit"],
          required: [
            "availableCreditCents",
            "excessCents",
            "kind",
            "totalCents",
          ],
        },
        { kind: ["unavailable"], required: ["kind"] },
      ]),
    );
  });
});

function inlineReferences(
  value: unknown,
  schemas: Record<string, unknown>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => inlineReferences(entry, schemas));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if ("$ref" in value && typeof value.$ref === "string") {
    const name = value.$ref.replace("#/components/schemas/", "");
    return inlineReferences(schemas[name], schemas);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      inlineReferences(entry, schemas),
    ]),
  );
}

interface SchemaNode {
  type?: string | string[];
  format?: string;
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
}

describe("order building API description", () => {
  const draftFields = [
    "id",
    "customerId",
    "sellerId",
    "status",
    "totalCents",
    "createdAt",
    "updatedAt",
    "customer",
    "erpId",
    "name",
    "availableCreditCents",
    "items",
    "productId",
    "product",
    "description",
    "unit",
    "active",
    "quantity",
    "unitPriceCents",
    "subtotalCents",
  ];

  it.each([
    {
      path: "/api/v1/orders",
      method: "post",
      statuses: [200, 201, 400, 401, 403, 404, 409],
      fields: ["draftId", "customerId", "id"],
    },
    {
      path: "/api/v1/orders",
      method: "get",
      statuses: [200, 400, 401, 403, 404],
      fields: [
        "customerId",
        "status",
        "orders",
        "id",
        "totalCents",
        "updatedAt",
      ],
    },
    {
      path: "/api/v1/orders/{id}",
      method: "get",
      statuses: [200, 401, 403, 404, 409],
      fields: draftFields,
    },
    {
      path: "/api/v1/orders/{id}/items",
      method: "put",
      statuses: [200, 400, 401, 403, 404, 409],
      fields: draftFields,
    },
    {
      path: "/api/v1/products",
      method: "get",
      statuses: [200, 401, 403],
      fields: [
        "q",
        "products",
        "id",
        "erpId",
        "description",
        "unit",
        "listPriceCents",
      ],
    },
  ] as const)(
    "documents $method $path with its access, answers and fields",
    ({ path, method, statuses, fields }) => {
      const document = createOpenApiDocument();
      const operation = document.paths?.[path]?.[method];

      expect(operation).toBeDefined();
      expect(operation?.security).toEqual([
        { bearerAuth: [] },
        { cookieAuth: [] },
      ]);
      for (const status of statuses) {
        expect(operation?.responses).toHaveProperty(String(status));
        if (status >= 400) {
          expect(operation?.responses).toMatchObject({
            [status]: {
              content: {
                "application/problem+json": {
                  schema: { $ref: "#/components/schemas/Problem" },
                },
              },
            },
          });
        }
      }
      const serialized = JSON.stringify(
        inlineReferences(operation, document.components?.schemas ?? {}),
      );
      for (const field of fields) {
        expect(serialized).toContain(`"${field}"`);
      }
      expect(serialized).not.toContain('"sendKey"');
    },
  );

  it.each([
    { path: "/api/v1/orders/{id}", method: "get" },
    { path: "/api/v1/orders/{id}/items", method: "put" },
  ] as const)(
    "documents a UUID or null seller in $method $path",
    ({ path, method }) => {
      const document = createOpenApiDocument();
      const { responses } = inlineReferences(
        document.paths?.[path]?.[method],
        document.components?.schemas ?? {},
      ) as {
        responses: Record<
          "200",
          {
            content: Record<
              "application/json",
              {
                schema: {
                  required: string[];
                  properties: { sellerId: SchemaNode };
                };
              }
            >;
          }
        >;
      };
      const { schema } = responses["200"].content["application/json"];
      const { sellerId } = schema.properties;
      const variants = sellerId.anyOf ?? sellerId.oneOf ?? [sellerId];

      expect(schema.required).toContain("sellerId");
      expect(variants.flatMap((variant) => variant.type).sort()).toEqual([
        "null",
        "string",
      ]);
      expect(variants).toContainEqual(
        expect.objectContaining({ format: "uuid" }),
      );
    },
  );

  it.each([
    { path: "/api/v1/orders/{id}", method: "get" },
    { path: "/api/v1/orders/{id}/items", method: "put" },
  ] as const)(
    "requires the structured credit decision on $method $path",
    ({ path, method }) => {
      const document = createOpenApiDocument();
      const operation = inlineReferences(
        document.paths?.[path]?.[method],
        document.components?.schemas ?? {},
      ) as DraftOperationDescription;
      const draft =
        operation.responses["200"].content["application/json"].schema;

      expect(draft.required).toContain("creditDecision");
      const decision = draft.properties?.creditDecision;
      const variants = (decision?.oneOf ?? decision?.anyOf ?? []).map(
        (variant) => ({
          kind: literals(variant.properties?.kind),
          required: [...(variant.required ?? [])].sort(),
          customerStatus: literals(variant.properties?.customerStatus),
          excessType: variant.properties?.excessCents?.type,
        }),
      );
      expect(variants).toHaveLength(3);
      expect(variants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: ["allowed"], required: ["kind"] }),
          expect.objectContaining({
            kind: ["customer-not-active"],
            required: ["customerStatus", "kind"],
            customerStatus: ["BLOCKED", "INACTIVE", "PROSPECT"],
          }),
          expect.objectContaining({
            kind: ["insufficient-credit"],
            required: ["excessCents", "kind"],
            excessType: "integer",
          }),
        ]),
      );
    },
  );
});

interface ObjectDescription {
  type?: string;
  const?: string;
  enum?: string[];
  required?: string[];
  properties?: Record<string, ObjectDescription>;
  oneOf?: ObjectDescription[];
  anyOf?: ObjectDescription[];
}

interface DraftOperationDescription {
  responses: Record<
    "200",
    { content: Record<"application/json", { schema: ObjectDescription }> }
  >;
}

function literals(description: ObjectDescription | undefined): string[] {
  const values =
    description?.enum ??
    (description?.const === undefined ? [] : [description.const]);
  return [...values].sort();
}

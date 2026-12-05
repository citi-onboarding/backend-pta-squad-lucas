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
  vi,
} from "vitest";

import {
  customerData,
  orderData,
  productData,
  userData,
} from "../../tests/support/data-factories.js";
import { erpReceivable, required } from "../../tests/support/fake-erp.js";
import {
  type Barrier,
  createFakeOrderErp,
  type PostMode,
} from "../../tests/support/fake-order-erp.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { createTestEnvironment } from "../../tests/support/test-environment.js";
import type { ErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createOpenApiDocument } from "../shared/http/openapi.js";
import { createApp } from "./create-app.js";

// Invented data that exists only inside the isolated test database and app. The
// ERP is simulated at `fetch`; the API and PostgreSQL are real.
const ORDERS = "/api/v1/orders";
const DOMAIN_PROBLEM = "urn:distrilux:problem:";
// Longer than the 60-second lease of a sending claim.
const STALE_AFTER_MS = 61_000;
// Longer than the 20-second send budget.
const HELD_WAIT_MS = 25_000;
// Sent only while the API returns no revision yet (Red), so that a case reaches
// the send route. Dedicated tests require the real revision.
const FIXTURE_REVISION = "red-fixture-revision";
// ASSUMPTION: the design requires an append-only history but names no table.
const HISTORY_TABLE = "order_status_history";

// The response contract of "API payloads" in the change design.
interface SendResult {
  status: string;
  orderId: string;
  erpOrderNumber: number | null;
  reviewedTotalCents: number;
  erpTotalCents: number | null;
  erpPriceDiffers: boolean;
  nextAction: string;
  draftRevision: string | null;
  outcome: ({ code: string } & Record<string, unknown>) | null;
  priceChange: {
    confirmationId: string;
    items: {
      productId: string;
      oldUnitPriceCents: number;
      newUnitPriceCents: number;
    }[];
    totalCents: number;
  } | null;
  history: {
    previousStatus: string | null;
    nextStatus: string;
    actorId: string;
    occurredAt: string;
    reason: string | null;
    priceDifference: {
      reviewedTotalCents: number;
      erpTotalCents: number;
      differenceCents: number;
    } | null;
  }[];
}

let testDatabase: TestDatabase;
let app: ReturnType<typeof createApp>;
let erp: ReturnType<typeof createFakeOrderErp>;
// Milliseconds added to the send budget clock; tests spend the budget with it.
let spentBudgetMs: () => number = () => 0;

// A new instance over the same database stands for a restarted process.
function startApp(options: { limitOrderSends?: boolean } = {}) {
  const erpSyncService = {
    startRun: vi.fn(),
    getStatus: vi.fn(),
    listRuns: vi.fn(),
    recoverInterruptedRuns: vi.fn(),
    waitForIdle: vi.fn(),
  } as unknown as ErpSyncService;
  return createApp({
    database: testDatabase.database,
    environment: createTestEnvironment({
      DATABASE_URL: testDatabase.databaseUrl,
    }),
    erpSyncService,
    erpClock: () => performance.now() + spentBudgetMs(),
    ...options,
  });
}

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
  spentBudgetMs = () => 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(erp.fetch);
  app = startApp();
});

afterEach(() => {
  vi.useRealTimers();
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

type Actor = Awaited<ReturnType<typeof createUser>>;

async function createProduct(price = 1_000, active = true) {
  const product = await testDatabase.database.product.create({
    data: productData({ listPriceCents: price, active }),
  });
  erp.state.products.set(product.erpId, { price, active });
  return product;
}

async function createCustomer(sellerId: string | null) {
  const customer = await testDatabase.database.customer.create({
    data: customerData({ sellerId }),
  });
  erp.state.customers.set(customer.erpId, {
    limiteCreditoCentavos: 1_000_000,
  });
  return customer;
}

// Saved state is arranged directly, as an order that predates status history.
async function arrange(
  options: { quantities?: number[]; seller?: boolean } = {},
) {
  const { quantities = [2], seller: assigned = true } = options;
  const seller = await createUser("SELLER");
  const customer = await createCustomer(assigned ? seller.id : null);
  const products = await Promise.all(quantities.map(() => createProduct()));
  const lines = products.map((product, index) => ({
    productId: product.id,
    quantity: quantities[index] ?? 1,
    unitPriceCents: 1_000,
    subtotalCents: (quantities[index] ?? 1) * 1_000,
  }));
  const order = await testDatabase.database.order.create({
    data: {
      ...orderData({
        sendKey: randomUUID(),
        totalCents: lines.reduce((sum, line) => sum + line.subtotalCents, 0),
      }),
      sellerId: assigned ? seller.id : null,
      customerId: customer.id,
      items: { create: lines },
    },
  });
  return { seller, customer, products, order };
}

function readDraft(actor: Actor, orderId: string) {
  return request(app)
    .get(`${ORDERS}/${orderId}`)
    .set("Authorization", actor.authorization);
}

async function revisionOf(actor: Actor, orderId: string): Promise<string> {
  const response = await readDraft(actor, orderId);
  expect(response.status).toBe(200);
  const { draftRevision } = response.body as { draftRevision?: string };
  expect(draftRevision).toEqual(expect.any(String));
  return required(draftRevision);
}

function postSend(
  actor: Actor,
  orderId: string,
  body: object = {},
  target = app,
) {
  return request(target)
    .post(`${ORDERS}/${orderId}/send`)
    .set("Authorization", actor.authorization)
    .send(body);
}

// The revision the API returns, whenever it returns one.
async function reviewedRevision(
  actor: Actor,
  orderId: string,
): Promise<string> {
  const response = await readDraft(actor, orderId);
  expect(response.status).toBe(200);
  const { draftRevision } = response.body as { draftRevision?: string };
  return draftRevision ?? FIXTURE_REVISION;
}

async function send(actor: Actor, orderId: string) {
  const draftRevision = await reviewedRevision(actor, orderId);
  return postSend(actor, orderId, { draftRevision });
}

function readSend(actor: Actor, orderId: string, target = app) {
  return request(target)
    .get(`${ORDERS}/${orderId}/send`)
    .set("Authorization", actor.authorization);
}

function resultOf(response: { body: unknown }): SendResult {
  return response.body as SendResult;
}

// Exact type, and exactly the structured extensions defined for the code.
function expectProblem(
  response: request.Response,
  status: 409 | 429 | 503,
  code: string,
  extensions: Record<string, unknown> = {},
) {
  expect(response.status).toBe(status);
  expect(response.type).toBe("application/problem+json");
  expect(response.body).toEqual({
    type: `${DOMAIN_PROBLEM}${code}`,
    title: expect.any(String) as string,
    status,
    detail: expect.any(String) as string,
    instance: expect.any(String) as string,
    requestId: expect.anything() as unknown,
    ...extensions,
  });
}

// The status read keeps the outcome, also across a restart.
async function expectOutcome(
  actor: Actor,
  orderId: string,
  expected: Partial<SendResult>,
) {
  const response = await readSend(actor, orderId, startApp());
  expect(response.status).toBe(200);
  expect(response.body).toMatchObject(expected);
}

function replaceItems(
  actor: Actor,
  orderId: string,
  items: { productId: string; quantity: number }[],
) {
  return request(app)
    .put(`${ORDERS}/${orderId}/items`)
    .set("Authorization", actor.authorization)
    .send({ items });
}

function storedOrder(orderId: string) {
  return testDatabase.database.order.findUniqueOrThrow({
    where: { id: orderId },
    include: { items: { orderBy: { id: "asc" } } },
  });
}

// Starts a request and waits until it is held at the ERP. A request that ends
// first, or never arrives, releases the barrier and fails the assertion.
async function startHeld(pending: PromiseLike<request.Response>, at: Barrier) {
  const response = Promise.resolve(pending);
  let timer: NodeJS.Timeout | undefined;
  const first = await Promise.race([
    at.reached.then(() => "held-at-erp"),
    response.then((answer) => `answered-${String(answer.status)}`),
    new Promise<string>((resolve) => {
      timer = setTimeout(() => {
        resolve("never-arrived");
      }, HELD_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  if (first !== "held-at-erp") {
    at.release();
  }
  expect(first).toBe("held-at-erp");
  return { response };
}

function passLease() {
  vi.useFakeTimers({
    toFake: ["Date"],
    now: Date.now() + STALE_AFTER_MS,
  });
}

function expectUncertain(response: request.Response) {
  expectProblem(response, 503, "order-send-uncertain");
}

function expectUnavailable(response: request.Response) {
  expectProblem(response, 503, "order-send-unavailable");
}

describe("order send access and contract", () => {
  it("refuses a missing session, other roles and foreign sellers before any ERP call", async () => {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    const foreign = await createUser("SELLER");
    const finance = await createUser("FINANCE");
    const admin = await createUser("ADMIN");
    const url = `${ORDERS}/${order.id}/send`;

    const anonymous = [
      await request(app).post(url).send({ draftRevision }),
      await request(app).get(url),
    ];
    const forbidden = [
      await postSend(finance, order.id, { draftRevision }),
      await readSend(admin, order.id),
    ];
    const hidden = [
      await postSend(foreign, order.id, { draftRevision }),
      await readSend(foreign, order.id),
    ];
    // Positive control: a missing route would also answer 404.
    const control = await readSend(seller, order.id);

    expect(control.status).toBe(200);
    expect(anonymous.map((response) => response.status)).toEqual([401, 401]);
    expect(forbidden.map((response) => response.status)).toEqual([403, 403]);
    expect(hidden.map((response) => response.status)).toEqual([404, 404]);
    const missing = await readSend(foreign, randomUUID());
    for (const response of hidden) {
      expect(response.body).toMatchObject({
        title: (missing.body as { title: string }).title,
        detail: (missing.body as { detail: string }).detail,
      });
    }
    expect(erp.state.calls).toEqual([]);
  });

  it.each([
    ["a malformed identifier", "not-a-uuid", {}],
    ["an unknown field", undefined, { unexpected: true }],
    ["a non-string revision", undefined, { draftRevision: 1 }],
    ["an empty revision", undefined, { draftRevision: "" }],
    [
      "an empty confirmation",
      undefined,
      { draftRevision: FIXTURE_REVISION, priceConfirmationId: "" },
    ],
  ])("answers 400 for %s and keeps the order", async (_name, id, body) => {
    const { seller, order } = await arrange();

    const response = await postSend(seller, id ?? order.id, body);

    expect(response.status).toBe(400);
    expect(await storedOrder(order.id)).toMatchObject({ status: "DRAFT" });
    expect(erp.state.calls).toEqual([]);
  });

  it("changes the draft revision when the saved items change", async () => {
    const { seller, order, products } = await arrange();
    const before = await revisionOf(seller, order.id);

    const saved = await replaceItems(seller, order.id, [
      { productId: required(products[0]).id, quantity: 3 },
    ]);

    expect(saved.status).toBe(200);
    const { draftRevision } = saved.body as { draftRevision: string };
    expect(draftRevision).not.toBe(before);
    expect(await revisionOf(seller, order.id)).toBe(draftRevision);
  });

  it("reads the status of an untouched draft without the ERP", async () => {
    const { seller, order } = await arrange();

    const response = await readSend(seller, order.id);

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      status: "DRAFT",
      orderId: order.id,
      erpOrderNumber: null,
      reviewedTotalCents: 2_000,
      erpTotalCents: null,
      erpPriceDiffers: false,
      nextAction: "none",
      priceChange: null,
      outcome: null,
      history: [],
    });
    expect(resultOf(response).draftRevision).toBe(
      await revisionOf(seller, order.id),
    );
    expect(erp.state.calls).toEqual([]);
  });

  it("refuses a state outside the send flow", async () => {
    const { seller, order } = await arrange();
    await testDatabase.database.order.update({
      where: { id: order.id },
      data: { status: "AWAITING_FINANCE" },
    });

    const response = await postSend(seller, order.id);

    expectProblem(response, 409, "order-not-editable");
    await expectOutcome(seller, order.id, {
      status: "AWAITING_FINANCE",
      draftRevision: null,
      nextAction: "none",
    });
    expect(erp.state.calls).toEqual([]);
  });

  it("follows the current portfolio and records its seller on dispatch", async () => {
    const { seller: previous, customer, order } = await arrange();
    const current = await createUser("SELLER");
    await testDatabase.database.customer.update({
      where: { id: customer.id },
      data: { sellerId: current.id },
    });

    const response = await send(current, order.id);

    expect(response.status).toBe(200);
    expect(await storedOrder(order.id)).toMatchObject({
      sellerId: current.id,
    });
    expect((await readSend(previous, order.id)).status).toBe(404);
    expect((await postSend(previous, order.id)).status).toBe(404);
  });

  it("lets a manager send an order that stays without a seller", async () => {
    const { order } = await arrange({ seller: false });
    const manager = await createUser("MANAGER");

    const response = await send(manager, order.id);

    expect(response.status).toBe(200);
    expect(resultOf(response).status).toBe("SENT_TO_ERP");
    expect(await storedOrder(order.id)).toMatchObject({ sellerId: null });
  });

  it("publishes both operations with authentication and typed responses", () => {
    const document = createOpenApiDocument();
    const path = document.paths?.["/api/v1/orders/{id}/send"];

    expect(path?.post?.security).toBeDefined();
    expect(path?.get?.security).toBeDefined();
    expect(Object.keys(path?.post?.responses ?? {})).toEqual(
      expect.arrayContaining([
        "200",
        "400",
        "401",
        "403",
        "404",
        "409",
        "429",
        "503",
      ]),
    );
    expect(Object.keys(path?.get?.responses ?? {})).toEqual(
      expect.arrayContaining(["200", "400", "401", "403", "404"]),
    );
    const published = JSON.stringify(path);
    expect(published).toContain("priceConfirmationId");
    expect(published).toContain("draftRevision");
    const whole = JSON.stringify(document);
    for (const term of [
      "nextAction",
      "retry-send",
      "reconcile",
      "outcome",
      "priceChange",
      "creditDecision",
      "violations",
      "order-draft-changed",
      "order-not-editable",
      "order-price-changed",
      "order-credit-blocked",
      "order-items-invalid",
      "order-send-unavailable",
      "order-send-uncertain",
      "order-send-rate-limited",
    ]) {
      expect(whole).toContain(term);
    }
    // The refusal and its structured reasons belong to both operations.
    for (const operation of [path?.post, path?.get]) {
      const published = JSON.stringify(operation);
      expect(published).toContain("order-erp-refused");
      expect(published).toContain("reasons");
      for (const code of [
        "customer",
        "product",
        "quantity",
        "items",
        "other",
      ]) {
        expect(published).toContain(`"${code}"`);
      }
    }
  });
});

describe("order send rate limit", () => {
  const SEND_LIMIT = 10;

  // A second draft of the same seller, so the refused request would reach the
  // ERP if the limit did not stop it.
  async function anotherDraft(seller: Actor) {
    const customer = await createCustomer(seller.id);
    const product = await createProduct();
    return testDatabase.database.order.create({
      data: {
        ...orderData({ sendKey: randomUUID(), totalCents: 1_000 }),
        sellerId: seller.id,
        customerId: customer.id,
        items: {
          create: [
            {
              productId: product.id,
              quantity: 1,
              unitPriceCents: 1_000,
              subtotalCents: 1_000,
            },
          ],
        },
      },
    });
  }

  async function reachLimit(limited: ReturnType<typeof createApp>) {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    for (let sent = 0; sent < SEND_LIMIT; sent += 1) {
      const response = await postSend(
        seller,
        order.id,
        sent === 0 ? { draftRevision } : {},
        limited,
      );
      expect(response.status).toBe(200);
    }
    return { seller, order };
  }

  it("refuses a send over the limit without contacting the ERP or changing the order", async () => {
    const limited = startApp({ limitOrderSends: true });
    const { seller } = await reachLimit(limited);
    const draft = await anotherDraft(seller);
    const draftRevision = await reviewedRevision(seller, draft.id);
    const before = await readSend(seller, draft.id, limited);
    const calls = erp.state.calls.length;

    const refused = await postSend(
      seller,
      draft.id,
      { draftRevision },
      limited,
    );

    expectProblem(refused, 429, "order-send-rate-limited");
    expect(refused.headers["retry-after"]).toMatch(/^\d+$/);
    expect(erp.state.calls).toHaveLength(calls);
    expect((await storedOrder(draft.id)).status).toBe("DRAFT");
    const after = await readSend(seller, draft.id, limited);
    expect(after.body).toEqual(before.body);
  });

  it("keeps status reads and other sellers available", async () => {
    const limited = startApp({ limitOrderSends: true });
    const { seller, order } = await reachLimit(limited);
    const other = await arrange();
    const otherRevision = await reviewedRevision(other.seller, other.order.id);

    const read = await readSend(seller, order.id, limited);
    const otherSend = await postSend(
      other.seller,
      other.order.id,
      { draftRevision: otherRevision },
      limited,
    );

    expect(read.status).toBe(200);
    expect(otherSend.status).toBe(200);
    expect(resultOf(otherSend)).toMatchObject({ status: "SENT_TO_ERP" });
  });
});

describe("order send preflight", () => {
  it("accepts the limit of 50 items", async () => {
    const { seller, order } = await arrange({
      quantities: [99, ...Array.from({ length: 49 }, () => 1)],
    });

    const response = await send(seller, order.id);

    expect(response.status).toBe(200);
    expect(erp.state.posts).toHaveLength(1);
    expect(erp.state.posts[0]?.body.itens).toHaveLength(50);
  });

  it("accepts the quantity 9999", async () => {
    const { seller, order, customer } = await arrange({ quantities: [9_999] });
    erp.state.customers.set(customer.erpId, {
      limiteCreditoCentavos: 9_999_000,
    });

    const response = await send(seller, order.id);

    expect(response.status).toBe(200);
    expect(erp.state.posts[0]?.body.itens[0]?.quantidade).toBe(9_999);
  });

  it.each([
    ["an empty draft", [], undefined, "empty", false],
    ["a quantity of 10000", [10_000], undefined, "quantity-out-of-range", true],
    [
      "51 items",
      Array.from({ length: 51 }, () => 1),
      undefined,
      "too-many-items",
      false,
    ],
    ["an inactive ERP product", [2], "inactive", "product-unavailable", true],
    ["a product missing in ERP", [2], "missing", "product-unavailable", true],
  ] as const)(
    "refuses %s with a structured conflict",
    async (_name, quantities, productState, code, namesProduct) => {
      const { seller, order, products } = await arrange({
        quantities: [...quantities],
      });
      const erpCode = products[0]?.erpId ?? "";
      if (productState === "inactive") {
        erp.state.products.set(erpCode, { price: 1_000, active: false });
      } else if (productState === "missing") {
        erp.state.products.delete(erpCode);
      }
      const violations = [
        { code, productId: namesProduct ? required(products[0]).id : null },
      ];

      const response = await send(seller, order.id);

      expectProblem(response, 409, "order-items-invalid", { violations });
      await expectOutcome(seller, order.id, {
        status: "DRAFT",
        outcome: { code: "order-items-invalid", violations },
      });
      expect(erp.state.posts).toHaveLength(0);
    },
  );

  // Two lines change by opposite amounts, so the total stays at 4000.
  async function arrangeOffsettingChange() {
    const arranged = await arrange({ quantities: [2, 2] });
    const [first, second] = arranged.products;
    erp.state.products.set(required(first).erpId, {
      price: 1_100,
      active: true,
    });
    erp.state.products.set(required(second).erpId, {
      price: 900,
      active: true,
    });
    const response = await send(arranged.seller, arranged.order.id);
    expect(response.status).toBe(409);
    const status = resultOf(await readSend(arranged.seller, arranged.order.id));
    expect(status.priceChange).not.toBeNull();
    return { ...arranged, response, priceChange: required(status.priceChange) };
  }

  async function confirm(
    actor: Actor,
    orderId: string,
    confirmationId: string,
  ) {
    return postSend(actor, orderId, {
      draftRevision: await reviewedRevision(actor, orderId),
      priceConfirmationId: confirmationId,
    });
  }

  it("asks to confirm offsetting line changes and saves the new prices", async () => {
    const { seller, order, products, priceChange, response } =
      await arrangeOffsettingChange();

    expectProblem(response, 409, "order-price-changed", { priceChange });
    await expectOutcome(seller, order.id, {
      status: "DRAFT",
      priceChange,
      outcome: { code: "order-price-changed", priceChange },
    });
    expect(priceChange.totalCents).toBe(4_000);
    expect(priceChange.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          productId: required(products[0]).id,
          oldUnitPriceCents: 1_000,
          newUnitPriceCents: 1_100,
        }),
        expect.objectContaining({
          productId: required(products[1]).id,
          oldUnitPriceCents: 1_000,
          newUnitPriceCents: 900,
        }),
      ]),
    );
    const saved = await storedOrder(order.id);
    expect(saved).toMatchObject({ status: "DRAFT", totalCents: 4_000 });
    expect(saved.items.map((item) => item.unitPriceCents).sort()).toEqual(
      [1_100, 900].sort(),
    );
    expect(erp.state.posts).toHaveLength(0);
  });

  it("keeps the review pending after a reload and an unconfirmed attempt", async () => {
    const { seller, order, priceChange } = await arrangeOffsettingChange();
    app = startApp();

    const again = await send(seller, order.id);

    expectProblem(again, 409, "order-price-changed", { priceChange });
    expect(resultOf(await readSend(seller, order.id)).priceChange).toEqual(
      priceChange,
    );
    expect(erp.state.posts).toHaveLength(0);
  });

  it("sends once after the current confirmation is accepted", async () => {
    const { seller, order, priceChange } = await arrangeOffsettingChange();

    const response = await confirm(
      seller,
      order.id,
      priceChange.confirmationId,
    );

    expect(response.status).toBe(200);
    expect(resultOf(response)).toMatchObject({
      status: "SENT_TO_ERP",
      priceChange: null,
    });
    expect(erp.state.posts).toHaveLength(1);
  });

  it("invalidates the confirmation after an edit and keeps the review", async () => {
    const { seller, order, products, priceChange } =
      await arrangeOffsettingChange();
    const edited = await replaceItems(seller, order.id, [
      { productId: required(products[0]).id, quantity: 5 },
    ]);
    expect(edited.status).toBe(200);
    const afterEdit = resultOf(await readSend(seller, order.id));
    expect(afterEdit.outcome).toBeNull();

    const response = await confirm(
      seller,
      order.id,
      priceChange.confirmationId,
    );

    const current = resultOf(await readSend(seller, order.id)).priceChange;
    expectProblem(response, 409, "order-price-changed", {
      priceChange: current,
    });
    expect(current?.confirmationId).not.toBe(priceChange.confirmationId);
    expect(current?.totalCents).toBe(5_500);
    expect(current?.items).toHaveLength(1);
    expect(erp.state.posts).toHaveLength(0);
  });

  it("replaces the review when the ERP prices change again", async () => {
    const { seller, order, products, priceChange } =
      await arrangeOffsettingChange();
    erp.state.products.set(required(products[0]).erpId, {
      price: 1_200,
      active: true,
    });

    const response = await confirm(
      seller,
      order.id,
      priceChange.confirmationId,
    );

    const current = resultOf(await readSend(seller, order.id)).priceChange;
    expectProblem(response, 409, "order-price-changed", {
      priceChange: current,
    });
    expect(current?.confirmationId).not.toBe(priceChange.confirmationId);
    expect(current?.totalCents).toBe(4_200);
    expect(erp.state.posts).toHaveLength(0);
  });

  it("refuses an obsolete revision", async () => {
    const { seller, order, products } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    await replaceItems(seller, order.id, [
      { productId: required(products[0]).id, quantity: 7 },
    ]);

    const response = await postSend(seller, order.id, { draftRevision });

    expectProblem(response, 409, "order-draft-changed");
    expect(erp.state.posts).toHaveLength(0);
  });

  it.each([
    [
      "an inactive ERP customer",
      { status: "INATIVO" },
      0,
      { kind: "customer-not-active", customerStatus: "INACTIVE" },
    ],
    [
      "a total above the current available credit",
      {},
      998_001,
      {
        kind: "insufficient-credit",
        excessCents: 1,
        totalCents: 2_000,
        availableCreditCents: 1_999,
      },
    ],
  ])("blocks %s", async (_name, overrides, openCents, creditDecision) => {
    const { seller, order, customer } = await arrange();
    erp.state.customers.set(customer.erpId, {
      limiteCreditoCentavos: 1_000_000,
      ...overrides,
    });
    if (openCents) {
      erp.state.receivables = [
        erpReceivable(1, customer.erpId, { valorCentavos: openCents }),
      ];
    }

    const response = await send(seller, order.id);

    expectProblem(response, 409, "order-credit-blocked", { creditDecision });
    await expectOutcome(seller, order.id, {
      status: "DRAFT",
      outcome: { code: "order-credit-blocked", creditDecision },
    });
    expect(erp.state.posts).toHaveLength(0);
  });

  it("submits at the exact credit limit with the order identity", async () => {
    const { seller, order, customer, products } = await arrange();
    erp.state.customers.set(customer.erpId, { limiteCreditoCentavos: 2_000 });

    const response = await send(seller, order.id);

    expect(response.status).toBe(200);
    expect(resultOf(response)).toMatchObject({
      status: "SENT_TO_ERP",
      orderId: order.id,
      erpOrderNumber: 70_001,
      reviewedTotalCents: 2_000,
      erpPriceDiffers: false,
      nextAction: "none",
    });
    expect(erp.state.posts).toMatchObject([
      {
        idempotencyKey: order.id,
        body: {
          cliente: customer.erpId,
          referenciaPortal: order.id,
          itens: [{ produto: required(products[0]).erpId, quantidade: 2 }],
        },
      },
    ]);
    expect(response.text).not.toContain(order.sendKey);
    const erpCalls = erp.state.calls.length;
    await expectOutcome(seller, order.id, {
      status: "SENT_TO_ERP",
      draftRevision: null,
      erpOrderNumber: 70_001,
      erpTotalCents: resultOf(response).erpTotalCents,
      outcome: null,
      history: resultOf(response).history,
    });
    expect(erp.state.calls).toHaveLength(erpCalls);
  });

  it.each(["product", "customer", "invalid-receivables"] as const)(
    "records a retryable failure when the %s check cannot complete",
    async (stage) => {
      const { seller, order, customer } = await arrange();
      if (stage === "invalid-receivables") {
        erp.state.receivables = [
          erpReceivable(1, customer.erpId, { status: "INVENTED" }),
        ];
      } else {
        erp.state.unavailable.add(stage);
      }
      const startedAt = Date.now();

      const response = await send(seller, order.id);

      expectUnavailable(response);
      expect(Date.now() - startedAt).toBeLessThan(20_000);
      await expectOutcome(seller, order.id, {
        status: "SEND_ERROR",
        nextAction: "retry-send",
        draftRevision: null,
        outcome: { code: "order-send-unavailable" },
      });
      expect(erp.state.posts).toHaveLength(0);

      erp.state.unavailable.clear();
      erp.state.receivables = [];
      const before = erp.state.calls.length;
      const retry = await postSend(seller, order.id, {}, startApp());

      expect(retry.status).toBe(200);
      const paths = erp.state.calls
        .slice(before)
        .map((call) => `${call.method} ${call.path}`);
      const postAt = paths.indexOf("POST /v1/pedidos");
      for (const read of ["/v1/produtos", "/v1/clientes", "/v1/titulos"]) {
        const readAt = paths.findIndex((path) => path.includes(read));
        expect(readAt).toBeGreaterThanOrEqual(0);
        expect(readAt).toBeLessThan(postAt);
      }
      expect(erp.state.posts).toHaveLength(1);
      expect(erp.state.posts[0]?.idempotencyKey).toBe(order.id);
      expect(erp.state.posts[0]?.body.referenciaPortal).toBe(order.id);
    },
  );

  it("asks for a new review when prices changed before the retry", async () => {
    const { seller, order, products } = await arrange();
    erp.state.unavailable.add("customer");
    expectUnavailable(await send(seller, order.id));
    erp.state.unavailable.clear();
    erp.state.products.set(required(products[0]).erpId, {
      price: 1_100,
      active: true,
    });

    const retry = await postSend(seller, order.id);

    const status = resultOf(await readSend(seller, order.id));
    expectProblem(retry, 409, "order-price-changed", {
      priceChange: status.priceChange,
    });
    expect(status).toMatchObject({
      status: "DRAFT",
      priceChange: { totalCents: 2_200 },
    });
    expect(erp.state.posts).toHaveLength(0);
  });

  it("does not post when the portfolio moves during verification", async () => {
    const { seller, customer, order } = await arrange();
    const next = await createUser("SELLER");
    const draftRevision = await reviewedRevision(seller, order.id);
    const barrier = erp.hold("product");
    const first = await startHeld(
      postSend(seller, order.id, { draftRevision }),
      barrier,
    );

    try {
      await testDatabase.database.customer.update({
        where: { id: customer.id },
        data: { sellerId: next.id },
      });
    } finally {
      barrier.release();
    }

    expect((await first.response).status).toBe(404);
    expect(erp.state.posts).toHaveLength(0);
  });

  it("bounds a verification that never answers to the send budget", async () => {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    const barrier = erp.hold("product", { everyCall: true });
    const startedAt = Date.now();

    try {
      const response = await postSend(seller, order.id, { draftRevision });

      expectUnavailable(response);
      expect(Date.now() - startedAt).toBeLessThan(21_000);
      expect(erp.state.posts).toHaveLength(0);
    } finally {
      barrier.release();
    }
  });
});

describe("order send concurrency", () => {
  it("posts once for sends started together and again after acceptance", async () => {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);

    const together = await Promise.all(
      Array.from({ length: 5 }, () =>
        postSend(seller, order.id, { draftRevision }),
      ),
    );
    const repeated = await postSend(seller, order.id);

    expect(together.map((response) => response.status)).toEqual(
      Array.from({ length: 5 }, () => 200),
    );
    expect(repeated.status).toBe(200);
    expect(resultOf(repeated).erpOrderNumber).toBe(70_001);
    expect(erp.state.posts).toHaveLength(1);
  });

  it("reports progress to overlapping sends while the POST is held", async () => {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    const barrier = erp.hold("post");
    const first = await startHeld(
      postSend(seller, order.id, { draftRevision }),
      barrier,
    );

    try {
      await expectOutcome(seller, order.id, {
        status: "SENDING",
        draftRevision: null,
        nextAction: "wait",
      });
      const overlapping = await Promise.all([
        postSend(seller, order.id),
        postSend(seller, order.id),
      ]);

      for (const response of overlapping) {
        expect(response.status).toBe(200);
        expect(resultOf(response)).toMatchObject({
          status: "SENDING",
          nextAction: "wait",
        });
      }
    } finally {
      barrier.release();
      await first.response;
    }
    expect((await first.response).status).toBe(200);
    expect(erp.state.posts).toHaveLength(1);
  });

  it("rejects an item save after the send claimed the draft", async () => {
    const { seller, order, products } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    const barrier = erp.hold("product");
    const first = await startHeld(
      postSend(seller, order.id, { draftRevision }),
      barrier,
    );

    try {
      const save = await replaceItems(seller, order.id, [
        { productId: required(products[0]).id, quantity: 8 },
      ]);

      expect(save.status).toBe(409);
    } finally {
      barrier.release();
      await first.response;
    }
    expect((await first.response).status).toBe(200);
    expect(erp.state.posts[0]?.body.itens[0]?.quantidade).toBe(2);
  });

  it("never sends items that differ from the reviewed ones when a save races", async () => {
    const { seller, order, products } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);

    const [sent, saved] = await Promise.all([
      postSend(seller, order.id, { draftRevision }),
      replaceItems(seller, order.id, [
        { productId: required(products[0]).id, quantity: 8 },
      ]),
    ]);

    // Exactly one of the two wins the order.
    expect([
      [200, 409],
      [409, 200],
    ]).toContainEqual([sent.status, saved.status]);
    expect(erp.state.posts).toHaveLength(sent.status === 200 ? 1 : 0);
    expect(erp.state.posts[0]?.body.itens[0]?.quantidade ?? 2).toBe(2);
  });
});

describe("order send recovery", () => {
  let arrangedPosts = 0;

  // Leaves an order whose POST may have reached the ERP.
  async function arrangeUncertain(mode: PostMode = "lost-response") {
    const arranged = await arrange();
    erp.state.postMode = mode;
    const response = await send(arranged.seller, arranged.order.id);
    expectUncertain(response);
    // A lost response is retried, other answers are final.
    arrangedPosts = erp.state.posts.length;
    expect(arrangedPosts).toBe(mode === "lost-response" ? 3 : 1);
    erp.state.postMode = "accept";
    return arranged;
  }

  async function expectStillUncertain(actor: Actor, orderId: string) {
    const stored = await storedOrder(orderId);
    expect(stored).toMatchObject({
      status: "SEND_ERROR",
      erpOrderNumber: null,
    });
    await expectOutcome(actor, orderId, {
      status: "SEND_ERROR",
      draftRevision: null,
      nextAction: "reconcile",
      outcome: { code: "order-send-uncertain" },
    });
    expect(erp.state.posts).toHaveLength(arrangedPosts);
    expect(erp.state.posts[0]?.idempotencyKey).toBe(orderId);
    expect(erp.state.posts[0]?.body.referenciaPortal).toBe(orderId);
  }

  it("recovers a lost acceptance by lookup after a restart", async () => {
    const { seller, order } = await arrangeUncertain();
    app = startApp();

    const response = await postSend(seller, order.id);

    expect(response.status).toBe(200);
    expect(resultOf(response)).toMatchObject({
      status: "SENT_TO_ERP",
      erpOrderNumber: 70_001,
      draftRevision: null,
      nextAction: "none",
      outcome: null,
    });
    expect(erp.state.posts).toHaveLength(arrangedPosts);
    expect((await storedOrder(order.id)).sendKey).toBe(order.sendKey);
  });

  it("recovers by lookup when committing the acceptance failed", async () => {
    const { seller, order } = await arrange();
    await testDatabase.database.$executeRawUnsafe(
      `CREATE FUNCTION refuse_acceptance() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE EXCEPTION 'invented commit failure'; END $$`,
    );
    await testDatabase.database.$executeRawUnsafe(
      `CREATE TRIGGER refuse_acceptance BEFORE UPDATE ON orders FOR EACH ROW
       WHEN (NEW.status = 'SENT_TO_ERP') EXECUTE FUNCTION refuse_acceptance()`,
    );

    try {
      const response = await send(seller, order.id);

      expect([500, 503]).toContain(response.status);
      expect(response.text).not.toContain("invented commit failure");
      expect(erp.state.posts).toHaveLength(1);
    } finally {
      await testDatabase.database.$executeRawUnsafe(
        "DROP FUNCTION refuse_acceptance() CASCADE",
      );
    }
    passLease();
    const recovery = await postSend(seller, order.id, {}, startApp());

    expect(recovery.status).toBe(200);
    expect(resultOf(recovery).erpOrderNumber).toBe(70_001);
    expect(erp.state.posts).toHaveLength(1);
    expect((await storedOrder(order.id)).sendKey).toBe(order.sendKey);
  });

  it("finds the match beyond the first listing page", async () => {
    const { seller, order } = await arrangeUncertain();
    const match = required(erp.state.orders.pop());
    for (let index = 0; index < 60; index += 1) {
      erp.state.orders.push({
        ...match,
        numero: 60_000 + index,
        referenciaPortal: randomUUID(),
      });
    }
    erp.state.orders.push(match);

    const response = await postSend(seller, order.id);

    expect(response.status).toBe(200);
    expect(resultOf(response).erpOrderNumber).toBe(match.numero);
    expect(erp.state.posts).toHaveLength(arrangedPosts);
  });

  // The ERP guarantees no listing order: numbers and dates do not follow it.
  it.each([0, 60, 120])(
    "finds the match at position %i of an unordered listing",
    async (position) => {
      const { seller, order } = await arrangeUncertain();
      const match = required(erp.state.orders.pop());
      for (let index = 0; index < 120; index += 1) {
        const shuffled = (index * 37) % 120;
        erp.state.orders.push({
          ...match,
          numero: 60_000 + shuffled * 200,
          referenciaPortal: randomUUID(),
          criadoEm: `2026-11-${String((shuffled % 28) + 1).padStart(2, "0")}T10:00:00-03:00`,
        });
      }
      erp.state.orders.splice(position, 0, match);

      const response = await postSend(seller, order.id);

      expect(response.status).toBe(200);
      expect(resultOf(response).erpOrderNumber).toBe(match.numero);
      expect(erp.state.posts).toHaveLength(arrangedPosts);
    },
  );

  it("keeps the order uncertain when the ERP answers 202 with a matching body", async () => {
    const { seller, order } = await arrange();
    // The ERP registers the order and answers with an undocumented success.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const response = await erp.fetch(input, init);
      return init?.method === "POST"
        ? new Response(await response.text(), {
            status: 202,
            headers: response.headers,
          })
        : response;
    });

    const response = await send(seller, order.id);

    expectUncertain(response);
    const stored = await storedOrder(order.id);
    expect(stored).toMatchObject({
      status: "SEND_ERROR",
      erpOrderNumber: null,
    });
    expect(stored.dispatchedAt).toBeInstanceOf(Date);
    await expectOutcome(seller, order.id, {
      status: "SEND_ERROR",
      nextAction: "reconcile",
      outcome: { code: "order-send-uncertain" },
    });
    expect(erp.state.posts).toHaveLength(1);
  });

  it.each(["server-error", "malformed-success"] as const)(
    "treats %s as uncertain, consults first and then resends with the same key",
    async (mode) => {
      const { seller, order } = await arrangeUncertain(mode);
      await expectOutcome(seller, order.id, {
        status: "SEND_ERROR",
        nextAction: "reconcile",
        outcome: { code: "order-send-uncertain" },
      });
      const before = listingCalls();

      const retry = await postSend(seller, order.id);

      expect(listingCalls()).toBeGreaterThan(before);
      expect(retry.status).toBe(200);
      expect(resultOf(retry).status).toBe("SENT_TO_ERP");
      expect(erp.state.posts).toHaveLength(2);
      expectOneErpOrderWithTheSameKey(order.id);
    },
  );

  it.each([
    ["an unavailable listing", "unavailable"],
    ["two matches", "duplicate"],
    ["another customer", "customer"],
    ["other quantities", "quantity"],
    ["an invalid entry", "invalid"],
    ["an incomplete listing", "incomplete"],
  ])("stays recoverable with %s", async (_name, listing) => {
    const { seller, order } = await arrangeUncertain();
    const match = required(erp.state.orders[0]);
    if (listing === "unavailable") {
      erp.state.unavailable.add("listing");
    } else if (listing === "none") {
      erp.state.orders = [];
    } else if (listing === "duplicate") {
      erp.state.orders.push({ ...match, numero: match.numero + 1 });
    } else if (listing === "customer") {
      match.cliente = "C-OTHER";
    } else if (listing === "quantity") {
      required(match.itens[0]).quantidade += 1;
    } else if (listing === "incomplete") {
      erp.state.incompleteListing = true;
    } else {
      Object.assign(match, { numero: "invalid" });
    }

    const response = await postSend(seller, order.id);

    expectUncertain(response);
    await expectStillUncertain(seller, order.id);
  });

  it.each([
    ["a different total", 50, [0, 0], 4_050],
    ["offsetting line prices", 0, [100, -100], 4_000],
  ] as const)(
    "keeps the reviewed prices on %s",
    async (_name, totalOffset, lineOffsets, erpTotal) => {
      const { seller, order, products } = await arrange({
        quantities: [2, 2],
      });
      erp.state.totalOffsetCents = totalOffset;
      products.forEach((product, index) => {
        erp.state.lineOffsetCents.set(product.erpId, lineOffsets[index] ?? 0);
      });

      const response = await send(seller, order.id);

      expect(response.status).toBe(200);
      expect(resultOf(response)).toMatchObject({
        status: "SENT_TO_ERP",
        reviewedTotalCents: 4_000,
        erpTotalCents: erpTotal,
        erpPriceDiffers: true,
      });
      const saved = await storedOrder(order.id);
      expect(saved.totalCents).toBe(4_000);
      expect(saved.items.map((item) => item.unitPriceCents)).toEqual([
        1_000, 1_000,
      ]);
    },
  );

  it("repeats preflight after a claim abandoned before dispatch and fences the old owner", async () => {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    const barrier = erp.hold("product");
    const abandoned = await startHeld(
      postSend(seller, order.id, { draftRevision }),
      barrier,
    );
    const restarted = startApp();

    try {
      passLease();
      const status = await readSend(seller, order.id, restarted);
      const recoveries = await Promise.all([
        postSend(seller, order.id, {}, restarted),
        postSend(seller, order.id, {}, restarted),
      ]);

      expect(resultOf(status).nextAction).toBe("retry-send");
      expect(recoveries.map((response) => response.status)).toEqual([200, 200]);
    } finally {
      barrier.release();
      await abandoned.response;
    }

    expect(erp.state.posts).toHaveLength(1);
    expect(erp.state.posts[0]?.idempotencyKey).toBe(order.id);
    expect(erp.state.posts[0]?.body.referenciaPortal).toBe(order.id);
    expect(await storedOrder(order.id)).toMatchObject({
      status: "SENT_TO_ERP",
      erpOrderNumber: 70_001,
    });
  });

  it("consults before any new POST after a stale claim that may have posted", async () => {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    const barrier = erp.hold("post");
    const abandoned = await startHeld(
      postSend(seller, order.id, { draftRevision }),
      barrier,
    );
    const restarted = startApp();

    try {
      passLease();
      const status = await readSend(seller, order.id, restarted);
      const recoveries = await Promise.all([
        postSend(seller, order.id, {}, restarted),
        postSend(seller, order.id, {}, restarted),
      ]);

      expect(resultOf(status).nextAction).toBe("reconcile");
      // Nothing is listed yet: one request consults, the other may see its claim.
      for (const response of recoveries) {
        if (response.status !== 200) {
          expectUncertain(response);
        }
      }
      // A recovery may resend once the consultation is empty, always with the key.
      for (const post of erp.state.posts) {
        expect(post.idempotencyKey).toBe(order.id);
      }
      expect((await storedOrder(order.id)).sendKey).toBe(order.sendKey);
    } finally {
      barrier.release();
      await abandoned.response;
    }
    const final = await postSend(seller, order.id, {}, restarted);

    expect(final.status).toBe(200);
    expect(resultOf(final).erpOrderNumber).toBe(70_001);
    expect(
      resultOf(final).history.filter(
        (entry) => entry.nextStatus === "SENT_TO_ERP",
      ),
    ).toHaveLength(1);
    expectOneErpOrderWithTheSameKey(order.id);
  });
});

// A resend after an empty consultation reuses the key, so the ERP holds one order.
function expectOneErpOrderWithTheSameKey(orderId: string) {
  expect(erp.state.orders).toHaveLength(1);
  for (const post of erp.state.posts) {
    expect(post.idempotencyKey).toBe(orderId);
    expect(post.body.referenciaPortal).toBe(orderId);
  }
}

function listingCalls() {
  return erp.state.calls.filter(
    (call) => call.method === "GET" && call.path === "/v1/pedidos",
  ).length;
}

// Moves the send budget forward without waiting for it.
function exhaustBudget() {
  spentBudgetMs = () => 16_000;
}

function expectDraftRefusal(
  response: request.Response,
  reasons: { code: string; productId: string | null }[],
) {
  expectProblem(response, 409, "order-erp-refused", { reasons });
}

function productIdsInPostedOrder(
  products: { id: string; erpId: string }[],
  post = 0,
) {
  return (erp.state.posts[post]?.body.itens ?? []).map(
    (line) => required(products.find((p) => p.erpId === line.produto)).id,
  );
}

describe("order ERP outcomes", () => {
  describe("POST retries", () => {
    it.each(["unavailable-503", "rate-limited-429", "network-error"] as const)(
      "repeats the POST after %s with the same key and body and creates one ERP order",
      async (mode) => {
        const { seller, order } = await arrange();
        erp.state.postScript = [mode];

        const response = await send(seller, order.id);

        expect(response.status).toBe(200);
        expect(resultOf(response)).toMatchObject({
          status: "SENT_TO_ERP",
          erpOrderNumber: 70_001,
          nextAction: "none",
        });
        expect(erp.state.posts).toHaveLength(2);
        expect(erp.state.posts[1]).toEqual(erp.state.posts[0]);
        expectOneErpOrderWithTheSameKey(order.id);
      },
    );

    it("makes no more than 3 attempts and stays uncertain after ambiguous failures", async () => {
      const { seller, order } = await arrange();
      erp.state.postMode = "network-error";

      const response = await send(seller, order.id);

      expectUncertain(response);
      expect(erp.state.posts).toHaveLength(3);
      await expectOutcome(seller, order.id, {
        status: "SEND_ERROR",
        nextAction: "reconcile",
        outcome: { code: "order-send-uncertain" },
      });
    });

    it("keeps the outcome uncertain when a 503 follows an ambiguous attempt", async () => {
      const { seller, order } = await arrange();
      erp.state.postScript = ["unavailable-503", "network-error"];
      erp.state.postMode = "unavailable-503";

      const response = await send(seller, order.id);

      expectUncertain(response);
      expect(erp.state.posts).toHaveLength(3);
      await expectOutcome(seller, order.id, { nextAction: "reconcile" });
    });

    it.each(["unavailable-503", "rate-limited-429"] as const)(
      "reports a persistent %s as not created and clears the dispatch marker",
      async (mode) => {
        const { seller, order } = await arrange();
        erp.state.postMode = mode;

        const response = await send(seller, order.id);

        expectUnavailable(response);
        expect(erp.state.posts).toHaveLength(3);
        await expectOutcome(seller, order.id, {
          status: "SEND_ERROR",
          draftRevision: null,
          nextAction: "retry-send",
          outcome: { code: "order-send-unavailable" },
        });
        erp.state.postMode = "accept";
        const before = listingCalls();

        const retry = await postSend(seller, order.id, {}, startApp());

        expect(retry.status).toBe(200);
        expect(listingCalls()).toBe(before);
        expectOneErpOrderWithTheSameKey(order.id);
      },
    );

    it("starts no further attempt once the budget no longer allows a POST", async () => {
      const { seller, order } = await arrange();
      erp.state.postMode = "unavailable-503";
      spentBudgetMs = () => (erp.state.posts.length >= 1 ? 16_000 : 0);

      const response = await send(seller, order.id);

      expectUnavailable(response);
      expect(erp.state.posts).toHaveLength(1);
    });

    it.each(["bad-request-400", "unauthorized-401"] as const)(
      "reports a %s as not created without retrying",
      async (mode) => {
        const { seller, order } = await arrange();
        erp.state.postMode = mode;

        const response = await send(seller, order.id);

        expectUnavailable(response);
        expect(erp.state.posts).toHaveLength(1);
        await expectOutcome(seller, order.id, {
          status: "SEND_ERROR",
          nextAction: "retry-send",
          outcome: { code: "order-send-unavailable" },
        });
        erp.state.postMode = "accept";
        const before = listingCalls();
        const retry = await postSend(seller, order.id, {}, startApp());
        expect(retry.status).toBe(200);
        expect(listingCalls()).toBe(before);
      },
    );

    it.each(["bad-request-400", "unauthorized-401"] as const)(
      "keeps an ambiguous attempt uncertain after a later %s and consults before posting again",
      async (mode) => {
        const { seller, order } = await arrange();
        // The first attempt reaches the ERP but its answer is lost.
        erp.state.postScript = ["lost-response", mode];

        const response = await send(seller, order.id);

        expectUncertain(response);
        expect(erp.state.posts).toHaveLength(2);
        await expectOutcome(seller, order.id, {
          status: "SEND_ERROR",
          nextAction: "reconcile",
          outcome: { code: "order-send-uncertain" },
        });
        erp.state.postMode = "accept";
        const before = listingCalls();

        const retry = await postSend(seller, order.id, {}, startApp());

        expect(retry.status).toBe(200);
        expect(resultOf(retry)).toMatchObject({ status: "SENT_TO_ERP" });
        expect(listingCalls()).toBeGreaterThan(before);
        expect(erp.state.posts).toHaveLength(2);
        expectOneErpOrderWithTheSameKey(order.id);
      },
    );

    it("treats a key conflict as uncertain and keeps the marker", async () => {
      const { seller, order } = await arrange();
      erp.state.postMode = "key-conflict-409";

      const response = await send(seller, order.id);

      expectUncertain(response);
      expect(erp.state.posts).toHaveLength(1);
      await expectOutcome(seller, order.id, {
        status: "SEND_ERROR",
        nextAction: "reconcile",
        outcome: { code: "order-send-uncertain" },
      });
      erp.state.unavailable.add("listing");
      const before = listingCalls();
      expectUncertain(await postSend(seller, order.id, {}, startApp()));
      expect(listingCalls()).toBeGreaterThan(before);
      expect(erp.state.posts).toHaveLength(1);
    });

    it("never follows a redirect and stays uncertain", async () => {
      const { seller, order } = await arrange();
      erp.state.postMode = "redirect-307";

      const response = await send(seller, order.id);

      expectUncertain(response);
      expect(erp.state.posts).toHaveLength(1);
      expect(
        erp.state.calls.some((call) => call.path.includes("redirected")),
      ).toBe(false);
    });
  });

  describe("refusal", () => {
    async function refuse(
      erros: unknown,
      options: { quantities?: number[] } = {},
    ) {
      const arranged = await arrange(options);
      erp.state.postMode = "refuse-422";
      erp.state.refusalBody = erros === undefined ? {} : { erros };
      const response = await send(arranged.seller, arranged.order.id);
      return { ...arranged, response };
    }

    it("returns the order to draft with the translated reasons and one history entry", async () => {
      const { seller, order, products, response } = await refuse(
        [{ campo: "itens[1].produto", mensagem: "Invented ERP message" }],
        { quantities: [1, 2] },
      );

      const ids = productIdsInPostedOrder(products);
      expectDraftRefusal(response, [
        { code: "product", productId: ids[1] ?? null },
      ]);
      expect(erp.state.posts).toHaveLength(1);
      expect((await storedOrder(order.id)).status).toBe("DRAFT");
      await expectOutcome(seller, order.id, {
        status: "DRAFT",
        nextAction: "none",
        draftRevision: expect.any(String) as string,
        outcome: {
          code: "order-erp-refused",
          reasons: [{ code: "product", productId: ids[1] ?? null }],
        },
      });
      const history = resultOf(await readSend(seller, order.id)).history;
      expect(history.at(-1)).toMatchObject({
        previousStatus: "SENDING",
        nextStatus: "DRAFT",
        actorId: seller.id,
        reason: "order-erp-refused",
      });
      expect(
        history.filter((entry) => entry.reason === "order-erp-refused"),
      ).toHaveLength(1);
    });

    it("keeps the ERP message out of responses, history, storage and logs", async () => {
      const sentinel = "Invented-ERP-sentinel-message";
      const output: string[] = [];
      const capture = (chunk: unknown) => {
        output.push(String(chunk));
        return true;
      };
      vi.spyOn(process.stdout, "write").mockImplementation(capture);
      vi.spyOn(process.stderr, "write").mockImplementation(capture);
      const arranged = await arrange();
      erp.state.postMode = "refuse-422";
      erp.state.refusalBody = {
        title: sentinel,
        erros: [{ campo: "cliente", mensagem: sentinel }],
      };

      const response = await send(arranged.seller, arranged.order.id);
      const status = await readSend(arranged.seller, arranged.order.id);
      const stored = JSON.stringify(await storedOrder(arranged.order.id));
      const rows = JSON.stringify(
        await testDatabase.database.$queryRawUnsafe(
          `SELECT * FROM ${HISTORY_TABLE}`,
        ),
      );
      vi.restoreAllMocks();

      expect(response.status).toBe(409);
      for (const text of [
        response.text,
        status.text,
        stored,
        rows,
        output.join(""),
      ]) {
        expect(text).not.toContain(sentinel);
      }
    });

    it.each([
      ["a customer field", [{ campo: "cliente" }], "customer", null],
      [
        "a bracketed product field",
        [{ campo: "itens[0].produto" }],
        "product",
        0,
      ],
      ["a dotted product field", [{ campo: "itens.1.produto" }], "product", 1],
      [
        "a bracketed quantity field",
        [{ campo: "itens[1].quantidade" }],
        "quantity",
        1,
      ],
      [
        "a dotted quantity field",
        [{ campo: "itens.0.quantidade" }],
        "quantity",
        0,
      ],
      ["the items field", [{ campo: "itens" }], "items", null],
      ["a missing index", [{ campo: "itens[9].produto" }], "items", null],
      ["an unknown field", [{ campo: "observacao" }], "other", null],
    ])("maps %s", async (_name, erros, code, index) => {
      const { order, products, response } = await refuse(
        erros.map((entry) => ({ ...entry, mensagem: "Invented" })),
        { quantities: [1, 1] },
      );

      const ids = productIdsInPostedOrder(products);
      expectDraftRefusal(response, [
        { code, productId: index === null ? null : (ids[index] ?? null) },
      ]);
      expect((await storedOrder(order.id)).status).toBe("DRAFT");
    });

    it("lists each reason once", async () => {
      const { products, response } = await refuse(
        [
          { campo: "itens[0].produto", mensagem: "a" },
          { campo: "itens.0.produto", mensagem: "b" },
          { campo: "itens[1].produto", mensagem: "c" },
          { campo: "cliente", mensagem: "d" },
          { campo: "cliente", mensagem: "e" },
          { campo: "observacao", mensagem: "f" },
          { campo: "outro", mensagem: "g" },
        ],
        { quantities: [1, 1] },
      );

      const ids = productIdsInPostedOrder(products);
      expectDraftRefusal(response, [
        { code: "product", productId: ids[0] ?? null },
        { code: "product", productId: ids[1] ?? null },
        { code: "customer", productId: null },
        { code: "other", productId: null },
      ]);
    });

    it.each([
      ["no error list", undefined],
      ["an empty error list", []],
      ["errors outside the contract", [{ campo: 7 }]],
    ])("falls back to a generic reason for %s", async (_name, erros) => {
      const { response } = await refuse(erros);

      expectDraftRefusal(response, [{ code: "other", productId: null }]);
    });

    it("falls back to a generic reason for an unreadable body", async () => {
      const arranged = await arrange();
      erp.state.postMode = "refuse-422";
      erp.state.refusalBody = "not an object";

      const response = await send(arranged.seller, arranged.order.id);

      expectDraftRefusal(response, [{ code: "other", productId: null }]);
    });

    it("rechecks the draft and resends with the same key after an adjustment", async () => {
      const { seller, order, products } = await refuse([
        { campo: "itens[0].quantidade", mensagem: "Invented" },
      ]);
      const before = erp.state.calls.length;
      erp.state.postMode = "accept";
      const adjusted = await replaceItems(seller, order.id, [
        { productId: required(products[0]).id, quantity: 1 },
      ]);
      expect(adjusted.status).toBe(200);

      const response = await send(seller, order.id);

      expect(response.status).toBe(200);
      expect(resultOf(response).status).toBe("SENT_TO_ERP");
      const paths = erp.state.calls.slice(before).map((call) => call.path);
      expect(paths.some((path) => path.includes("/v1/produtos"))).toBe(true);
      expect(paths.some((path) => path.includes("/v1/clientes"))).toBe(true);
      expect(paths.filter((path) => path === "/v1/pedidos")).toHaveLength(1);
      expect(erp.state.posts).toHaveLength(2);
      expect(erp.state.posts[1]?.body.itens[0]?.quantidade).toBe(1);
      expect(erp.state.posts[1]?.idempotencyKey).toBe(order.id);
    });

    it("does not consult the listing after a refusal", async () => {
      const { seller, order } = await refuse([]);
      erp.state.postMode = "accept";
      const before = listingCalls();

      const response = await send(seller, order.id);

      expect(response.status).toBe(200);
      expect(listingCalls()).toBe(before);
    });
  });

  describe("resend after an empty consultation", () => {
    async function arrangeAbsent() {
      const arranged = await arrange();
      erp.state.postMode = "network-error";
      expectUncertain(await send(arranged.seller, arranged.order.id));
      expect(erp.state.posts).toHaveLength(3);
      erp.state.postMode = "accept";
      return arranged;
    }

    it("consults first and then posts once more with the same key", async () => {
      const { seller, order } = await arrangeAbsent();
      const before = erp.state.calls.length;

      const response = await postSend(seller, order.id, {}, startApp());

      expect(response.status).toBe(200);
      expect(resultOf(response)).toMatchObject({
        status: "SENT_TO_ERP",
        erpOrderNumber: 70_001,
        nextAction: "none",
        outcome: null,
      });
      const paths = erp.state.calls
        .slice(before)
        .map((call) => `${call.method} ${call.path}`);
      const listingAt = paths.indexOf("GET /v1/pedidos");
      const postAt = paths.indexOf("POST /v1/pedidos");
      expect(listingAt).toBeGreaterThanOrEqual(0);
      expect(postAt).toBeGreaterThan(listingAt);
      for (const read of ["/v1/produtos", "/v1/clientes", "/v1/titulos"]) {
        const readAt = paths.findIndex((path) => path.includes(read));
        expect(readAt).toBeGreaterThan(listingAt);
        expect(readAt).toBeLessThan(postAt);
      }
      expect(erp.state.posts).toHaveLength(4);
      expectOneErpOrderWithTheSameKey(order.id);
    });

    it("returns to draft for a price review instead of posting", async () => {
      const { seller, order, products } = await arrangeAbsent();
      erp.state.products.set(required(products[0]).erpId, {
        price: 1_100,
        active: true,
      });

      const retry = await postSend(seller, order.id, {}, startApp());

      const status = resultOf(await readSend(seller, order.id));
      expectProblem(retry, 409, "order-price-changed", {
        priceChange: status.priceChange,
      });
      expect(status).toMatchObject({
        status: "DRAFT",
        priceChange: { totalCents: 2_200 },
      });
      expect(erp.state.posts).toHaveLength(3);
    });

    it("ends as not created when the budget cannot cover the POST", async () => {
      const { seller, order } = await arrangeAbsent();
      erp.state.onListing = exhaustBudget;

      try {
        const response = await postSend(seller, order.id, {}, startApp());

        expectUnavailable(response);
      } finally {
        spentBudgetMs = () => 0;
        erp.state.onListing = undefined;
      }
      expect(erp.state.posts).toHaveLength(3);
      await expectOutcome(seller, order.id, {
        status: "SEND_ERROR",
        nextAction: "retry-send",
        outcome: { code: "order-send-unavailable" },
      });
      const before = listingCalls();
      const next = await postSend(seller, order.id, {}, startApp());
      expect(next.status).toBe(200);
      expect(listingCalls()).toBe(before);
    });

    it.each(["unavailable", "incomplete"] as const)(
      "does not post when the listing is %s",
      async (listing) => {
        const { seller, order } = await arrangeAbsent();
        if (listing === "unavailable") {
          erp.state.unavailable.add("listing");
        } else {
          erp.state.incompleteListing = true;
        }

        const retry = await postSend(seller, order.id, {}, startApp());

        expectUncertain(retry);
        expect(erp.state.posts).toHaveLength(3);
        await expectOutcome(seller, order.id, { nextAction: "reconcile" });
      },
    );
  });
});

describe("order status history", () => {
  async function historyOf(actor: Actor, orderId: string) {
    const response = await readSend(actor, orderId);
    expect(response.status).toBe(200);
    return resultOf(response).history;
  }

  it("records draft creation once, also when creations race", async () => {
    const seller = await createUser("SELLER");
    const customer = await createCustomer(seller.id);
    const draftId = randomUUID();
    const create = () =>
      request(app)
        .post(ORDERS)
        .set("Authorization", seller.authorization)
        .send({ draftId, customerId: customer.id });

    await Promise.all([create(), create(), create()]);
    await create();

    expect(await historyOf(seller, draftId)).toEqual([
      expect.objectContaining({
        previousStatus: null,
        nextStatus: "DRAFT",
        actorId: seller.id,
        occurredAt: expect.any(String) as string,
        priceDifference: null,
      }),
    ]);
  });

  it("starts the history of an existing order and keeps each actor in order", async () => {
    const { seller, order } = await arrange();
    const manager = await createUser("MANAGER");
    erp.state.postMode = "lost-response";
    expectUncertain(await send(seller, order.id));
    erp.state.postMode = "accept";
    expect((await postSend(manager, order.id)).status).toBe(200);

    const history = await historyOf(seller, order.id);

    expect(
      history.map(({ previousStatus, nextStatus, actorId }) => ({
        previousStatus,
        nextStatus,
        actorId,
      })),
    ).toEqual([
      { previousStatus: "DRAFT", nextStatus: "SENDING", actorId: seller.id },
      {
        previousStatus: "SENDING",
        nextStatus: "SEND_ERROR",
        actorId: seller.id,
      },
      {
        previousStatus: "SEND_ERROR",
        nextStatus: "SENT_TO_ERP",
        actorId: manager.id,
      },
    ]);
    expect(history[1]?.reason).toEqual(expect.any(String));
    for (const entry of history) {
      expect(Object.keys(entry).sort()).toEqual([
        "actorId",
        "nextStatus",
        "occurredAt",
        "previousStatus",
        "priceDifference",
        "reason",
      ]);
      // The ERP amounts match the review, so no entry records a difference.
      expect(entry.priceDifference).toBeNull();
      expect(entry.occurredAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
      );
    }
    const times = history.map((entry) => entry.occurredAt);
    expect(times).toEqual([...times].sort());
  });

  it("rolls back the status change when its history entry cannot be written", async () => {
    const { seller, order } = await arrange();
    const draftRevision = await reviewedRevision(seller, order.id);
    const [table] = await testDatabase.database.$queryRawUnsafe<
      { name: string | null }[]
    >(`SELECT to_regclass('${HISTORY_TABLE}')::text AS name`);
    expect(table?.name).toBe(HISTORY_TABLE);
    await testDatabase.database.$executeRawUnsafe(
      `CREATE FUNCTION refuse_history() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE EXCEPTION 'invented history failure'; END $$`,
    );
    await testDatabase.database.$executeRawUnsafe(
      `CREATE TRIGGER refuse_history BEFORE INSERT ON ${HISTORY_TABLE}
       FOR EACH ROW EXECUTE FUNCTION refuse_history()`,
    );

    try {
      const response = await postSend(seller, order.id, { draftRevision });

      expect(response.status).toBe(500);
      expect(response.text).not.toContain("invented history failure");
      expect(await storedOrder(order.id)).toMatchObject({ status: "DRAFT" });
      expect(erp.state.posts).toHaveLength(0);
    } finally {
      await testDatabase.database.$executeRawUnsafe(
        "DROP FUNCTION refuse_history() CASCADE",
      );
    }
  });
});

describe("order acceptance price history", () => {
  const PATHS = ["direct", "recovered"] as const;
  type Path = (typeof PATHS)[number];

  // Two lines of two units each, reviewed at 4000.
  async function arrangeErpAmounts(
    totalOffset: number,
    lineOffsets: readonly number[],
  ) {
    const arranged = await arrange({ quantities: [2, 2] });
    erp.state.totalOffsetCents = totalOffset;
    arranged.products.forEach((product, index) => {
      erp.state.lineOffsetCents.set(product.erpId, lineOffsets[index] ?? 0);
    });
    return arranged;
  }

  // Accepts on the POST, or loses that response and recovers by lookup.
  async function accept(path: Path, actor: Actor, orderId: string) {
    if (path === "recovered") {
      erp.state.postMode = "lost-response";
      expectUncertain(await send(actor, orderId));
      erp.state.postMode = "accept";
      return postSend(actor, orderId, {}, startApp());
    }
    return send(actor, orderId);
  }

  // The response and a later read must tell the same history.
  async function expectAcceptanceDifference(
    response: request.Response,
    actor: Actor,
    orderId: string,
    expected: SendResult["history"][number]["priceDifference"],
  ) {
    expect(response.status).toBe(200);
    const { history } = resultOf(response);
    const accepted = history.filter(
      (entry) => entry.nextStatus === "SENT_TO_ERP",
    );
    expect(accepted).toHaveLength(1);
    expect(accepted[0]?.priceDifference).toStrictEqual(expected);
    for (const entry of history) {
      if (entry.nextStatus !== "SENT_TO_ERP") {
        expect(entry.priceDifference).toBeNull();
      }
    }
    await expectOutcome(actor, orderId, { history });
    expect(erp.state.orders).toHaveLength(1);
  }

  describe.each(PATHS)("on %s acceptance", (path) => {
    it("records no difference when the ERP amounts match", async () => {
      const { seller, order } = await arrangeErpAmounts(0, [0, 0]);

      const response = await accept(path, seller, order.id);

      await expectAcceptanceDifference(response, seller, order.id, null);
    });

    it.each([
      ["a higher total", 50, [0, 0], 4_050, 50],
      ["a lower total", -50, [0, 0], 3_950, -50],
      ["offsetting unit prices", 0, [100, -100], 4_000, 0],
    ] as const)(
      "records the signed difference for %s",
      async (_name, totalOffset, lineOffsets, erpTotalCents, difference) => {
        const { seller, order } = await arrangeErpAmounts(
          totalOffset,
          lineOffsets,
        );

        const response = await accept(path, seller, order.id);

        await expectAcceptanceDifference(response, seller, order.id, {
          reviewedTotalCents: 4_000,
          erpTotalCents,
          differenceCents: difference,
        });
      },
    );
  });

  it("stores the acceptance and its difference together or not at all", async () => {
    const { seller, order } = await arrangeErpAmounts(50, [0, 0]);
    await testDatabase.database.$executeRawUnsafe(
      `CREATE FUNCTION refuse_accepted_entry() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN RAISE EXCEPTION 'invented history failure'; END $$`,
    );
    await testDatabase.database.$executeRawUnsafe(
      `CREATE TRIGGER refuse_accepted_entry BEFORE INSERT ON ${HISTORY_TABLE}
       FOR EACH ROW WHEN (NEW.next_status = 'SENT_TO_ERP')
       EXECUTE FUNCTION refuse_accepted_entry()`,
    );

    try {
      const response = await send(seller, order.id);

      expect([500, 503]).toContain(response.status);
      expect(await storedOrder(order.id)).toMatchObject({
        status: "SENDING",
        erpOrderNumber: null,
        erpTotalCents: null,
      });
    } finally {
      await testDatabase.database.$executeRawUnsafe(
        "DROP FUNCTION refuse_accepted_entry() CASCADE",
      );
    }
    passLease();
    const recovery = await postSend(seller, order.id, {}, startApp());

    await expectAcceptanceDifference(recovery, seller, order.id, {
      reviewedTotalCents: 4_000,
      erpTotalCents: 4_050,
      differenceCents: 50,
    });
  });
});

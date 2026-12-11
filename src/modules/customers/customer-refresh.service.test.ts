import { describe, expect, it } from "vitest";

import {
  createFakeRefreshErp,
  erpCustomerRecord,
  erpReceivableRecord,
} from "../../../tests/support/fake-refresh-erp.js";
import { ErpError } from "../../shared/erp/erp-error.js";
import { HttpProblem } from "../../shared/http/problem.js";
import { CustomerRefreshService } from "./customer-refresh.service.js";
import type {
  CustomerRefreshRepository,
  RefreshedCustomer,
} from "./customer-refresh.service.js";
import { CustomersService } from "./customers.service.js";
import type {
  CustomerReader,
  CustomersRepository,
  StoredCustomer,
} from "./customers.service.js";

// Change s3-09-customer-refresh: the refresh of one customer from the ERP. The
// ERP and the database are faked; the card is built by the real card service.
const CUSTOMER_ID = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const SELLER_ID = "8a3f2c1e-5b7d-4e9a-a1c2-3d4e5f6a7b8c";
const OTHER_SELLER_ID = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const CODE = "C0042";
const NOW = new Date("2026-12-10T12:00:00.000Z");

const UNAVAILABLE = {
  status: 503,
  title: "Service Unavailable",
  detail: "The ERP is unavailable. Try again later.",
};
const BAD_GATEWAY = {
  status: 502,
  title: "Bad Gateway",
  detail: "The ERP returned data that could not be used.",
};

function storedCustomer(): StoredCustomer {
  return {
    id: CUSTOMER_ID,
    erpId: CODE,
    name: "Stored name",
    cnpj: "12345678000190",
    city: "Recife",
    state: "PE",
    segment: "Varejo",
    status: "ACTIVE",
    seller: { id: SELLER_ID, name: "Seller" },
    erpSellerName: "Seller Invented",
    creditLimitCents: 1_000_000,
    receivables: [],
    risk: null,
    erpRefreshedAt: null,
  };
}

interface LogEntry {
  level: "info" | "warn";
  fields: Record<string, unknown>;
}

// The stored customer changes when the fake repository saves a refresh, so the
// card read after the refresh shows what was saved.
function setup() {
  let stored = storedCustomer();
  const saves: { data: RefreshedCustomer; readStartedAt: Date }[] = [];
  const logs: LogEntry[] = [];
  const keepNewer = { value: false };
  const customers: CustomersRepository = {
    searchCustomers: () => Promise.resolve([]),
    findCustomer: (scope, customerId) =>
      Promise.resolve(
        customerId === stored.id &&
          (scope === "all" || scope.sellerId === stored.seller?.id)
          ? structuredClone(stored)
          : null,
      ),
  };
  const repository: CustomerRefreshRepository = {
    saveRefresh: (customerId, data, readStartedAt) => {
      expect(customerId).toBe(CUSTOMER_ID);
      saves.push({ data, readStartedAt });
      if (keepNewer.value) {
        return Promise.resolve("kept-newer");
      }
      stored = {
        ...stored,
        name: data.customer.name,
        creditLimitCents: data.customer.creditLimitCents,
        receivables: data.receivables
          .filter((receivable) => receivable.status !== "PAID")
          .map((receivable) => ({
            erpId: receivable.erpId,
            installment: receivable.installment,
            amountCents: receivable.amountCents,
            dueDate: receivable.dueDate,
            status: receivable.status,
          })),
        erpRefreshedAt: readStartedAt,
      };
      return Promise.resolve("written");
    },
  };
  const fake = createFakeRefreshErp();
  fake.state.customers.set(CODE, erpCustomerRecord(CODE));
  const service = new CustomerRefreshService({
    cards: new CustomersService(customers, () => NOW),
    erp: fake.erp,
    repository,
    now: () => NOW,
    logger: {
      info: (fields) => logs.push({ level: "info", fields }),
      warn: (fields) => logs.push({ level: "warn", fields }),
    },
  });
  return { service, erp: fake.state, saves, logs, keepNewer };
}

function reader(
  role: CustomerReader["role"],
  id: string = SELLER_ID,
): CustomerReader {
  return { id, role };
}

async function problemOf(pending: Promise<unknown>) {
  const error: unknown = await pending.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(HttpProblem);
  const problem = error as HttpProblem;
  return {
    status: problem.status,
    title: problem.title,
    detail: problem.message,
  };
}

describe("customer refresh access", () => {
  it("refuses an administrator before calling the ERP", async () => {
    const context = setup();

    const problem = await problemOf(
      context.service.refresh(reader("ADMIN"), CUSTOMER_ID),
    );

    expect(problem.status).toBe(403);
    expect(context.erp.calls).toEqual([]);
  });

  it("answers another seller's customer with the card's 404 before calling the ERP", async () => {
    const context = setup();

    const problem = await problemOf(
      context.service.refresh(reader("SELLER", OTHER_SELLER_ID), CUSTOMER_ID),
    );

    expect(problem).toEqual({
      status: 404,
      title: "Not Found",
      detail: "The requested resource was not found.",
    });
    expect(context.erp.calls).toEqual([]);
    expect(context.saves).toEqual([]);
  });

  it.each([
    ["SELLER", SELLER_ID],
    ["MANAGER", OTHER_SELLER_ID],
    ["FINANCE", OTHER_SELLER_ID],
  ] as const)("refreshes for a %s", async (role, id) => {
    const context = setup();

    const card = await context.service.refresh(reader(role, id), CUSTOMER_ID);

    expect(card.name).toBe(`Refreshed ${CODE} Ltda`);
  });
});

describe("customer refresh reading", () => {
  it("reads the customer, then its receivables by code, and saves them with the read start", async () => {
    const context = setup();
    context.erp.receivables = [
      erpReceivableRecord(1, CODE),
      erpReceivableRecord(2, "C9999"),
    ];

    const card = await context.service.refresh(reader("MANAGER"), CUSTOMER_ID);

    expect(context.erp.calls).toEqual([
      `/v1/clientes/${CODE}`,
      `/v1/titulos?cliente=${CODE}&pagina=1&tamanho=50`,
    ]);
    expect(context.saves).toHaveLength(1);
    expect(context.saves[0]?.readStartedAt).toEqual(NOW);
    expect(context.saves[0]?.data.customer).toMatchObject({
      erpId: CODE,
      name: `Refreshed ${CODE} Ltda`,
      creditLimitCents: 2_000_000,
      status: "ACTIVE",
    });
    expect(context.saves[0]?.data.receivables).toEqual([
      expect.objectContaining({ erpId: 1, customerErpId: CODE }),
    ]);
    expect(card.credit).toEqual({
      limitCents: 2_000_000,
      openCents: 100_000,
      overdueCents: 0,
      availableCents: 1_900_000,
    });
    expect(card.erpRefreshedAt).toBe(NOW.toISOString());
  });

  it("follows every receivables page announced by the first one", async () => {
    const context = setup();
    context.erp.perPage = 2;
    context.erp.receivables = [1, 2, 3, 4, 5].map((n) =>
      erpReceivableRecord(n, CODE),
    );

    await context.service.refresh(reader("MANAGER"), CUSTOMER_ID);

    expect(context.erp.calls.slice(1)).toEqual([
      `/v1/titulos?cliente=${CODE}&pagina=1&tamanho=50`,
      `/v1/titulos?cliente=${CODE}&pagina=2&tamanho=50`,
      `/v1/titulos?cliente=${CODE}&pagina=3&tamanho=50`,
    ]);
    expect(context.saves[0]?.data.receivables).toHaveLength(5);
  });

  it("answers the stored card when the stored data is newer than this read", async () => {
    const context = setup();
    context.keepNewer.value = true;

    const card = await context.service.refresh(reader("MANAGER"), CUSTOMER_ID);

    expect(card.name).toBe("Stored name");
    expect(context.logs).toContainEqual({
      level: "info",
      fields: expect.objectContaining({
        customerId: CUSTOMER_ID,
        outcome: "kept-newer",
      }) as unknown,
    });
  });
});

describe("customer refresh ERP failures", () => {
  it.each([
    [
      "a timeout",
      new ErpError({ kind: "timeout", path: "/v1/titulos", attempts: 2 }),
    ],
    [
      "no response",
      new ErpError({ kind: "network", path: "/v1/titulos", attempts: 2 }),
    ],
    [
      "an exhausted rate limit",
      new ErpError({
        kind: "http",
        status: 429,
        path: "/v1/titulos",
        attempts: 2,
      }),
    ],
    [
      "a 5xx status",
      new ErpError({
        kind: "http",
        status: 502,
        path: "/v1/titulos",
        attempts: 2,
      }),
    ],
  ])("answers 503 for %s and saves nothing", async (_case, failure) => {
    const context = setup();
    context.erp.failures.set("/v1/titulos", failure);

    const problem = await problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );

    expect(problem).toEqual(UNAVAILABLE);
    expect(context.saves).toEqual([]);
  });

  it("answers 502 when the ERP no longer has the customer", async () => {
    const context = setup();
    context.erp.customers.clear();

    const problem = await problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );

    expect(problem).toEqual(BAD_GATEWAY);
    expect(context.saves).toEqual([]);
  });

  it("answers 502 for an invalid receivable and saves nothing", async () => {
    const context = setup();
    context.erp.receivables = [
      erpReceivableRecord(1, CODE),
      erpReceivableRecord(2, CODE, { valorCentavos: "a lot" }),
    ];

    const problem = await problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );

    expect(problem).toEqual(BAD_GATEWAY);
    expect(context.saves).toEqual([]);
  });

  it("answers 502 when the ERP answers another customer code", async () => {
    const context = setup();
    context.erp.customers.set(CODE, erpCustomerRecord("C0043"));

    const problem = await problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );

    expect(problem).toEqual(BAD_GATEWAY);
    expect(context.saves).toEqual([]);
  });

  it("answers 502 when a receivable belongs to another customer", async () => {
    const context = setup();
    context.erp.receivablesPage = (page) => ({
      dados: [erpReceivableRecord(1, CODE), erpReceivableRecord(2, "C0043")],
      pagina: page,
      tamanho: 50,
      total: 2,
      totalPaginas: 1,
    });

    const problem = await problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );

    expect(problem).toEqual(BAD_GATEWAY);
    expect(context.saves).toEqual([]);
  });

  it("answers 502 without reading further when the receivables announce more than 20 pages", async () => {
    const context = setup();
    context.erp.receivablesPage = (page) => ({
      dados: [erpReceivableRecord(page, CODE)],
      pagina: page,
      tamanho: 50,
      total: 21,
      totalPaginas: 21,
    });

    const problem = await problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );

    expect(problem).toEqual(BAD_GATEWAY);
    expect(context.erp.calls).toHaveLength(2);
    expect(context.saves).toEqual([]);
  });

  it("logs the failure kind and the customer ID, never ERP values", async () => {
    const context = setup();
    context.erp.failures.set(
      "/v1/titulos",
      new ErpError({
        kind: "http",
        status: 503,
        path: "/v1/titulos",
        attempts: 2,
      }),
    );

    await problemOf(context.service.refresh(reader("MANAGER"), CUSTOMER_ID));

    expect(context.logs).toEqual([
      {
        level: "warn",
        fields: {
          customerId: CUSTOMER_ID,
          outcome: "erp-unavailable",
          errorKind: "http",
          status: 503,
          durationMs: 0,
        },
      },
    ]);
  });

  it("lets an unexpected error through to the global handler", async () => {
    const context = setup();
    context.erp.failures.set("/v1/titulos", new TypeError("bug"));

    const error: unknown = await context.service
      .refresh(reader("MANAGER"), CUSTOMER_ID)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TypeError);
  });
});

describe("simultaneous refreshes of one customer", () => {
  it("share one ERP read and both answer the refreshed card", async () => {
    const context = setup();
    let release: () => void = () => undefined;
    context.erp.gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = context.service.refresh(reader("MANAGER"), CUSTOMER_ID);
    const second = context.service.refresh(
      reader("FINANCE", OTHER_SELLER_ID),
      CUSTOMER_ID,
    );
    // Lets both requests pass their own card read before the ERP answers.
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    const cards = await Promise.all([first, second]);

    expect(
      context.erp.calls.filter((path) => path.startsWith("/v1/clientes/")),
    ).toHaveLength(1);
    expect(context.saves).toHaveLength(1);
    expect(cards.map((card) => card.name)).toEqual([
      `Refreshed ${CODE} Ltda`,
      `Refreshed ${CODE} Ltda`,
    ]);
    // Each caller still gets the card of its own role.
    expect(cards[1]?.newOrder.reason).toBe("role-cannot-order");
  });

  it("share the failure, and a later refresh reads the ERP again", async () => {
    const context = setup();
    let release: () => void = () => undefined;
    context.erp.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    context.erp.failures.set(
      "/v1/clientes/",
      new ErpError({ kind: "timeout", path: "/v1/clientes", attempts: 2 }),
    );

    const first = problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );
    const second = problemOf(
      context.service.refresh(reader("MANAGER"), CUSTOMER_ID),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();

    expect(await Promise.all([first, second])).toEqual([
      UNAVAILABLE,
      UNAVAILABLE,
    ]);
    expect(context.erp.calls).toHaveLength(1);

    context.erp.gate = undefined;
    context.erp.failures.clear();
    await context.service.refresh(reader("MANAGER"), CUSTOMER_ID);

    expect(context.erp.calls).toHaveLength(3);
  });
});

import { describe, expect, it, vi } from "vitest";

import { erpCustomer, erpReceivable } from "../../../tests/support/fake-erp.js";
import { createErpClient } from "../../shared/erp/erp-client.js";
import { evaluateCredit } from "./credit-check.js";
import type { SynchronizedOrder } from "./credit-check.js";
import { OrdersService } from "./orders.service.js";
import type { OrdersRepository } from "./orders.service.js";

describe("evaluateCredit", () => {
  it.each([
    ["below the available credit", 900, 1_000],
    ["exactly at the available credit", 1_000, 1_000],
  ])("allows an active customer %s", (_case, totalCents, available) => {
    expect(
      evaluateCredit({
        customerStatus: "ACTIVE",
        totalCents,
        availableCreditCents: available,
      }),
    ).toEqual({ kind: "allowed" });
  });

  it.each([
    ["one cent above the limit", 1_001, 1_000, 1],
    ["a total above the limit", 1_200, 1_000, 200],
    ["an empty order over negative available credit", 0, -100, 100],
    ["an order over negative available credit", 500, -100, 600],
  ])(
    "reports the exact excess of %s",
    (_case, totalCents, available, excessCents) => {
      expect(
        evaluateCredit({
          customerStatus: "ACTIVE",
          totalCents,
          availableCreditCents: available,
        }),
      ).toEqual({ kind: "insufficient-credit", excessCents });
    },
  );

  describe.each(["BLOCKED", "INACTIVE", "PROSPECT"] as const)(
    "a %s customer",
    (customerStatus) => {
      it.each([
        ["within the limit", 900],
        ["above the limit", 1_200],
      ])("is blocked by status %s", (_case, totalCents) => {
        expect(
          evaluateCredit({
            customerStatus,
            totalCents,
            availableCreditCents: 1_000,
          }),
        ).toEqual({ kind: "customer-not-active", customerStatus });
      });
    },
  );
});

const CUSTOMER = "C1";
const CUSTOMER_PATH = `/v1/clientes/${CUSTOMER}`;
const RECEIVABLES_PATH = "/v1/titulos";

type Answer = { status: number; body: unknown } | "network-failure";

function ok(body: unknown): Answer {
  return { status: 200, body };
}

function failure(status: number): Answer {
  return { status, body: { title: "Invented failure" } };
}

function page(
  records: unknown[],
  { pagina = 1, tamanho = 50, totalPaginas = 1, total = records.length } = {},
): Answer {
  return ok({ dados: records, pagina, tamanho, total, totalPaginas });
}

function activeCustomer(overrides: Record<string, unknown> = {}): Answer {
  return ok(erpCustomer(1, { limiteCreditoCentavos: 1_500, ...overrides }));
}

function title(n: number, overrides: Record<string, unknown> = {}) {
  return erpReceivable(n, CUSTOMER, { valorCentavos: 100, ...overrides });
}

type SynchronizedCustomer = SynchronizedOrder["customer"];

// The real ERP client over a simulated HTTP transport. Nothing reaches the network.
function arrangeCheck(customer: Answer, pages: Answer[] = [page([])]) {
  const requests: URL[] = [];
  const transport = vi.fn<typeof fetch>((input) => {
    const url = new URL(input);
    requests.push(url);
    const answer =
      url.pathname === CUSTOMER_PATH
        ? customer
        : url.pathname === RECEIVABLES_PATH
          ? pages[Number(url.searchParams.get("pagina")) - 1]
          : undefined;
    if (answer === undefined || answer === "network-failure") {
      return Promise.reject(new TypeError("Simulated network failure."));
    }
    return Promise.resolve(
      new Response(JSON.stringify(answer.body), { status: answer.status }),
    );
  });
  const erp = createErpClient({
    baseUrl: "https://erp.example.invalid",
    apiKey: "fake-erp-key-for-tests",
    timeoutMs: 60_000,
    fetch: transport,
    sleep: () => Promise.resolve(),
  });

  // The check must neither read nor write local state.
  const repositoryCalls: string[] = [];
  const repository = new Proxy({} as OrdersRepository, {
    get: (_target, property) => () => {
      repositoryCalls.push(String(property));
      return Promise.reject(new Error("Unexpected repository call."));
    },
  });
  const service = new OrdersService(repository, erp);

  const check = (totalCents: number) => {
    const order = Object.freeze({ customerErpId: CUSTOMER, totalCents });
    return service.checkCredit(order, "erp");
  };
  const checkSource = (
    source: "cache" | "erp",
    totalCents: number,
    customer: SynchronizedCustomer,
  ) => {
    const order = { customerErpId: CUSTOMER, totalCents, customer };
    return service.checkCredit(order, source);
  };
  const receivableRequests = () =>
    requests.filter((url) => url.pathname === RECEIVABLES_PATH);

  return { check, checkSource, requests, receivableRequests, repositoryCalls };
}

describe("checkCredit against the current ERP data", () => {
  it.each([
    ["BLOQUEADO", "BLOCKED"],
    ["INATIVO", "INACTIVE"],
  ])(
    "blocks an ERP customer that is %s without requesting receivables",
    async (status, customerStatus) => {
      const { check, requests, repositoryCalls } = arrangeCheck(
        activeCustomer({ status }),
      );

      await expect(check(9_999)).resolves.toEqual({
        kind: "customer-not-active",
        customerStatus,
      });
      expect(requests.map((url) => url.pathname)).toEqual([CUSTOMER_PATH]);
      expect(repositoryCalls).toEqual([]);
    },
  );

  it("counts the open and overdue titles of every page and not the paid ones", async () => {
    const { check, requests, receivableRequests, repositoryCalls } =
      arrangeCheck(activeCustomer(), [
        page(
          [
            title(1, { valorCentavos: 400 }),
            title(2, {
              valorCentavos: 800,
              status: "PAGO",
              pagamento: "2026-11-01",
            }),
          ],
          { tamanho: 2, totalPaginas: 2, total: 3 },
        ),
        page([title(3, { valorCentavos: 200, status: "VENCIDO" })], {
          pagina: 2,
          tamanho: 2,
          totalPaginas: 2,
          total: 3,
        }),
      ]);

    await expect(check(1_000)).resolves.toEqual({
      kind: "insufficient-credit",
      totalCents: 1_000,
      availableCreditCents: 900,
      excessCents: 100,
    });
    expect(requests[0]?.pathname).toBe(CUSTOMER_PATH);
    expect(
      receivableRequests().map((url) => [
        url.searchParams.get("cliente"),
        url.searchParams.get("pagina"),
      ]),
    ).toEqual([
      [CUSTOMER, "1"],
      [CUSTOMER, "2"],
    ]);
    expect(repositoryCalls).toEqual([]);
  });

  it("allows an order exactly at the current available credit", async () => {
    const { check, repositoryCalls } = arrangeCheck(activeCustomer(), [
      page([title(1, { valorCentavos: 500 })]),
    ]);

    await expect(check(1_000)).resolves.toEqual({ kind: "allowed" });
    expect(repositoryCalls).toEqual([]);
  });

  it("allows a customer without receivables up to the current limit", async () => {
    const { check, receivableRequests } = arrangeCheck(activeCustomer());

    await expect(check(1_500)).resolves.toEqual({ kind: "allowed" });
    expect(receivableRequests()).toHaveLength(1);
  });

  const twoPages = { tamanho: 1, totalPaginas: 2, total: 2 };
  const firstPage = page([title(1)], twoPages);

  it.each<[string, Answer]>([
    ["is not found", failure(404)],
    ["keeps failing", failure(503)],
    ["cannot be reached", "network-failure"],
    ["is not a customer record", ok({})],
    ["has an unknown status", activeCustomer({ status: "SUSPENSO" })],
    ["has no credit limit", activeCustomer({ limiteCreditoCentavos: null })],
    ["belongs to another customer", activeCustomer({ codigo: "C2" })],
  ])(
    "reports unavailable verification when the customer %s",
    async (_case, customer) => {
      const { check, receivableRequests, repositoryCalls } =
        arrangeCheck(customer);

      await expect(check(100)).resolves.toEqual({ kind: "unavailable" });
      expect(receivableRequests()).toEqual([]);
      expect(repositoryCalls).toEqual([]);
    },
  );

  it.each<[string, Answer[]]>([
    ["the first page fails", [failure(503)]],
    ["a later page fails", [firstPage, failure(503)]],
    ["a page is not a list", [ok({})]],
    ["a title is invalid", [page([title(1, { valorCentavos: "100" })])]],
    ["a title belongs to another customer", [page([erpReceivable(1, "C2")])]],
    [
      "a later page is empty before the announced end",
      [firstPage, page([], { pagina: 2, ...twoPages })],
    ],
    [
      "fewer titles arrive than the announced total",
      [page([title(1)], { total: 2 })],
    ],
    ["the first page is repeated", [firstPage, firstPage]],
    [
      "a title repeats across pages while the count matches",
      [firstPage, page([title(1)], { pagina: 2, ...twoPages })],
    ],
  ])("reports unavailable verification when %s", async (_case, pages) => {
    const { check, repositoryCalls } = arrangeCheck(activeCustomer(), pages);

    await expect(check(100)).resolves.toEqual({ kind: "unavailable" });
    expect(repositoryCalls).toEqual([]);
  });
});

describe("checkCredit by data source", () => {
  const synchronized = (
    overrides: Partial<SynchronizedCustomer> = {},
  ): SynchronizedCustomer => ({
    status: "ACTIVE",
    creditLimitCents: 1_000,
    receivables: [
      { amountCents: 100, status: "OPEN" },
      { amountCents: 200, status: "OVERDUE" },
      { amountCents: 900, status: "PAID" },
    ],
    ...overrides,
  });
  // The ERP disagrees with every synchronized case below.
  const blockedInErp = () =>
    arrangeCheck(activeCustomer({ status: "BLOQUEADO" }));

  it("allows from the synchronized copy without contacting the ERP", async () => {
    const { checkSource, requests, repositoryCalls } = blockedInErp();

    await expect(checkSource("cache", 700, synchronized())).resolves.toEqual({
      kind: "allowed",
    });
    expect(requests).toEqual([]);
    expect(repositoryCalls).toEqual([]);
  });

  it("reports the amounts of a synchronized excess", async () => {
    const { checkSource, requests } = blockedInErp();

    await expect(checkSource("cache", 701, synchronized())).resolves.toEqual({
      kind: "insufficient-credit",
      totalCents: 701,
      availableCreditCents: 700,
      excessCents: 1,
    });
    expect(requests).toEqual([]);
  });

  it("reports the synchronized customer status before the amounts", async () => {
    const { checkSource, requests } = arrangeCheck(activeCustomer());

    await expect(
      checkSource("cache", 9_999, synchronized({ status: "INACTIVE" })),
    ).resolves.toEqual({
      kind: "customer-not-active",
      customerStatus: "INACTIVE",
    });
    expect(requests).toEqual([]);
  });

  it("ignores the synchronized copy when the source is the ERP", async () => {
    const { checkSource } = blockedInErp();

    await expect(checkSource("erp", 1, synchronized())).resolves.toEqual({
      kind: "customer-not-active",
      customerStatus: "BLOCKED",
    });
  });
});

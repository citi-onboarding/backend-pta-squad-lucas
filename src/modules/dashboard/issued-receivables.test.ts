import { describe, expect, it } from "vitest";

import {
  getIssuedReceivables,
  type ErpReceivableRecord,
  type HistoricalReceivableRecord,
  type IssuedCustomerSummary,
  type IssuedReceivablesRepository,
} from "./issued-receivables.js";

function localDay(year: number, month: number, day: number): Date {
  return new Date(year, month - 1, day);
}

function utcDay(isoDay: string): Date {
  return new Date(`${isoDay}T00:00:00.000Z`);
}

function storedDayKey(stored: Date): string {
  const y = String(stored.getUTCFullYear()).padStart(4, "0");
  const m = String(stored.getUTCMonth() + 1).padStart(2, "0");
  const d = String(stored.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function localDayKey(day: Date): string {
  const y = String(day.getFullYear()).padStart(4, "0");
  const m = String(day.getMonth() + 1).padStart(2, "0");
  const d = String(day.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function createFakeRepository(fixture: {
  erp?: ErpReceivableRecord[];
  historical?: HistoricalReceivableRecord[];
  customers?: IssuedCustomerSummary[];
}): IssuedReceivablesRepository {
  const erpRows = fixture.erp ?? [];
  const historicalRows = fixture.historical ?? [];
  const customerMap = new Map(
    (fixture.customers ?? []).map((customer) => [customer.erpId, customer]),
  );
  for (const row of erpRows) {
    customerMap.set(row.customer.erpId, row.customer);
  }

  return {
    listErpReceivablesInPeriod(fromDay, toDay) {
      const fromKey = localDayKey(fromDay);
      const toKey = localDayKey(toDay);
      return Promise.resolve(
        erpRows.filter((row) => {
          const key = storedDayKey(row.issuedAt);
          return key >= fromKey && key <= toKey;
        }),
      );
    },
    listHistoricalReceivablesInPeriod(fromDay, toDay) {
      const fromKey = localDayKey(fromDay);
      const toKey = localDayKey(toDay);
      return Promise.resolve(
        historicalRows.filter((row) => {
          const key = storedDayKey(row.issuedAt);
          return key >= fromKey && key <= toKey && row.status !== "REVERSED";
        }),
      );
    },
    findExistingErpTitleIds(titleIds) {
      const requested = new Set(titleIds);
      const existing = new Set<number>();
      for (const row of erpRows) {
        if (requested.has(row.erpId)) {
          existing.add(row.erpId);
        }
      }
      return Promise.resolve(existing);
    },
    findCustomersByErpIds(erpIds) {
      const result = new Map<string, IssuedCustomerSummary>();
      for (const erpId of erpIds) {
        const found = customerMap.get(erpId);
        if (found) {
          result.set(erpId, found);
        }
      }
      return Promise.resolve(result);
    },
  };
}

const patriciaCustomer: IssuedCustomerSummary = {
  erpId: "C0010",
  state: "PE",
  erpSellerName: "Patrícia Lins",
  seller: { id: "seller-patricia", name: "Patrícia Lins" },
};

const unlinkedSellerCustomer: IssuedCustomerSummary = {
  erpId: "C0020",
  state: "CE",
  erpSellerName: "Juliana Freitas",
  seller: null,
};

const unassignedCustomer: IssuedCustomerSummary = {
  erpId: "C0030",
  state: "BA",
  erpSellerName: "   ",
  seller: null,
};

describe("getIssuedReceivables (RN-17)", () => {
  it("reads non-reversed historical receivables for a September week and resolves seller and state", async () => {
    const repository = createFakeRepository({
      customers: [patriciaCustomer, unlinkedSellerCustomer, unassignedCustomer],
      historical: [
        {
          titleId: 8001,
          orderNumber: 8001,
          customerCode: "C0010",
          amountCents: 150_000,
          issuedAt: utcDay("2026-09-14"),
          status: "PAID",
        },
        {
          titleId: 8002,
          orderNumber: 8002,
          customerCode: "C0020",
          amountCents: 200_000,
          issuedAt: utcDay("2026-09-16"),
          status: "OPEN",
        },
        {
          titleId: 8003,
          orderNumber: 8003,
          customerCode: "C0030",
          amountCents: 90_000,
          issuedAt: utcDay("2026-09-20"),
          status: "OVERDUE",
        },
        {
          titleId: 8004,
          orderNumber: 8004,
          customerCode: "C0010",
          amountCents: 500_000,
          issuedAt: utcDay("2026-09-18"),
          status: "REVERSED",
        },
      ],
    });

    const items = await getIssuedReceivables(
      repository,
      localDay(2026, 9, 14),
      localDay(2026, 9, 20),
    );

    expect(items).toEqual([
      {
        titleNumber: 8001,
        orderNumber: 8001,
        customerCode: "C0010",
        source: "HISTORICAL",
        amountCents: 150_000,
        issuedDay: "2026-09-14",
        state: "PE",
        seller: { id: "seller-patricia", name: "Patrícia Lins" },
      },
      {
        titleNumber: 8002,
        orderNumber: 8002,
        customerCode: "C0020",
        source: "HISTORICAL",
        amountCents: 200_000,
        issuedDay: "2026-09-16",
        state: "CE",
        seller: { id: "Juliana Freitas", name: "Juliana Freitas" },
      },
      {
        titleNumber: 8003,
        orderNumber: 8003,
        customerCode: "C0030",
        source: "HISTORICAL",
        amountCents: 90_000,
        issuedDay: "2026-09-20",
        state: "BA",
        seller: null,
      },
    ]);
  });

  it("reads only synchronized ERP receivables for an October week, ignoring spreadsheet October rows", async () => {
    const repository = createFakeRepository({
      customers: [patriciaCustomer],
      erp: [
        {
          erpId: 9101,
          erpOrderNumber: 9101,
          amountCents: 310_000,
          issuedAt: utcDay("2026-10-05"),
          customer: patriciaCustomer,
        },
      ],
      historical: [
        {
          titleId: 9101,
          orderNumber: 9101,
          customerCode: "C0010",
          amountCents: 299_999,
          issuedAt: utcDay("2026-10-05"),
          status: "PAID",
        },
        {
          titleId: 9102,
          orderNumber: 9102,
          customerCode: "C0010",
          amountCents: 120_000,
          issuedAt: utcDay("2026-10-07"),
          status: "OPEN",
        },
      ],
    });

    const items = await getIssuedReceivables(
      repository,
      localDay(2026, 10, 5),
      localDay(2026, 10, 11),
    );

    expect(items).toEqual([
      {
        titleNumber: 9101,
        orderNumber: 9101,
        customerCode: "C0010",
        source: "ERP",
        amountCents: 310_000,
        issuedDay: "2026-10-05",
        state: "PE",
        seller: { id: "seller-patricia", name: "Patrícia Lins" },
      },
    ]);
  });

  it("combines pre-01/10 historical and >= 01/10 ERP receivables in the week crossing 2026-10-01 without double counting", async () => {
    const repository = createFakeRepository({
      customers: [patriciaCustomer, unlinkedSellerCustomer],
      historical: [
        // Pure pre-cutoff historical title
        {
          titleId: 8901,
          orderNumber: 8901,
          customerCode: "C0010",
          amountCents: 100_000,
          issuedAt: utcDay("2026-09-28"),
          status: "PAID",
        },
        // Duplicate title 8902: issued 2026-09-30 in spreadsheet, 2026-10-01 in ERP -> ERP must win!
        {
          titleId: 8902,
          orderNumber: 8902,
          customerCode: "C0020",
          amountCents: 180_000,
          issuedAt: utcDay("2026-09-30"),
          status: "OPEN",
        },
        // Historical row on 2026-10-02 -> ignored because >= 2026-10-01 belongs to ERP
        {
          titleId: 8903,
          orderNumber: 8903,
          customerCode: "C0010",
          amountCents: 999_999,
          issuedAt: utcDay("2026-10-02"),
          status: "PAID",
        },
      ],
      erp: [
        {
          erpId: 8902,
          erpOrderNumber: 8902,
          amountCents: 185_000,
          issuedAt: utcDay("2026-10-01"),
          customer: unlinkedSellerCustomer,
        },
        {
          erpId: 8904,
          erpOrderNumber: 8904,
          amountCents: 220_000,
          issuedAt: utcDay("2026-10-04"),
          customer: patriciaCustomer,
        },
      ],
    });

    const items = await getIssuedReceivables(
      repository,
      localDay(2026, 9, 28),
      localDay(2026, 10, 4),
    );

    expect(items).toEqual([
      {
        titleNumber: 8901,
        orderNumber: 8901,
        customerCode: "C0010",
        source: "HISTORICAL",
        amountCents: 100_000,
        issuedDay: "2026-09-28",
        state: "PE",
        seller: { id: "seller-patricia", name: "Patrícia Lins" },
      },
      {
        titleNumber: 8902,
        orderNumber: 8902,
        customerCode: "C0020",
        source: "ERP",
        amountCents: 185_000,
        issuedDay: "2026-10-01",
        state: "CE",
        seller: { id: "Juliana Freitas", name: "Juliana Freitas" },
      },
      {
        titleNumber: 8904,
        orderNumber: 8904,
        customerCode: "C0010",
        source: "ERP",
        amountCents: 220_000,
        issuedDay: "2026-10-04",
        state: "PE",
        seller: { id: "seller-patricia", name: "Patrícia Lins" },
      },
    ]);
  });

  it("excludes a September historical receivable when the same title exists in ERP in a later week, preventing cross-week duplication", async () => {
    const repository = createFakeRepository({
      customers: [patriciaCustomer],
      historical: [
        {
          titleId: 8950,
          orderNumber: 8950,
          customerCode: "C0010",
          amountCents: 400_000,
          issuedAt: utcDay("2026-09-29"),
          status: "OPEN",
        },
      ],
      erp: [
        {
          erpId: 8950,
          erpOrderNumber: 8950,
          amountCents: 400_000,
          issuedAt: utcDay("2026-10-06"),
          customer: patriciaCustomer,
        },
      ],
    });

    const crossWeekItems = await getIssuedReceivables(
      repository,
      localDay(2026, 9, 28),
      localDay(2026, 10, 4),
    );
    const nextWeekItems = await getIssuedReceivables(
      repository,
      localDay(2026, 10, 5),
      localDay(2026, 10, 11),
    );

    expect(crossWeekItems).toEqual([]);
    expect(nextWeekItems).toHaveLength(1);
    expect(nextWeekItems[0]?.titleNumber).toBe(8950);
  });

  it("falls back safely when a historical receivable references an unknown customerCode", async () => {
    const repository = createFakeRepository({
      customers: [],
      historical: [
        {
          titleId: 7777,
          orderNumber: 7777,
          customerCode: "C9999",
          amountCents: 75_000,
          issuedAt: utcDay("2026-09-10"),
          status: "PAID",
        },
      ],
    });

    const items = await getIssuedReceivables(
      repository,
      localDay(2026, 9, 7),
      localDay(2026, 9, 13),
    );

    expect(items).toEqual([
      {
        titleNumber: 7777,
        orderNumber: 7777,
        customerCode: "C9999",
        source: "HISTORICAL",
        amountCents: 75_000,
        issuedDay: "2026-09-10",
        state: "Não informado",
        seller: null,
      },
    ]);
  });
});

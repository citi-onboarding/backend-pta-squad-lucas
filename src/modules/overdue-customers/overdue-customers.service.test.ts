import { describe, expect, it } from "vitest";

import {
  createOverdueCustomersService,
  type OverdueCustomersRepository,
  type UnpaidReceivableRecord,
} from "./overdue-customers.service.js";

function receivable(
  overrides: Partial<UnpaidReceivableRecord> & { erpId: number },
): UnpaidReceivableRecord {
  return {
    installment: "1/1",
    amountCents: 100_000,
    dueDate: new Date("2026-11-01T00:00:00.000Z"),
    customer: {
      id: "cust-1",
      erpId: "C0001",
      name: "Customer One",
      erpSellerName: "Rodrigo Albuquerque",
      seller: {
        id: "seller-rodrigo",
        name: "Rodrigo Albuquerque",
      },
    },
    ...overrides,
  };
}

function createRepository(
  records: UnpaidReceivableRecord[],
): OverdueCustomersRepository {
  return {
    listUnpaidReceivables: () => Promise.resolve(records),
  };
}

describe("overdue customers service", () => {
  // Reference date: 2026-11-19 in Recife (matches prototype screenshot).
  const fixedNow = () => new Date("2026-11-19T15:00:00.000Z");

  it("groups overdue titles by customer, excludes non-overdue customers, and orders by maxDaysLate desc", async () => {
    const records: UnpaidReceivableRecord[] = [
      // Customer 1: NOT overdue (due today 2026-11-19 and future 2026-12-01)
      receivable({
        erpId: 901001,
        dueDate: new Date("2026-11-19T00:00:00.000Z"),
        customer: {
          id: "cust-on-time",
          erpId: "C0010",
          name: "Eletrica Suape S.A.",
          erpSellerName: "Juliana Freitas",
          seller: { id: "seller-juliana", name: "Juliana Freitas" },
        },
      }),
      // Customer 2: 1 overdue title (29 days late: 2026-10-21)
      receivable({
        erpId: 901500,
        installment: "1/2",
        amountCents: 359_059,
        dueDate: new Date("2026-10-21T00:00:00.000Z"),
        customer: {
          id: "cust-arcoverde",
          erpId: "C0031",
          name: "Eletrica Arcoverde ME",
          erpSellerName: "Patricia Lins",
          seller: { id: "seller-patricia", name: "Patricia Lins" },
        },
      }),
      // Customer 3: 2 overdue titles (18 days late and 30 days late -> max 30 days)
      receivable({
        erpId: 901566,
        installment: "2/3",
        amountCents: 332_960,
        dueDate: new Date("2026-11-01T00:00:00.000Z"),
        customer: {
          id: "cust-sobral",
          erpId: "C0071",
          name: "Comercial Sobral S.A.",
          erpSellerName: "Rodrigo Albuquerque",
          seller: { id: "seller-rodrigo", name: "Rodrigo Albuquerque" },
        },
      }),
      receivable({
        erpId: 901442,
        installment: "2/3",
        amountCents: 1_107_022,
        dueDate: new Date("2026-10-20T00:00:00.000Z"),
        customer: {
          id: "cust-sobral",
          erpId: "C0071",
          name: "Comercial Sobral S.A.",
          erpSellerName: "Rodrigo Albuquerque",
          seller: { id: "seller-rodrigo", name: "Rodrigo Albuquerque" },
        },
      }),
    ];

    const service = createOverdueCustomersService({
      repository: createRepository(records),
      now: fixedNow,
    });

    const result = await service.list({});

    expect(result.sellers).toEqual([
      { id: "seller-patricia", name: "Patricia Lins" },
      { id: "seller-rodrigo", name: "Rodrigo Albuquerque" },
    ]);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toEqual({
      customer: {
        id: "cust-sobral",
        code: "C0071",
        name: "Comercial Sobral S.A.",
      },
      seller: {
        id: "seller-rodrigo",
        name: "Rodrigo Albuquerque",
      },
      overdueCents: 1_439_982,
      maxDaysLate: 30,
      receivables: [
        {
          erpId: 901442,
          installment: "2/3",
          dueDate: "2026-10-20",
          daysLate: 30,
          amountCents: 1_107_022,
        },
        {
          erpId: 901566,
          installment: "2/3",
          dueDate: "2026-11-01",
          daysLate: 18,
          amountCents: 332_960,
        },
      ],
    });
    expect(result.items[1]?.customer.code).toBe("C0031");
    expect(result.items[1]?.maxDaysLate).toBe(29);
    expect(result.items[1]?.overdueCents).toBe(359_059);
  });

  it("filters items by sellerId while keeping the full sellers portfolio list", async () => {
    const records: UnpaidReceivableRecord[] = [
      receivable({
        erpId: 901442,
        dueDate: new Date("2026-10-20T00:00:00.000Z"),
        customer: {
          id: "cust-sobral",
          erpId: "C0071",
          name: "Comercial Sobral S.A.",
          erpSellerName: "Rodrigo Albuquerque",
          seller: null,
        },
      }),
      receivable({
        erpId: 901500,
        dueDate: new Date("2026-10-21T00:00:00.000Z"),
        customer: {
          id: "cust-arcoverde",
          erpId: "C0031",
          name: "Eletrica Arcoverde ME",
          erpSellerName: "Patricia Lins",
          seller: { id: "user-patricia", name: "Patricia Lins" },
        },
      }),
    ];

    const service = createOverdueCustomersService({
      repository: createRepository(records),
      now: fixedNow,
    });

    const filtered = await service.list({ sellerId: "user-patricia" });

    expect(filtered.sellers).toEqual([
      { id: "user-patricia", name: "Patricia Lins" },
      { id: "Rodrigo Albuquerque", name: "Rodrigo Albuquerque" },
    ]);
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]?.customer.code).toBe("C0031");
  });

  it("keeps unlinked customers under their stored ERP seller name instead of matching users by name", async () => {
    const records: UnpaidReceivableRecord[] = [
      receivable({
        erpId: 902001,
        customer: {
          id: "cust-spaced",
          erpId: "C0101",
          name: "Materiais Boa Vista",
          erpSellerName: "Ana Souza ",
          seller: null,
        },
      }),
      receivable({
        erpId: 902002,
        customer: {
          id: "cust-manager-name",
          erpId: "C0102",
          name: "Construtora Agreste",
          erpSellerName: "Carla Dias",
          seller: null,
        },
      }),
    ];

    const service = createOverdueCustomersService({
      repository: createRepository(records),
      now: fixedNow,
    });

    const result = await service.list({});

    expect(
      result.items.map((item) => [item.customer.code, item.seller]),
    ).toEqual(
      expect.arrayContaining([
        ["C0101", { id: "Ana Souza ", name: "Ana Souza " }],
        ["C0102", { id: "Carla Dias", name: "Carla Dias" }],
      ]),
    );
    expect(result.sellers.map((seller) => seller.id)).not.toContain("user-ana");
    expect(result.sellers.map((seller) => seller.id)).not.toContain(
      "user-carla-manager",
    );
  });
});

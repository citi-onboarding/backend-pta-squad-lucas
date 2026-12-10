import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  historicalItemData,
  historicalReceivableData,
  loadFileSummaryData,
  loadIssueData,
} from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import type { Prisma } from "./generated/client.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

describe("historical order items", () => {
  async function loadItem(data: ReturnType<typeof historicalItemData>) {
    await testDatabase.database.historicalOrderItem.upsert({
      where: {
        orderNumber_productCode: {
          orderNumber: data.orderNumber,
          productCode: data.productCode,
        },
      },
      create: data,
      update: data,
    });
  }

  async function countByOrder(orderNumber: number) {
    return testDatabase.database.historicalOrderItem.count({
      where: { orderNumber },
    });
  }

  it("does not duplicate when the same data is loaded twice", async () => {
    const data = historicalItemData();
    await loadItem(data);
    await loadItem(data);
    expect(await countByOrder(data.orderNumber)).toBe(1);
  });

  it("rejects an item without product code", async () => {
    await expect(
      testDatabase.database.historicalOrderItem.create({
        data: historicalItemData({ productCode: undefined as never }),
      }),
    ).rejects.toThrow("Argument `productCode` is missing");
  });

  it("rejects a second item with the same order number and product code", async () => {
    const { database } = testDatabase;
    const first = historicalItemData();
    await database.historicalOrderItem.create({ data: first });
    await expect(
      database.historicalOrderItem.create({ data: { ...first, quantity: 5 } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("keeps different products of the same order", async () => {
    const first = historicalItemData();
    const second = historicalItemData({ orderNumber: first.orderNumber });
    await loadItem(first);
    await loadItem(second);
    expect(await countByOrder(first.orderNumber)).toBe(2);
  });

  it("stores the total in cents", async () => {
    const created = await testDatabase.database.historicalOrderItem.create({
      data: historicalItemData({
        quantity: 3,
        unitPriceCents: 1050,
        totalCents: 3150,
      }),
    });
    const found =
      await testDatabase.database.historicalOrderItem.findUniqueOrThrow({
        where: { id: created.id },
      });
    expect(found.totalCents).toBe(3150);
  });

  it("accepts INVOICED and CANCELLED and rejects any other status", async () => {
    const { database } = testDatabase;
    for (const status of ["INVOICED", "CANCELLED"] as const) {
      const created = await database.historicalOrderItem.create({
        data: historicalItemData({ status }),
      });
      expect(created.status).toBe(status);
    }
    await expect(
      database.historicalOrderItem.create({
        data: historicalItemData({ status: "UNKNOWN" as never }),
      }),
    ).rejects.toThrow();
  });

  it("keeps the corrections applied to an item", async () => {
    const corrections = { customer: "resolved by name" };
    const created = await testDatabase.database.historicalOrderItem.create({
      data: historicalItemData({ corrections }),
    });
    const found =
      await testDatabase.database.historicalOrderItem.findUniqueOrThrow({
        where: { id: created.id },
      });
    expect(found.corrections).toEqual(corrections);
  });
});

describe("historical receivables", () => {
  async function loadReceivable(data: Prisma.HistoricalReceivableCreateInput) {
    await testDatabase.database.historicalReceivable.upsert({
      where: { titleId: data.titleId },
      create: data,
      update: data,
    });
  }

  async function findByTitle(titleId: number) {
    return testDatabase.database.historicalReceivable.findMany({
      where: { titleId },
    });
  }

  it("stores a reversed title as one record", async () => {
    const data = {
      ...historicalReceivableData(),
      status: "REVERSED" as const,
    };
    await loadReceivable(data);
    const found = await findByTitle(data.titleId);
    expect(found.map((title) => title.status)).toEqual(["REVERSED"]);
  });

  it("rejects a second record with the same title id", async () => {
    const { database } = testDatabase;
    const original = historicalReceivableData({ status: "PAID" as const });
    await database.historicalReceivable.create({ data: original });
    await expect(
      database.historicalReceivable.create({
        data: { ...original, status: "REVERSED" as const },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("updates the same record when the status of a title changes", async () => {
    const paid = historicalReceivableData({ status: "PAID" as const });
    await loadReceivable(paid);
    await loadReceivable({ ...paid, status: "REVERSED" as const });
    const found = await findByTitle(paid.titleId);
    expect(found.map((title) => title.status)).toEqual(["REVERSED"]);
  });

  it("allows an open title without payment date and keeps corrections", async () => {
    const { database } = testDatabase;
    const created = await database.historicalReceivable.create({
      data: historicalReceivableData({
        status: "OPEN" as const,
        corrections: { paidAt: "reconciled" },
      }),
    });
    expect(created.paidAt).toBeNull();
    expect(created.corrections).toEqual({ paidAt: "reconciled" });
  });
});

describe("load issues", () => {
  it("allows a whole-row problem without field, original value or resolution", async () => {
    const created = await testDatabase.database.loadIssue.create({
      data: loadIssueData(),
    });
    expect(created.field).toBeNull();
    expect(created.rawValue).toBeNull();
    expect(created.resolution).toBeNull();
  });

  it("does not duplicate the same problem when recorded twice", async () => {
    const { database } = testDatabase;
    const data = loadIssueData();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await database.loadIssue.upsert({
        where: {
          sourceFile_rowNumber_problemType: {
            sourceFile: data.sourceFile,
            rowNumber: data.rowNumber,
            problemType: data.problemType,
          },
        },
        create: data,
        update: { runId: "run-2" },
      });
    }
    expect(
      await database.loadIssue.count({
        where: { sourceFile: data.sourceFile },
      }),
    ).toBe(1);
  });

  it("keeps different problems of the same row", async () => {
    const { database } = testDatabase;
    const first = loadIssueData();
    await database.loadIssue.create({ data: first });
    await database.loadIssue.create({
      data: { ...first, problemType: "INVALID_STATUS" },
    });
    expect(
      await database.loadIssue.count({
        where: { sourceFile: first.sourceFile },
      }),
    ).toBe(2);
  });
});

describe("load file summaries", () => {
  const sourceFiles = [
    "Clientes - Comercial.xlsx",
    "Pedidos 2025-2026 - Comercial.xlsx",
    "titulos.csv",
  ];

  function summaryKey(data: { runId: string; sourceFile: string }) {
    return {
      runId_sourceFile: { runId: data.runId, sourceFile: data.sourceFile },
    };
  }

  async function saveSummary(data: ReturnType<typeof loadFileSummaryData>) {
    await testDatabase.database.loadFileSummary.upsert({
      where: summaryKey(data),
      create: data,
      update: data,
    });
  }

  it("stores the same run and file once, with the counts of the second save", async () => {
    const first = loadFileSummaryData();
    const second = {
      ...first,
      readCount: 20,
      loadedCount: 15,
      correctedCount: 4,
      discardedCount: 3,
      pendingCount: 2,
    };
    await saveSummary(first);
    await saveSummary(second);
    const found = await testDatabase.database.loadFileSummary.findMany({
      where: { runId: first.runId, sourceFile: first.sourceFile },
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      readCount: 20,
      loadedCount: 15,
      correctedCount: 4,
      discardedCount: 3,
      pendingCount: 2,
      correctionsByType: {},
    });
    expect(found[0]?.createdAt).toBeInstanceOf(Date);
  });

  it("rejects a second summary with the same run and file", async () => {
    const { database } = testDatabase;
    const first = loadFileSummaryData();
    await database.loadFileSummary.create({ data: first });
    await expect(
      database.loadFileSummary.create({ data: { ...first, readCount: 11 } }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("keeps the summaries of an earlier run when a new run is saved for the same three files", async () => {
    const firstRun = loadFileSummaryData().runId;
    const secondRun = loadFileSummaryData().runId;
    for (const sourceFile of sourceFiles) {
      await saveSummary(loadFileSummaryData({ runId: firstRun, sourceFile }));
    }
    for (const sourceFile of sourceFiles) {
      await saveSummary(
        loadFileSummaryData({
          runId: secondRun,
          sourceFile,
          readCount: 99,
          loadedCount: 90,
          correctedCount: 5,
          discardedCount: 4,
          pendingCount: 5,
        }),
      );
    }
    const { database } = testDatabase;
    expect(
      await database.loadFileSummary.count({
        where: { runId: { in: [firstRun, secondRun] } },
      }),
    ).toBe(6);
    for (const runId of [firstRun, secondRun]) {
      const files = await database.loadFileSummary.findMany({
        where: { runId },
        orderBy: { sourceFile: "asc" },
      });
      expect(files.map((summary) => summary.sourceFile)).toEqual(sourceFiles);
    }
    const earlier = await database.loadFileSummary.findMany({
      where: { runId: firstRun },
    });
    for (const summary of earlier) {
      expect(summary).toMatchObject({
        readCount: 10,
        loadedCount: 7,
        correctedCount: 2,
        discardedCount: 1,
        pendingCount: 2,
      });
    }
  });

  it("keeps the number of rows per correction type", async () => {
    const correctionsByType = {
      customer_resolved_by_name: 3,
      status_reconciled_from_payment_date: 1,
    };
    const data = loadFileSummaryData({ correctionsByType });
    await testDatabase.database.loadFileSummary.create({ data });
    const found = await testDatabase.database.loadFileSummary.findUniqueOrThrow(
      { where: summaryKey(data) },
    );
    expect(found.correctionsByType).toEqual(correctionsByType);
  });

  it.each([
    "readCount",
    "loadedCount",
    "correctedCount",
    "discardedCount",
    "pendingCount",
  ] as const)("rejects a summary with a negative %s", async (count) => {
    await expect(
      testDatabase.database.loadFileSummary.create({
        data: loadFileSummaryData({ [count]: -1 }),
      }),
    ).rejects.toThrow("violates check constraint");
  });
});

describe("load issue outcome and original row", () => {
  it("returns the outcome DISCARDED and the same original row of a discarded issue", async () => {
    const rowPayload = {
      "Código do Produto": null,
      Descrição: "Lâmpada LED 9W",
      Quantidade: "3",
    };
    const created = await testDatabase.database.loadIssue.create({
      data: loadIssueData({ outcome: "DISCARDED" as const, rowPayload }),
    });
    const found = await testDatabase.database.loadIssue.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(found.outcome).toBe("DISCARDED");
    expect(found.rowPayload).toEqual(rowPayload);
  });

  it("keeps the column order of the original row", async () => {
    const rowPayload = {
      id_titulo: "894362",
      id_cliente: null,
      num_pedido: "40718",
      valor: "7017,28",
    };
    const created = await testDatabase.database.loadIssue.create({
      data: loadIssueData({ rowPayload }),
    });
    const found = await testDatabase.database.loadIssue.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(Object.keys(found.rowPayload as object)).toEqual([
      "id_titulo",
      "id_cliente",
      "num_pedido",
      "valor",
    ]);
  });

  it("accepts PENDING, DISCARDED and ERP_PREVAILED and rejects any other outcome", async () => {
    const { database } = testDatabase;
    for (const outcome of ["PENDING", "DISCARDED", "ERP_PREVAILED"] as const) {
      const created = await database.loadIssue.create({
        data: loadIssueData({ outcome }),
      });
      expect(created.outcome).toBe(outcome);
    }
    await expect(
      database.loadIssue.create({
        data: loadIssueData({ outcome: "RESOLVED" as never }),
      }),
    ).rejects.toThrow("Expected LoadIssueOutcome");
  });

  it("stores an issue without outcome and original row with both empty", async () => {
    const created = await testDatabase.database.loadIssue.create({
      data: loadIssueData(),
    });
    const found = await testDatabase.database.loadIssue.findUniqueOrThrow({
      where: { id: created.id },
    });
    expect(found.outcome).toBeNull();
    expect(found.rowPayload).toBeNull();
  });
});

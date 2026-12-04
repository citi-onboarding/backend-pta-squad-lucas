import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ChurnRiskBand } from "./generated/enums.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase?.stop();
});

let counter = 0;

function churnRiskData(
  overrides: {
    customerCode?: string;
    band?: ChurnRiskBand;
    probability?: number;
    mainReason?: string;
    snapshotMonth?: string;
    calculatedAt?: Date;
  } = {},
) {
  counter += 1;
  return {
    customerCode: `C${String(counter).padStart(4, "0")}`,
    band: "HIGH" as ChurnRiskBand,
    probability: 0.74,
    mainReason: "Comprou 75% menos nos últimos 3 meses",
    snapshotMonth: "2026-09",
    calculatedAt: new Date("2026-10-05T06:00:00.000Z"),
    ...overrides,
  };
}

describe("churn risk storage", () => {
  it("stores risk band, probability, Portuguese mainReason, and calculation timestamp", async () => {
    const { database } = testDatabase;
    const created = await database.churnRisk.create({
      data: churnRiskData({
        band: "MEDIUM",
        probability: 0.145,
        mainReason: "Está há 48 dias sem realizar pedidos",
      }),
    });

    const found = await database.churnRisk.findUniqueOrThrow({
      where: { id: created.id },
    });

    expect(found.band).toBe("MEDIUM");
    expect(found.probability).toBeCloseTo(0.145, 5);
    expect(found.mainReason).toBe("Está há 48 dias sem realizar pedidos");
    expect(found.snapshotMonth).toBe("2026-09");
    expect(found.calculatedAt.toISOString()).toBe("2026-10-05T06:00:00.000Z");
  });

  it("rejects a duplicate customerCode record", async () => {
    const { database } = testDatabase;
    const first = churnRiskData();
    await database.churnRisk.create({ data: first });

    await expect(
      database.churnRisk.create({
        data: { ...first, band: "LOW", probability: 0.04 },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("updates in place without duplicating when upserted on weekly recalculation", async () => {
    const { database } = testDatabase;
    const initial = churnRiskData({
      band: "MEDIUM",
      probability: 0.15,
      calculatedAt: new Date("2026-10-05T06:00:00.000Z"),
    });

    await database.churnRisk.upsert({
      where: { customerCode: initial.customerCode },
      create: initial,
      update: initial,
    });

    const nextWeek = new Date("2026-10-12T06:00:00.000Z");
    await database.churnRisk.upsert({
      where: { customerCode: initial.customerCode },
      create: {
        ...initial,
        band: "HIGH",
        probability: 0.62,
        mainReason: "Possui 2 títulos vencidos em aberto",
        calculatedAt: nextWeek,
      },
      update: {
        band: "HIGH",
        probability: 0.62,
        mainReason: "Possui 2 títulos vencidos em aberto",
        calculatedAt: nextWeek,
      },
    });

    const stored = await database.churnRisk.findMany({
      where: { customerCode: initial.customerCode },
    });

    expect(stored).toHaveLength(1);
    expect(stored[0]?.band).toBe("HIGH");
    expect(stored[0]?.probability).toBeCloseTo(0.62, 5);
    expect(stored[0]?.mainReason).toBe("Possui 2 títulos vencidos em aberto");
    expect(stored[0]?.calculatedAt.toISOString()).toBe(
      "2026-10-12T06:00:00.000Z",
    );
  });
});

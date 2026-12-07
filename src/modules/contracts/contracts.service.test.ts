import { describe, expect, it } from "vitest";

import { createContractsService } from "./contracts.service.js";
import type { ContractRecord } from "./contracts.service.js";

// Stored dates are UTC-midnight calendar days.
function day(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function record(overrides: Partial<ContractRecord> = {}): ContractRecord {
  return {
    id: "id-1",
    number: "CF-0001",
    endDate: day("2026-12-31"),
    noticeDays: 30,
    autoRenew: false,
    hasAmendment: false,
    customer: { erpId: "C0001", name: "Customer One" },
    ...overrides,
  };
}

const CLIENT_CONTRACTS: ContractRecord[] = [
  record({
    id: "a",
    number: "CF-2025-016",
    endDate: day("2027-05-15"),
    hasAmendment: true,
    customer: { erpId: "C0014", name: "Comercial Surubim Ltda" },
  }),
  record({
    id: "b",
    number: "CF-2026-005",
    endDate: day("2027-02-28"),
    noticeDays: 60,
    autoRenew: true,
    customer: { erpId: "C0107", name: "Serviços Elétricos Palmares Ltda" },
  }),
  record({
    id: "c",
    number: "CF-2026-002",
    endDate: day("2027-01-14"),
    customer: { erpId: "C0010", name: "Construções Sobral S.A." },
  }),
  record({
    id: "d",
    number: "CF-2025-019",
    endDate: day("2026-12-09"),
    noticeDays: 15,
    customer: { erpId: "C0093", name: "Construções Ipojuca S.A." },
  }),
  record({
    id: "e",
    number: "CF-2025-014",
    endDate: day("2026-11-30"),
    customer: { erpId: "C0032", name: "Construtora Maracatu Ltda" },
  }),
  record({
    id: "f",
    number: "CF-2025-011",
    endDate: day("2026-10-31"),
    customer: { erpId: "C0091", name: "Materiais Belo Jardim S.A." },
  }),
];

function serviceAt(now: string, records: ContractRecord[]) {
  return createContractsService({
    repository: { listWithCustomer: () => Promise.resolve(records) },
    now: () => new Date(now),
  });
}

const REFERENCE_NOW = "2026-11-22T15:00:00.000Z";

describe("contract list content", () => {
  it("builds the entry of a contract in the notice window", async () => {
    const list = await serviceAt(REFERENCE_NOW, CLIENT_CONTRACTS).list();

    expect(list.find((item) => item.number === "CF-2025-019")).toEqual({
      id: "d",
      number: "CF-2025-019",
      customer: { code: "C0093", name: "Construções Ipojuca S.A." },
      endDate: "2026-12-09",
      noticeDays: 15,
      noticeDeadline: "2026-11-24",
      autoRenew: false,
      hasAmendment: false,
      status: { kind: "NOTIFY_BY" },
      daysUntilDeadline: 2,
    });
  });

  it("keeps the deadline of an expired contract", async () => {
    const list = await serviceAt(REFERENCE_NOW, CLIENT_CONTRACTS).list();

    expect(list.find((item) => item.number === "CF-2025-011")).toMatchObject({
      noticeDeadline: "2026-10-01",
      status: { kind: "EXPIRED" },
      daysUntilDeadline: -52,
    });
  });

  it("exposes the amendment and automatic renewal flags", async () => {
    const list = await serviceAt(REFERENCE_NOW, CLIENT_CONTRACTS).list();

    expect(list.find((item) => item.number === "CF-2025-016")).toMatchObject({
      hasAmendment: true,
      endDate: "2027-05-15",
    });
    expect(list.find((item) => item.number === "CF-2026-005")).toMatchObject({
      autoRenew: true,
    });
  });

  it("returns an empty list when there are no contracts", async () => {
    expect(await serviceAt(REFERENCE_NOW, []).list()).toEqual([]);
  });
});

describe("contract list ordering", () => {
  it("orders the six client contracts by notice deadline", async () => {
    const list = await serviceAt(REFERENCE_NOW, CLIENT_CONTRACTS).list();

    expect(list.map((item) => item.number)).toEqual([
      "CF-2025-011",
      "CF-2025-014",
      "CF-2025-019",
      "CF-2026-002",
      "CF-2026-005",
      "CF-2025-016",
    ]);
  });

  it("breaks a deadline tie by contract number", async () => {
    const list = await serviceAt(REFERENCE_NOW, [
      record({ id: "z", number: "CF-0009" }),
      record({ id: "y", number: "CF-0002" }),
    ]).list();

    expect(list.map((item) => item.number)).toEqual(["CF-0002", "CF-0009"]);
  });
});

describe("reference day", () => {
  it("assigns the statuses of the client answer key on 2026-11-22", async () => {
    const list = await serviceAt(REFERENCE_NOW, CLIENT_CONTRACTS).list();

    expect(
      Object.fromEntries(list.map((i) => [i.number, i.status.kind])),
    ).toEqual({
      "CF-2025-011": "EXPIRED",
      "CF-2025-014": "NOTICE_OVERDUE",
      "CF-2025-019": "NOTIFY_BY",
      "CF-2026-002": "NOTIFY_BY",
      "CF-2026-005": "ON_TRACK",
      "CF-2025-016": "ON_TRACK",
    });
  });

  it("counts 22:30 in Recife as the same day", async () => {
    const list = await serviceAt("2026-11-23T01:30:00.000Z", [
      record({ endDate: day("2026-12-09"), noticeDays: 15 }),
    ]).list();

    expect(list[0]).toMatchObject({
      daysUntilDeadline: 2,
      status: { kind: "NOTIFY_BY" },
    });
  });

  it("moves to the next day after midnight in Recife", async () => {
    const list = await serviceAt("2026-11-23T03:00:00.000Z", [
      record({ endDate: day("2026-12-09"), noticeDays: 15 }),
    ]).list();

    expect(list[0]).toMatchObject({ daysUntilDeadline: 1 });
  });

  it("changes the status with the day", async () => {
    const list = await serviceAt("2026-11-25T15:00:00.000Z", [
      record({ endDate: day("2026-12-09"), noticeDays: 15 }),
    ]).list();

    expect(list[0]).toMatchObject({
      daysUntilDeadline: -1,
      status: { kind: "NOTICE_OVERDUE" },
    });
  });
});

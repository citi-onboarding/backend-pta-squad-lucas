import { describe, expect, it } from "vitest";

import {
  MAX_UPLOAD_BYTES,
  triageResultSchema,
  uploadedFileSchema,
} from "./triage.schemas.js";

function file(overrides: Record<string, unknown> = {}) {
  return {
    buffer: Buffer.from("%PDF-1.4"),
    mimetype: "application/pdf",
    size: 8,
    ...overrides,
  };
}

describe("the uploaded file as read from the multipart body", () => {
  it("accepts a file with content, a declared type, and a size", () => {
    expect(uploadedFileSchema.safeParse(file()).success).toBe(true);
  });

  it("accepts an empty file and a file of exactly the limit, so the file check can answer", () => {
    expect(
      uploadedFileSchema.safeParse(file({ buffer: Buffer.alloc(0), size: 0 }))
        .success,
    ).toBe(true);
    expect(
      uploadedFileSchema.safeParse(file({ size: MAX_UPLOAD_BYTES })).success,
    ).toBe(true);
  });

  it.each([
    ["no content", { buffer: undefined }],
    ["content that is not a buffer", { buffer: "text" }],
    ["a declared type that is not text", { mimetype: 42 }],
    ["a size that is not a number", { size: "8" }],
    ["a negative size", { size: -1 }],
    ["a size above the limit", { size: MAX_UPLOAD_BYTES + 1 }],
    ["a size that is not a whole number", { size: 1.5 }],
  ])("rejects %s", (_label, overrides) => {
    expect(uploadedFileSchema.safeParse(file(overrides)).success).toBe(false);
  });

  it("rejects anything that is not an object", () => {
    expect(uploadedFileSchema.safeParse(undefined).success).toBe(false);
    expect(uploadedFileSchema.safeParse("file").success).toBe(false);
  });
});

function proposal(overrides: Record<string, unknown> = {}) {
  return {
    lines: [
      {
        asWritten: {
          code: "P00014",
          description: "Disjuntor DIN monopolar 16A",
          quantity: "50",
          unit: "UN",
          unitPrice: "R$ 18,90",
          excerpt: "P00014 Disjuntor 50 UN R$ 18,90",
        },
        status: "linked",
        quantity: 50,
        printedUnitPriceCents: 1890,
        priceDiffers: false,
        candidates: [
          {
            productId: "prod-14",
            erpId: "P00014",
            description: "Disjuntor DIN monopolar 16A",
            unit: "UN",
            listPriceCents: 1890,
            active: true,
            unitMatches: true,
          },
        ],
      },
    ],
    items: [
      {
        productId: "prod-14",
        erpId: "P00014",
        description: "Disjuntor DIN monopolar 16A",
        unit: "UN",
        quantity: 50,
        listPriceCents: 1890,
        subtotalCents: 94500,
        lineIndexes: [0],
        needsSumConfirmation: false,
      },
    ],
    proposedTotalCents: 94500,
    customerChecks: [
      {
        customerId: "cus-1",
        status: "ACTIVE",
        availableCreditCents: 1000000,
        overdueCount: 0,
        overdueTotalCents: 0,
      },
    ],
    alerts: [{ code: "price_differs", customerId: null, lineIndex: 0 }],
    ...overrides,
  };
}

function result(overrides: Record<string, unknown> = {}) {
  return {
    classification: "order",
    reason: "Purchase order.",
    customer: { outcome: "not_found", match: null, options: [] },
    notes: [],
    steps: [{ kind: "read", description: "Documento recebido." }],
    contractProposal: null,
    orderProposal: proposal(),
    ...overrides,
  };
}

describe("the triage result and its order proposal", () => {
  it("accepts a result with an order proposal", () => {
    expect(triageResultSchema.safeParse(result()).success).toBe(true);
  });

  it("accepts a null proposal and an empty one", () => {
    expect(
      triageResultSchema.safeParse(result({ orderProposal: null })).success,
    ).toBe(true);
    expect(
      triageResultSchema.safeParse(
        result({
          orderProposal: proposal({
            lines: [],
            items: [],
            proposedTotalCents: 0,
            customerChecks: [],
            alerts: [],
          }),
        }),
      ).success,
    ).toBe(true);
  });

  it("requires the orderProposal field, even when it is null", () => {
    const withoutProposal: Record<string, unknown> = { ...result() };
    delete withoutProposal.orderProposal;
    expect(triageResultSchema.safeParse(withoutProposal).success).toBe(false);
  });

  it.each([
    ["a field the contract does not know", proposal({ extra: 1 })],
    [
      "a line status the contract does not know",
      proposal({
        lines: [{ ...proposal().lines[0], status: "maybe" }],
      }),
    ],
    [
      "an alert code the contract does not know",
      proposal({
        alerts: [{ code: "discount", customerId: null, lineIndex: null }],
      }),
    ],
    [
      "a quantity that is not a whole number",
      proposal({
        lines: [{ ...proposal().lines[0], quantity: 2.5 }],
      }),
    ],
    ["a missing total", proposal({ proposedTotalCents: undefined })],
    [
      "an item without its line indexes",
      proposal({
        items: [{ ...proposal().items[0], lineIndexes: undefined }],
      }),
    ],
    [
      "a line field the contract does not know",
      proposal({
        lines: [{ ...proposal().lines[0], discount: 10 }],
      }),
    ],
  ])("rejects a proposal with %s", (_label, invalid) => {
    expect(
      triageResultSchema.safeParse(result({ orderProposal: invalid })).success,
    ).toBe(false);
  });

  it.each([
    "linked",
    "needs_choice",
    "not_found",
    "inactive_product",
    "unit_mismatch",
    "invalid_quantity",
  ])("accepts the line status %s", (status) => {
    expect(
      triageResultSchema.safeParse(
        result({
          orderProposal: proposal({
            lines: [{ ...proposal().lines[0], status }],
          }),
        }),
      ).success,
    ).toBe(true);
  });

  it.each([
    "customer_not_active",
    "over_credit_limit",
    "overdue_receivables",
    "inactive_product",
    "price_differs",
    "too_many_items",
    "catalog_incomplete",
  ])("accepts the alert code %s", (code) => {
    expect(
      triageResultSchema.safeParse(
        result({
          orderProposal: proposal({
            alerts: [{ code, customerId: null, lineIndex: null }],
          }),
        }),
      ).success,
    ).toBe(true);
  });
});

describe("the published triage result", () => {
  const base = {
    classification: "order",
    reason: "Purchase order.",
    customer: { outcome: "not_found", match: null, options: [] },
    notes: [],
    steps: [],
    orderProposal: null,
  };
  const proposal = {
    asWritten: {
      number: "CF-1",
      customerName: null,
      customerCnpj: null,
      signingDate: null,
      start: "1º de março de 2026",
      end: null,
      term: null,
      noticePeriod: null,
      paymentTerms: null,
      minMonthlyVolume: null,
      renewal: null,
      statesAutomaticRenewal: false,
      amendments: [{ signingDate: null, end: null, minMonthlyVolume: null }],
    },
    proposed: {
      number: "CF-1",
      customer: { outcome: "not_found", match: null, options: [] },
      startDate: "2026-03-01",
      endDate: null,
      noticeDays: null,
      noticeDeadline: null,
      autoRenew: false,
      hasAmendment: true,
      paymentTerms: null,
      minVolumeCents: null,
    },
    warnings: [{ code: "missing", field: "endDate" }],
  };

  it("requires contractProposal, null outside a contract", () => {
    expect(triageResultSchema.safeParse(base).success).toBe(false);
    expect(
      triageResultSchema.safeParse({ ...base, contractProposal: null }).success,
    ).toBe(true);
  });

  it("accepts a proposal in the documented shape", () => {
    expect(
      triageResultSchema.safeParse({
        ...base,
        classification: "contract",
        contractProposal: proposal,
      }).success,
    ).toBe(true);
  });

  it.each([
    ["an unknown warning code", { warnings: [{ code: "guess", field: null }] }],
    [
      "a proposed date that is not a calendar date",
      { proposed: { ...proposal.proposed, startDate: "01/03/2026" } },
    ],
    [
      "a negative amount",
      { proposed: { ...proposal.proposed, minVolumeCents: -1 } },
    ],
    ["an extra field", { extra: true }],
  ])("rejects %s", (_case, overrides) => {
    expect(
      triageResultSchema.safeParse({
        ...base,
        classification: "contract",
        contractProposal: { ...proposal, ...overrides },
      }).success,
    ).toBe(false);
  });
});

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

describe("the published triage result", () => {
  const base = {
    classification: "order",
    reason: "Purchase order.",
    customer: { outcome: "not_found", match: null, options: [] },
    notes: [],
    steps: [],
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

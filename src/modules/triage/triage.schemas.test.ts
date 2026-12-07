import { describe, expect, it } from "vitest";

import { MAX_UPLOAD_BYTES, uploadedFileSchema } from "./triage.schemas.js";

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
